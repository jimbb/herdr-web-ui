import { freeAgentName } from "./agent-name.ts";
import { launchedAgents } from "./launched-agents.ts";
import { agentDriver } from "../agents/agent-driver.ts";
import { shellAgentExecutable, startShellAgent, type ShellAgentLocator } from "../agents/shell-agents.ts";
import { HerdrError, paneGet, paneProcessInfo, sessionSnapshot } from "../herdr/client.ts";
import { SHELL_AGENTS } from "../agents/shell-agents.ts";
import { paneShell } from "../agents/common/shell-agent.ts";
import { isDevinProcess } from "../agents/devin/devin-session.ts";
import { isKiroChatProcess } from "../agents/kiro/kiro.ts";
import { cmdQuote, plainPosixShell, shellCommandLine } from "../platform/shell-quote.ts";
import { psQuote } from "../platform/powershell.ts";
import { processAgent, reportedAgent, type ProgramPlatform } from "../../../packages/hc/agent-identity.ts";
import { labelledAgent } from "../../../packages/protocol/supported-agents.ts";
import type { HerdrPane } from "../../../packages/protocol/protocol.ts";
import { ovisWriter, inputController } from "../terminal/input-ledger.ts";
import { requestFault } from "../herdr/worded-errors.ts";
import type { ApprovalHub } from "../approvals/hub.ts";
import type { CodexServers } from "../approvals/codex-servers.ts";
import { launchArgsFault } from "../../../packages/protocol/launch-rules.ts";
import { hcMachine } from "../herdr-core/runtime.ts";
import { capabilities } from "../runtime/capabilities.ts";
import { userHome } from "../../../packages/protocol/user-home.ts";
import { beginPersonResume, storedSessionOfLaunch, type ResumeLock } from "./session-resume.ts";

export type AgentPayload = { kind?: unknown; name?: unknown; args?: unknown };

export function agentFault(agent: AgentPayload | undefined): string | null {
  if (agent === undefined) return null;
  if (typeof agent !== "object" || typeof agent.kind !== "string" || agent.kind.length === 0) return "agent.kind is required";
  if ((agent.name !== undefined && typeof agent.name !== "string")
    || (agent.args !== undefined && (!Array.isArray(agent.args) || !agent.args.every((arg) => typeof arg === "string")))) {
    return "agent.name must be a string and agent.args must be an array of strings";
  }
  // the dialog's model, effort and Codex prompt, checked as the dialog checks them: a client is not trusted to
  return agent.args === undefined ? null : launchArgsFault(agent.kind, agent.args as string[]);
}

type Probe = (kind: string) => Promise<{ version: string | null; executable?: string | null } | null>;
let approvals: { hub: ApprovalHub; probe: Probe; codex: CodexServers | null } | null = null;

/**
 * What an agent this server starts asks its approvals through (apps/host/approvals/hub.ts), and how its installed version
 * is read, which decides whether it gets the hook; and where a Codex gets its own app server (apps/host/approvals/codex.ts).
 */
export function useApprovalHub(hub: ApprovalHub | null, probe: Probe = async () => null, codex: CodexServers | null = null): void {
  approvals = hub === null ? null : { hub, probe, codex };
}

let aliasOf: (kind: string) => Promise<string | null> = async () => null;

/** Where a kind found only as an alias of the user's interactive shell is read, as the file it names (AgentDetector.aliasTarget). */
export function readAgentAliases(read: (kind: string) => Promise<string | null>): void {
  aliasOf = read;
}

/**
 * `socket`: the herdr every call of this launch goes to, in place of the one the server serves (a reopen bound to the herdr
 * it checked, runtime-move-reopen.ts); a shell-started agent, whose start cannot name a socket, is refused there.
 */
export async function agentLaunch(paneId: string, agent: AgentPayload, launched?: (pid: number) => void, locator?: ShellAgentLocator, options: { platform?: string; settingsDir?: string; home?: string; resumeLock?: ResumeLock; socket?: string; guard?: () => boolean } = {}): Promise<{ agent_started: true } | { agent_started: false; error: { code: string; message: string } }> {
  const kind = agent.kind as string;
  const { launch } = agentDriver(kind);
  let launcher: { program: string; abandon(): void } | undefined;
  let resumeLock: ResumeLock | undefined;
  try {
    const plain = agent.args as string[] | undefined;
    const shell = launch.shell;
    const mod = launch.shell && launch.mod;
    const coreCmd = mod && capabilities().launcher;
    // another machine of the core: its path would be this PC's, and its start is never seen there (no pids)
    if (shell && hcMachine() !== null) return { agent_started: false, error: { code: "other_machine", message: `${kind} starts only on the PC that runs Ovis` } };
    if (shell && !coreCmd && options.socket !== undefined) return { agent_started: false, error: { code: "agent_pane_unsupported", message: `${kind} starts only in the herdr this server serves` } };
    const { socket, guard } = options;
    const checkRuntime = () => { if (guard && !guard()) throw new HerdrError("cancelled", "herdr changed before the agent could start"); };
    checkRuntime();
    const session = storedSessionOfLaunch(kind, plain ?? []);
    const resume = session && !options.resumeLock?.matches(kind, session) ? await beginPersonResume(kind, session, () => sessionSnapshot(socket)) : null;
    if (resume && "error" in resume) return resume;
    resumeLock = resume?.lock;
    const coreCmdProgram = !coreCmd ? null
      : locator === undefined ? shellAgentExecutable(kind, options.platform) : await locator.executable(kind);
    if (coreCmd && coreCmdProgram === null) return { agent_started: false, error: { code: "agent_start_failed", message: `${kind} is not on this server's PATH or its login shell's` } };
    // an agent another machine of the core starts could not reach this PC's hub
    // a Claude's status line is the one its project's settings set, above the user's (apps/host/approvals/claude.ts)
    const paneCwd = (): Promise<string | null> => !launch.shell && launch.projectSettings ? paneGet(paneId, socket).then((pane) => pane.cwd ?? null, () => null) : Promise.resolve(null);
    let args = plain;
    if (approvals !== null && approvals.hub.handles(kind) && hcMachine() === null) {
      const probe = await approvals.probe(kind);
      const cmdPath = capabilities().launcher && (options.platform ?? process.platform) !== "win32" ? probe?.executable : null;
      const cwd = await paneCwd();
      checkRuntime();
      args = approvals.hub.launchArgs(kind, paneId, plain, !mod || cmdPath ? probe?.version ?? null : null, cwd);
      if (mod && cmdPath) launcher = mod(approvals.hub, paneId, cmdPath, args, plain);
    }
    if (shell && !coreCmd) {
      checkRuntime();
      const shellOptions = { ...(locator && { locator }), guard };
      const start = (params: string[] | undefined) => startShellAgent(kind, paneId, params, shellOptions);
      const pid = launch.start && args !== undefined ? await launch.start(args, options.home ?? userHome(), start) : await start(args);
      if (pid !== null && (!guard || guard())) launched?.(pid);
    }
    else {
      const given = typeof agent.name === "string" && agent.name.length > 0 ? agent.name : null;
      // on Windows a Claude Code's inline JSON --settings goes as a file's path (apps/host/agents/claude/claude-settings-file.ts)
      const startArgs = !launch.shell && launch.args && args ? launch.args(kind, args, { platform: options.platform, dir: options.settingsDir }) : args;
      // an agent only an alias names (#3727) starts by that file where the start line quotes the name, which no shell
      // expands as an alias; herdr types the name as it is. Without the Codex launcher, which starts `codex` by name.
      const aliased = launcher === undefined && coreCmdProgram === null && capabilities().launcher && hcMachine() === null ? await aliasOf(kind) : null;
      if (!launch.shell && launch.program && aliased === null && approvals?.codex && capabilities().launcher && hcMachine() === null && (options.platform ?? process.platform) !== "win32") {
        const version = (await approvals.probe(kind))?.version ?? null;
        checkRuntime();
        launcher = launch.program(approvals.codex, paneId, startArgs, version);
      }
      // a Command Code started with the Ovis mod runs through its launcher (cmdLauncher) above
      const executable = launcher?.program ?? coreCmdProgram ?? undefined;
      // herdr refuses a name another agent holds. Two creations at once can pick the same
      // free one: the refused one picks again. It also refuses a pane whose shell is not up
      // yet (`agent_pane_busy`, herdr 0.9.3), which a pane made a moment ago can be.
      const shellDeadline = Date.now() + 10_000;
      for (let attempt = 1; ; ) {
        checkRuntime();
        try {
          await inputController.startAgent(ovisWriter("agent"), {
            name: given ?? freeAgentName(kind, (await sessionSnapshot(socket)).agents.map((running) => running.name)),
            kind,
            paneId,
            ...(startArgs === undefined ? {} : { args: startArgs }),
            ...(executable === undefined ? {} : { program: executable }),
            ...(aliased === null ? {} : { agentProgram: aliased }),
            timeoutMs: 60_000,
          }, socket, guard);
          break;
        } catch (error) {
          if (!(error instanceof HerdrError)) throw error;
          if (error.code === "agent_pane_busy" && Date.now() < shellDeadline) {
            await Bun.sleep(100);
            continue;
          }
          if (given !== null || attempt === 3 || error.code !== "agent_name_taken") throw error;
          attempt += 1;
        }
      }
    }
    // A confirmed start belongs to the old runtime even if its pane ID has since been reused.
    if (!guard || guard()) launchedAgents.launched(paneId, kind);
    return { agent_started: true };
  } catch (error) {
    // a launcher that never ran: its folder goes, and Ovis stops waiting for its server
    launcher?.abandon();
    return {
      agent_started: false,
      error: requestFault(error, "agent_start_failed"),
    };
  } finally {
    resumeLock?.[Symbol.dispose]();
  }
}

type ContinueProcessInfo = { shell_pid?: number | null; foreground_process_group_id?: number | null; foreground_processes?: readonly { pid?: number | null; name?: string | null; argv?: readonly unknown[] | null }[] };

export interface ContinueLaunchOptions {
  continuesExecutable: string;
  sessionId: string;
  targetKind: string;
  continuesTarget: string;
  cwd?: string | null;
  platform?: string;
  settingsDir?: string;
  paneProcesses?: (paneId: string) => Promise<ContinueProcessInfo | undefined>;
  readPane?: (paneId: string) => Promise<Pick<HerdrPane, "agent"> | undefined>;
  sendText?: (paneId: string, text: string) => Promise<unknown>;
  sendKeys?: (paneId: string, keys: string[]) => Promise<unknown>;
  shellTimeoutMs?: number;
  startTimeoutMs?: number;
}

const normalizeContinueKind = (kind: string | null | undefined): string | null => {
  if (!kind) return null;
  const canonical = reportedAgent(labelledAgent(kind)) ?? kind;
  if (canonical === "dsh") return "dsh-tui";
  if (canonical === "caveman-code") return "caveman";
  if (canonical === "qwen-code") return "qwen";
  return canonical;
};

const sameContinueKind = (detected: string | null | undefined, targetKind: string): boolean => {
  const left = normalizeContinueKind(detected);
  const right = normalizeContinueKind(targetKind);
  return left !== null && right !== null && left === right;
};

const processMatchesContinueKind = (
  entry: { name?: string | null; argv?: readonly unknown[] | null },
  targetKind: string,
  platform: ProgramPlatform,
): boolean => {
  if (sameContinueKind(entry.name, targetKind)) return true;
  const argv = entry.argv?.length ? entry.argv.map(String) : entry.name ? [entry.name] : null;
  if (!argv) return false;
  const fromCatalog = processAgent(argv, platform);
  if (sameContinueKind(fromCatalog, targetKind)) return true;
  const normalizedTarget = normalizeContinueKind(targetKind);
  if (normalizedTarget && Object.hasOwn(SHELL_AGENTS, normalizedTarget) && SHELL_AGENTS[normalizedTarget]!(argv)) return true;
  if (normalizedTarget === "devin" && isDevinProcess(argv)) return true;
  if (normalizedTarget === "kiro" && isKiroChatProcess(argv)) return true;
  return false;
};

const isIdleShell = (info: ContinueProcessInfo | null | undefined, platform: string): boolean => {
  const shellPid = info?.shell_pid;
  const processes = info?.foreground_processes ?? [];
  if (shellPid == null || processes.length !== 1) return false;
  const [front] = processes;
  if (front?.pid !== shellPid) return false;
  if (platform === "win32") return true;
  if (info?.foreground_process_group_id != null && info.foreground_process_group_id !== shellPid) return false;
  return plainPosixShell((front.argv ?? []).map(String));
};

/**
 * Hands an existing session off to `targetKind` with `continues resume <id> --in <target> --no-tui`, typed into a
 * fresh tab's idle shell, with the launch arguments Ovis gives that agent (its approvals hook) after `--`.
 */
export async function continueAgentLaunch(
  paneId: string,
  options: ContinueLaunchOptions,
): Promise<{ agent_started: true } | { agent_started: false; error: { code: string; message: string } }> {
  let usedApprovals = false;
  try {
    if (hcMachine() !== null) {
      return { agent_started: false, error: { code: "other_machine", message: "Continue in starts only on the PC that runs Ovis" } };
    }
    const kind = options.targetKind;
    const platform = options.platform ?? process.platform;
    const { launch } = agentDriver(kind);
    let args: string[] | undefined;
    if (approvals !== null && approvals.hub.handles(kind)) {
      const probe = await approvals.probe(kind);
      const cmdPath = capabilities().launcher && platform !== "win32" ? probe?.executable : null;
      const projectCwd = !launch.shell && launch.projectSettings ? (options.cwd ?? await paneGet(paneId).then((pane) => pane.cwd ?? null, () => null)) : null;
      args = approvals.hub.launchArgs(kind, paneId, undefined, !(launch.shell && launch.mod) || cmdPath ? probe?.version ?? null : null, projectCwd);
      usedApprovals = true;
    }
    const extraArgs = args === undefined ? [] : !launch.shell && launch.args ? launch.args(kind, args, { platform, dir: options.settingsDir }) : args;
    const env: Record<string, string> = { CONTINUES_OVIS: "1" };
    const readProcesses = options.paneProcesses ?? ((id: string) => paneProcessInfo(id));
    const sendText = options.sendText ?? ((id: string, text: string) => inputController.sendText(ovisWriter("agent"), id, text));
    const sendKeys = options.sendKeys ?? ((id: string, keys: string[]) => inputController.sendKeys(ovisWriter("agent"), id, keys));
    const shellDeadline = Date.now() + (options.shellTimeoutMs ?? 10_000);
    let shellInfo: ContinueProcessInfo | undefined;
    for (;;) {
      shellInfo = await readProcesses(paneId).catch(() => undefined);
      if (isIdleShell(shellInfo, platform)) break;
      if (Date.now() >= shellDeadline) throw new HerdrError("agent_pane_busy", `pane ${paneId} has no idle shell in front`);
      await Bun.sleep(100);
    }
    const continuesArgs = [
      "resume", options.sessionId, "--in", options.continuesTarget, "--no-tui",
      ...(extraArgs.length > 0 ? ["--", ...extraArgs] : []),
    ];
    if (platform !== "win32") {
      const envPairs = Object.entries(env).map(([name, value]) => `${name}=${value}`);
      const command = shellCommandLine("posix", "/usr/bin/env", [...envPairs, options.continuesExecutable, ...continuesArgs]);
      await sendText(paneId, `${command}\r`);
      const startDeadline = Date.now() + (options.startTimeoutMs ?? 30_000);
      let seenActivity = false;
      let targetDetected = false;
      const readPane = options.readPane ?? (options.paneProcesses ? async () => undefined : (id: string) => paneGet(id).catch(() => undefined));
      const programPlatform: ProgramPlatform = platform === "darwin" ? "macos" : platform === "linux" ? "linux" : "posix";
      for (;;) {
        const [info, pane] = await Promise.all([
          readProcesses(paneId).catch(() => undefined),
          readPane(paneId).catch(() => undefined),
        ]);
        const processes = info?.foreground_processes ?? [];
        const idle = isIdleShell(info, platform);
        if (sameContinueKind(pane?.agent, kind) || processes.some((entry) => processMatchesContinueKind(entry, kind, programPlatform))) {
          targetDetected = true;
          break;
        }
        if (!idle && processes.length > 0) seenActivity = true;
        else if (seenActivity && idle) throw new Error("continues exited before starting the target agent");
        if (Date.now() >= startDeadline) break;
        await Bun.sleep(150);
      }
      if (!targetDetected) {
        if (seenActivity) return { agent_started: false, error: { code: "agent_still_starting", message: `${options.targetKind} is still starting in the new tab.` } };
        throw new Error("continues did not start in the pane");
      }
    } else {
      const front = shellInfo?.foreground_processes?.[0]?.argv?.[0];
      const shell = paneShell(typeof front === "string" ? front : "powershell.exe");
      const command = shell === "cmd"
        ? `${Object.entries(env).map(([name, value]) => {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error("invalid environment variable name");
          return `set ${cmdQuote(`${name}=${value}`)}`;
        }).join(" && ")} && ${shellCommandLine("cmd", options.continuesExecutable, continuesArgs)}`
        : `${Object.entries(env).map(([name, value]) => `$env:${name}=${psQuote(value)}`).join("; ")}; ${shellCommandLine("powershell", options.continuesExecutable, continuesArgs)}`;
      await sendText(paneId, command);
      await sendKeys(paneId, ["Enter"]);
    }
    launchedAgents.launched(paneId, kind);
    return { agent_started: true };
  } catch (error) {
    if (usedApprovals) approvals?.hub.forget(paneId);
    return { agent_started: false, error: requestFault(error, "agent_start_failed") };
  }
}
