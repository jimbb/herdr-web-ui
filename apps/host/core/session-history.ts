/**
 * A history row is bound to the store it came from. Two Claude stores can contain the same session ID.
 * Re-check the source before launch and the started process afterwards, even when the shell inherited
 * the right environment. A startup script can select a different store.
 */
import { basename, dirname } from "node:path";
import type { SessionContinueResponse, SessionHistoryAgent, SessionHistoryResponse, SessionResumeRequest, SessionResumeResponse, SessionSnapshot } from "../../../packages/protocol/protocol.ts";
import { continuesTargetForAgent } from "../../../packages/protocol/continues.ts";
import { rolloutThread } from "../agents/codex/codex.ts";
import { resolveAgent } from "../agents/common/pane-context.ts";
import { ConversationNotStarted, ConversationUnavailable } from "../agents/common/conversation-shared.ts";
import { paneTranscript, type NativeTranscript } from "../panes/transcript-paths.ts";
import { findContinuesExecutable } from "../panes/continues.ts";
import { claudeRecordOnlyIn, claudeStoreOf, herdrLaunchSource, hintedClaudeSource, paneClaudeSource, processLaunchSource, windowsShellClaude, type PaneProcess } from "../agents/claude/claude-store.ts";
import { AmbiguousClaudeStore, isClaudeProcess, type ClaudeSource } from "../agents/claude/claude-sessions.ts";
import { coreConnection, hcMachine } from "../herdr-core/runtime.ts";
import { capabilities } from "../runtime/capabilities.ts";
import type { AgentController } from "./agent-controller.ts";
import { continueAgentLaunch, type agentLaunch, type ContinueLaunchOptions } from "../panes/agent-launch.ts";
import { recentProcessTable } from "../agents/common/agent-processes.ts";
import { HerdrError, herdrSocketPath, paneProcessInfo, sessionSnapshot, tabClose, tabCreate } from "../herdr/client.ts";
import { listSessions, type SessionHistoryOptions } from "../panes/session-history.ts";
import type { ProcessRow } from "../platform/windows-processes.ts";
import { userHome } from "../../../packages/protocol/user-home.ts";
import { PiMetadataBusy } from "../agents/pi/pi-session-metadata.ts";
import { lockSessionResume, resumeSessionId } from "../panes/session-resume.ts";

type Snapshot = Pick<SessionSnapshot, "workspaces" | "tabs" | "panes">;
export interface PaneProcesses { shell_pid?: number | null; foreground_processes?: PaneProcess[] }

export interface StoreOptions {
  stores?: SessionHistoryOptions;
  snapshot?: () => Promise<Snapshot>;
  paneProcesses?: (paneId: string) => Promise<PaneProcesses | undefined>;
  launchSource?: () => Promise<ClaudeSource>;
  platform?: string;
  table?: () => Promise<ProcessRow[]>;
  tabs?: { create: typeof tabCreate; start: typeof agentLaunch; close: typeof tabClose };
  launchCheckMs?: number;
  agentResume?: { active(harness: string, session: string): Promise<boolean>; take(harness: string, session: string): void };
}

export interface HistoryFault {
  status: number;
  error: { code: string; message: string };
}
const refuse = (status: number, code: string, message: string): HistoryFault => ({ status, error: { code, message } });
const storeUnknown = () => refuse(409, "claude_store_unknown", "which Claude store this pane uses cannot be told");

const herdrPaneProcesses = (paneId: string): Promise<PaneProcesses | undefined> => paneProcessInfo(paneId);

const launchKeepsAbsence = async (options: StoreOptions): Promise<boolean> =>
  (await (options.launchSource ?? defaultLaunchSource)()).state === "absent";

/** herdr's server hands a new tab its environment; on herdr-core the core process does, not this server. */
async function defaultLaunchSource(): Promise<ClaudeSource> {
  if (capabilities().spawner === "server") return herdrLaunchSource(herdrSocketPath());
  // hc not answering: no proof of what a new terminal gets, so no resume offered from it
  const status = await coreConnection().call("server.status", {}).catch(() => null);
  return typeof status?.pid === "number" ? processLaunchSource(status.pid) : { state: "unreadable" };
}

/**
 * A workspace's folder: its worktree checkout when herdr names one, else the folder of its
 * first tab's first pane, where herdr opens a new tab.
 */
export function workspaceFolder(snapshot: Snapshot, workspaceId: string): string | null {
  const workspace = snapshot.workspaces.find((entry) => entry.workspace_id === workspaceId);
  if (!workspace) return null;
  if (workspace.worktree?.checkout_path) return workspace.worktree.checkout_path;
  const tabs = snapshot.tabs.filter((tab) => tab.workspace_id === workspaceId).sort((a, b) => a.number - b.number);
  for (const tab of tabs) {
    const pane = snapshot.panes.find((entry) => entry.tab_id === tab.tab_id && typeof entry.cwd === "string" && entry.cwd !== "");
    if (pane?.cwd) return pane.cwd;
  }
  return null;
}

const isClaude = (entry: PaneProcess) => isClaudeProcess({ name: entry.name ?? undefined, argv0: entry.argv0 ?? undefined, argv: entry.argv ?? undefined });

async function paneStore(paneId: string, options: StoreOptions, { reportedClaude = false, started = false } = {}): Promise<{ store: NonNullable<Awaited<ReturnType<typeof claudeStoreOf>>>; claude: boolean; wrapped: boolean; pid: number | null } | null> {
  let processes: PaneProcesses | undefined;
  try { processes = await (options.paneProcesses ?? herdrPaneProcesses)(paneId); } catch { return null; }
  // only processes herdr reported say there is no Claude: an answer without them is no answer
  let foreground = processes?.foreground_processes;
  if (processes === undefined || !Array.isArray(foreground) || foreground.length === 0) return null;
  const platform = options.platform ?? process.platform;
  const table = options.table ?? recentProcessTable;
  const home = options.stores?.home ?? userHome();
  if (platform === "win32" && !foreground.some(isClaude)) {
    // herdr names only the shell on Windows, even while Claude runs in it
    if (typeof processes.shell_pid !== "number") return null;
    let below: PaneProcess[] | null;
    try { below = await windowsShellClaude(processes.shell_pid, table, home); } catch { return null; }
    if (below === null) return null;
    foreground = below;
  }
  let wrapper: Awaited<ReturnType<typeof hintedClaudeSource>> = null;
  if (platform === "linux" && capabilities().foreground === "job") {
    // The snapshot's agent can lag the foreground job, and its argv can say "claude" even for a wrapper.
    try { wrapper = await hintedClaudeSource(foreground, { requireReadable: reportedClaude && !foreground.some(isClaude) }); }
    catch (error) { if (error instanceof AmbiguousClaudeStore) return null; throw error; }
  }
  const observed = wrapper === null ? foreground : foreground.filter(({ pid }) => !wrapper.pids.includes(pid));
  const claude = observed.filter(isClaude);
  // A source lists the wrapper's store, but a new tab must prove where its actual Claude writes.
  const selectedWrapper = started ? null : wrapper;
  const source = selectedWrapper === null ? await paneClaudeSource(observed, home, platform, table) : selectedWrapper.source;
  const store = await claudeStoreOf(source, selectedWrapper?.home ?? home, options.stores?.env ?? process.env);
  return store === null ? null : { store, claude: claude.length > 0, wrapped: wrapper !== null, pid: claude.length === 1 ? claude[0]?.pid ?? null : null };
}

/**
 * The store the Claude a resume started in `paneId` came up on, once it says one, and whether it
 * writes `listedDir`; null when it says no store within `launchCheckMs`. Linux and macOS read a
 * process's environment exactly (/proc, sysctl). Windows lets no one read it: the store there is
 * found by Claude's live PID record, which must be in the listed store's folder and in no other
 * store Claude may use (claude-store.ts claudeRecordOnlyIn: a copy of a store holds the same
 * record). Claude writes the record as it starts, so it is waited for too.
 */
async function startedStore(paneId: string, listedDir: string, options: StoreOptions, stopped: () => boolean = () => false): Promise<{ store: NonNullable<Awaited<ReturnType<typeof paneStore>>>["store"]; writesListed: boolean } | null> {
  const deadline = Date.now() + (options.launchCheckMs ?? 15_000);
  const platform = options.platform ?? process.platform;
  const home = options.stores?.home ?? userHome();
  let landed: Awaited<ReturnType<typeof paneStore>> = null;
  for (;;) {
    if (stopped()) return null;
    const found = await paneStore(paneId, options, { started: true });
    if (found?.claude) {
      landed = found;
      if (platform === "linux" || platform === "darwin") return { store: found.store, writesListed: true };
      if (found.pid !== null && await claudeRecordOnlyIn(home, found.pid, listedDir, platform, options.table ?? recentProcessTable)) return { store: found.store, writesListed: true };
    }
    if (Date.now() >= deadline) return landed === null ? null : { store: landed.store, writesListed: false };
    await Bun.sleep(200);
  }
}

/**
 * Whether a started Claude came up on the listed store: the same key, or, where its store was found
 * by its Windows PID record (which cannot say how the store was chosen), the same folder.
 */
const sameStore = (landed: { key: string; place: string; chosen: boolean }, listed: { key: string; place: string }) =>
  landed.key === listed.key || (!landed.chosen && landed.place === listed.place);

const inStore = (stores: SessionHistoryOptions | undefined, { dir, project }: { dir: string; project: string | null }): SessionHistoryOptions =>
  ({ ...stores, env: { ...(stores?.env ?? process.env), CLAUDE_CONFIG_DIR: dir }, claudeProjectName: project });

export interface HistoryQuery { workspaceId: string; agent: SessionHistoryAgent; paneId: string | null }

export async function readHistory({ workspaceId, agent, paneId }: HistoryQuery, options: StoreOptions): Promise<SessionHistoryResponse | HistoryFault> {
  const snapshot = await (options.snapshot ?? sessionSnapshot)();
  if (!snapshot.workspaces.some(entry => entry.workspace_id === workspaceId)) return refuse(404, "workspace_not_found", "no such workspace");
  // the pane is checked before any store is read: a pane of another workspace lists nothing, and a
  // pane that is gone is a stale source, as the resume route answers it
  const pane = paneId === null ? undefined : snapshot.panes.find((entry) => entry.pane_id === paneId);
  if (paneId !== null) {
    if (pane === undefined) return refuse(409, "stale_source", "the pane the list was asked for is gone: list the sessions again");
    if (pane.workspace_id !== workspaceId) return refuse(400, "pane_not_in_workspace", "pane_id must name a pane of the workspace");
  }
  const cwd = workspaceFolder(snapshot, workspaceId);
  if (cwd === null) return refuse(409, "no_folder", "the workspace has no folder to list sessions for");
  let sessions;
  if (agent === "claude" && paneId !== null) {
    const found = await paneStore(paneId, options, { reportedClaude: pane?.agent === "claude" });
    if (found === null) return storeUnknown();
    const { store } = found;
    // a store whose choice cannot be repeated in a new tab is listed without a source: its Resume is withheld
    const repeatable = !found.wrapped && (store.env !== null || await launchKeepsAbsence(options));
    const source = repeatable ? { pane_id: paneId, store_key: store.key } : null;
    sessions = listSessions("claude", cwd, inStore(options.stores, store)).map((row) =>
      found.wrapped ? { ...row, resume: null } : row.resume === null || source === null ? row : { ...row, resume: { ...row.resume, source } });
  } else {
    try { sessions = await listSessions(agent, cwd, options.stores); }
    catch (error) {
      if (!(error instanceof PiMetadataBusy)) throw error;
      return refuse(503, "session_history_busy", error.message);
    }
  }
  return { workspace_id: workspaceId, agent, cwd, sessions };
}

export const resumeTimedOut = () => refuse(504, "resume_timed_out", "the resume took too long, so it was stopped; a tab it started is closed once its start ends");
const inProgress = () => refuse(409, "resume_in_progress", "this session is still being resumed: try again once that ends");

/** Hold the resume lock until a timed-out launch has also finished its cleanup. */
export async function resumeHistory(
  controller: AgentController,
  { workspace_id: workspaceId, pane_id: paneId, session_id: sessionId, store_key: storeKey }: SessionResumeRequest,
  options: StoreOptions,
  late: () => boolean,
): Promise<SessionResumeResponse | HistoryFault> {
  using lock = lockSessionResume("claude", sessionId);
  if (!lock) return inProgress();
  const current = controller.sessions.captureLifetime();
  const checkRuntime = () => { if (!current()) throw new HerdrError("connect_failed", "herdr changed while resuming the session"); };
  const snapshot = await (options.snapshot ?? sessionSnapshot)();
  if (!snapshot.workspaces.some((entry) => entry.workspace_id === workspaceId)) return refuse(404, "workspace_not_found", "no such workspace");
  const source = snapshot.panes.find((pane) => pane.pane_id === paneId);
  if (source === undefined) return refuse(409, "stale_source", "the pane the list came from is gone: list the sessions again");
  if (source.workspace_id !== workspaceId) return refuse(400, "pane_not_in_workspace", "pane_id must name a pane of the workspace");
  const cwd = workspaceFolder(snapshot, workspaceId);
  if (cwd === null) return refuse(409, "no_folder", "the workspace has no folder to list sessions for");
  const found = await paneStore(paneId, options, { reportedClaude: source.agent === "claude" });
  if (found === null) return storeUnknown();
  const { store } = found;
  if (store.key !== storeKey) return refuse(409, "stale_source", "the pane's Claude store changed since the list: list the sessions again");
  const resume = listSessions("claude", cwd, inStore(options.stores, store)).find(row => row.id === sessionId && row.resume !== null)?.resume;
  if (!resume) {
    return refuse(404, "session_not_found", "no such session in this folder's store");
  }
  if (await options.agentResume?.active("claude", sessionId)) return refuse(409, "session_in_use", "an agent's child is running this session");
  for (const pane of snapshot.panes) {
    if (pane.pane_id.includes("/") || resumeSessionId("claude", pane.agent_session) !== sessionId) continue;
    const showing = pane.pane_id === paneId ? found : await paneStore(pane.pane_id, options, { reportedClaude: pane.agent === "claude" });
    if (showing?.store.place === store.place) {
      checkRuntime();
      options.agentResume?.take("claude", sessionId);
      return { action: "opened", workspace_id: pane.workspace_id, pane_id: pane.pane_id };
    }
  }
  if (found.wrapped) return refuse(409, "launch_wrapped", "a new tab cannot resume this Claude session through its wrapper");
  if (store.env === null && !await launchKeepsAbsence(options)) return refuse(409, "launch_unsupported", "a new tab here would not start Claude in the same store");
  const tabs = options.tabs ?? { create: tabCreate, close: tabClose };
  if (late()) return resumeTimedOut();
  checkRuntime();
  options.agentResume?.take("claude", sessionId);
  const created = await tabs.create({ workspaceId, cwd, ...(store.env === null ? {} : { env: store.env }) }, undefined, current);
  const close = () => { checkRuntime(); return tabs.close(created.tab.tab_id, undefined, current); };
  const abandon = async () => { await close(); return resumeTimedOut(); };
  checkRuntime();
  if (late()) return await abandon();
  const agent = { kind: "claude", args: resume.argv.slice(1) };
  const launched = await (options.tabs ? options.tabs.start(created.root_pane.pane_id, agent, undefined, undefined, { resumeLock: lock, guard: current })
    : controller.launch(created.root_pane.pane_id, agent, undefined, lock, current));
  checkRuntime();
  if (late()) return await abandon();
  if (launched.agent_started) {
    const landed = await startedStore(created.root_pane.pane_id, store.dir, options, () => late() || !current());
    checkRuntime();
    if (late()) return await abandon();
    if (landed === null) {
      await close();
      return refuse(409, "launch_store_unknown", "the new tab's Claude did not say its store in time, so its tab was closed");
    }
    if (!landed.writesListed || !sameStore(landed.store, store)) {
      await close();
      return refuse(409, "launch_store_changed", "the new tab's shell chose another Claude store, so its tab was closed");
    }
  }
  return { action: "created", workspace_id: created.tab.workspace_id, pane_id: created.root_pane.pane_id, ...launched };
}

export interface ContinueOptions extends StoreOptions {
  continuesExecutable?: () => Promise<string | null>;
  paneTranscript?: (paneId: string, codexHome?: string, snapshot?: SessionSnapshot, devinDbPath?: string, opencodeDb?: string, hermesHome?: string) => Promise<NativeTranscript>;
  continueLaunch?: (paneId: string, launch: ContinueLaunchOptions) => ReturnType<typeof continueAgentLaunch>;
}

export const CONTINUE_SESSION_ID = /^[A-Za-z0-9_][A-Za-z0-9_.:+-]{0,255}$/;
const FILE_SESSION_ID = /(?:^|[_-])([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i;
export const continueTimedOut = () => refuse(504, "continue_timed_out", "continuing took too long, so it was stopped; a tab it started is closed once its start ends");

function paneAgentSessionId(agent: string, info: { agent?: string; kind?: string; value?: string } | null | undefined): string | null {
  if (info?.agent !== agent || typeof info.value !== "string") return null;
  if (info.kind === "id") return CONTINUE_SESSION_ID.test(info.value) ? info.value : null;
  return info.kind === "path" ? FILE_SESSION_ID.exec(info.value.split(/[/\\]/).at(-1) ?? "")?.[1] ?? null : null;
}

function sessionFromTranscript(transcript: NativeTranscript): { agent: string | null; id: string | null } {
  switch (transcript.source) {
    case "claude-transcript": return { agent: "claude", id: basename(transcript.path, ".jsonl") || null };
    case "codex-transcript": return { agent: "codex", id: rolloutThread(transcript.path) };
    case "agy-transcript": return { agent: "agy", id: ("agy" in transcript ? transcript.agy?.session : undefined) ?? null };
    case "grok-transcript": return { agent: "grok", id: basename(dirname(transcript.path)) || null };
    case "cmd-transcript": return { agent: "cmd", id: basename(transcript.path, ".jsonl") || null };
    case "opencode-transcript": return { agent: "opencode", id: transcript.session || null };
    case "devin-transcript": return { agent: "devin", id: transcript.session || null };
    case "copilot-transcript": return { agent: "copilot", id: basename(dirname(transcript.path)) || null };
    case "kimi-transcript": return { agent: "kimi", id: basename(dirname(transcript.path)) || null };
    case "kiro-transcript": return { agent: "kiro", id: transcript.session || null };
    case "dsh-transcript": return { agent: "dsh-tui", id: basename(dirname(transcript.path)) || null };
    case "gjc-transcript": case "hermes-transcript": case "letta-transcript": case "muse-transcript": case "omo-transcript": case "omp-transcript": case "pi-transcript":
    default: return { agent: null, id: null };
  }
}

export interface ContinueQuery {
  workspaceId: string;
  targetKind: string;
  continuesTarget: string;
  paneId?: string | undefined;
  session: { agent: string; id: string; cwd?: string | null } | null;
}

/**
 * Hands an agent session off to a different agent: `continues resume <id> --in <target> --no-tui` in a fresh tab of
 * `workspaceId`, the session the pane's agent reports or its native transcript names, or a listed session.
 */
export async function continueHistory({ workspaceId, targetKind, continuesTarget, paneId, session }: ContinueQuery, options: ContinueOptions, late: () => boolean): Promise<SessionContinueResponse | HistoryFault> {
  if (hcMachine() !== null) return refuse(409, "other_machine", "Continue in starts only on the PC that runs Ovis");
  const continuesExecutable = await (options.continuesExecutable ?? findContinuesExecutable)();
  if (continuesExecutable === null) return refuse(409, "continues_unavailable", "continues is not installed on this PC");
  const snapshot = await (options.snapshot ?? sessionSnapshot)();
  if (!snapshot.workspaces.some((entry) => entry.workspace_id === workspaceId)) return refuse(404, "workspace_not_found", "no such workspace");
  const sourcePane = paneId === undefined ? undefined : snapshot.panes.find((pane) => pane.pane_id === paneId);
  if (paneId !== undefined) {
    if (sourcePane === undefined) return refuse(409, "stale_source", "the pane the session was asked for is gone");
    if (sourcePane.workspace_id !== workspaceId) return refuse(400, "pane_not_in_workspace", "pane_id must name a pane of the workspace");
  }
  let sourceAgent = session?.agent ?? (sourcePane ? resolveAgent(sourcePane).agent ?? null : null);
  let sessionId = session?.id ?? null;
  if (sessionId === null && sourcePane !== undefined) {
    if (sourceAgent) {
      sessionId = paneAgentSessionId(sourceAgent, sourcePane.agent_session);
      if (sessionId === null && sourceAgent === "codex" && sourcePane.agent_session?.kind === "path") sessionId = rolloutThread(sourcePane.agent_session.value);
    }
    if (sessionId === null || sourceAgent === null) {
      try {
        const transcript = await (options.paneTranscript ?? paneTranscript)(sourcePane.pane_id, options.stores?.codexHome, snapshot as SessionSnapshot, undefined, options.stores?.opencodeDb, options.stores?.hermesHome);
        const fromTranscript = sessionFromTranscript(transcript);
        if (sourceAgent === null && fromTranscript.agent !== null) sourceAgent = fromTranscript.agent;
        if (sessionId === null && fromTranscript.id !== null) sessionId = fromTranscript.id;
      } catch (error) {
        if (!(error instanceof ConversationUnavailable) && !(error instanceof ConversationNotStarted)) throw error;
      }
    }
  }
  if (sourceAgent === null) return refuse(409, "no_session_id", "this pane has no agent session to continue");
  const sourceContinues = continuesTargetForAgent(sourceAgent);
  if (sourceContinues === null) return refuse(400, "unsupported_source", "continues does not support continuing from that agent");
  if (sourceContinues === continuesTarget || sourceAgent === targetKind) return refuse(400, "same_agent", "choose a different agent to continue in");
  if (sessionId === null || !CONTINUE_SESSION_ID.test(sessionId)) return refuse(409, "no_session_id", "this pane has no saved session id yet to continue");
  const cwd = (session?.cwd && session.cwd !== "" ? session.cwd : null)
    ?? (sourcePane?.foreground_cwd && sourcePane.foreground_cwd !== "" ? sourcePane.foreground_cwd : null)
    ?? (sourcePane?.cwd && sourcePane.cwd !== "" ? sourcePane.cwd : null)
    ?? workspaceFolder(snapshot, workspaceId);
  if (cwd === null) return refuse(409, "no_folder", "the workspace has no folder to open the new tab in");
  let claudeEnv: Record<string, string> | null = null;
  if (sourceAgent === "claude" && paneId !== undefined) {
    claudeEnv = await paneStore(paneId, options, { reportedClaude: sourcePane?.agent === "claude" }).then((found) => found?.store.env ?? null, () => null);
  }
  const tabs: { create: typeof tabCreate; close: typeof tabClose } = options.tabs ?? { create: tabCreate, close: tabClose };
  if (late()) return continueTimedOut();
  const created = await tabs.create({ workspaceId, cwd, ...(claudeEnv === null ? {} : { env: claudeEnv }) });
  const abandon = async (): Promise<HistoryFault> => { await tabs.close(created.tab.tab_id); return continueTimedOut(); };
  if (late()) return await abandon();
  const launched = await (options.continueLaunch ?? continueAgentLaunch)(created.root_pane.pane_id, {
    continuesExecutable, sessionId, targetKind, continuesTarget, cwd,
    ...(options.platform ? { platform: options.platform } : {}),
    ...(options.paneProcesses ? { paneProcesses: options.paneProcesses } : {}),
    ...(options.launchCheckMs !== undefined ? { shellTimeoutMs: options.launchCheckMs, startTimeoutMs: options.launchCheckMs } : {}),
  });
  if (late()) return await abandon();
  if (!launched.agent_started && launched.error.code !== "agent_still_starting") {
    await tabs.close(created.tab.tab_id).catch(() => {});
    return refuse(launched.error.code === "other_machine" || launched.error.code === "agent_pane_busy" ? 409 : 502, launched.error.code, launched.error.message);
  }
  return { action: "created", workspace_id: created.tab.workspace_id, pane_id: created.root_pane.pane_id, ...launched };
}
