import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import * as herdr from "../herdr/client.ts";
import * as runtime from "../herdr-core/runtime.ts";
import * as served from "../runtime/capabilities.ts";
import * as shellAgent from "../agents/shell-agents.ts";
import { dshEffortArgs } from "../agents/dsh/dsh-launch.ts";
import { agentLaunch, continueAgentLaunch, readAgentAliases, useApprovalHub } from "./agent-launch.ts";
import { ApprovalHub, type ApprovalAdapter } from "../approvals/hub.ts";
import { cmdApprovals } from "../approvals/cmd.ts";
import type { CodexServers } from "../approvals/codex-servers.ts";
import { launchedAgents } from "./launched-agents.ts";
import { requestIdContext } from "../platform/http.ts";
import { wordHerdrFailures } from "../herdr/worded-errors.ts";

const ULTRACODE = JSON.stringify({ ultracode: true });
const PANE = "agent-launch-test-pane";

describe("agentLaunch", () => {
  const starts: Parameters<typeof herdr.agentStart>[0][] = [];
  const roots: string[] = [];
  afterEach(() => {
    starts.length = 0;
    launchedAgents.forget(PANE);
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });
  const settingsDir = (): string => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ovis-agent-launch-")));
    roots.push(root);
    return join(root, "claude-settings");
  };
  const launch = async (kind: string, args: string[], options: { platform: string; settingsDir: string }) => {
    const start = spyOn(herdr, "agentStart").mockImplementation(async (params) => { starts.push(params); return {}; });
    try {
      expect(await agentLaunch(PANE, { kind, name: `${kind}-launch-test`, args }, undefined, undefined, options)).toEqual({ agent_started: true });
    } finally {
      start.mockRestore();
    }
    expect(starts).toHaveLength(1);
    return starts[0]!;
  };

  it("starts Claude Code on Windows with its inline JSON --settings as a file's path", async () => {
    const dir = settingsDir();
    const args = ["--effort", "medium", "--settings", ULTRACODE];
    const started = await launch("claude", args, { platform: "win32", settingsDir: dir });
    expect(started).toMatchObject({ name: "claude-launch-test", kind: "claude", paneId: PANE });
    expect(started.args!.slice(0, 3)).toEqual(["--effort", "medium", "--settings"]);
    expect(dirname(started.args![3]!)).toBe(dir);
    expect(readFileSync(started.args![3]!, "utf8")).toBe(ULTRACODE);
    expect(args).toEqual(["--effort", "medium", "--settings", ULTRACODE]);
  });

  it("hands the args on as they came off Windows, and another agent's on Windows", async () => {
    const dir = settingsDir();
    const claude = ["--effort", "medium", "--settings", ULTRACODE];
    expect((await launch("claude", claude, { platform: "linux", settingsDir: dir })).args).toBe(claude);
    starts.length = 0;
    const codex = ["--settings", ULTRACODE];
    expect((await launch("codex", codex, { platform: "win32", settingsDir: dir })).args).toBe(codex);
    expect(existsSync(dir)).toBe(false);
  });

  it("gives a shell-started agent its hook from the approval hub as one herdr starts, at the version read", async () => {
    const adapter = (kind: string): ApprovalAdapter => ({
      kind, supports: (version) => version === "1.0.0", launchArgs: (args, hook) => [...args ?? [], "--hook", hook.command],
      toCard: () => null, decision: () => null, toAnswer: () => "{}",
    });
    const hub = new ApprovalHub(join(dirname(settingsDir()), "h"), [adapter("omo"), adapter("hooked")], { relay: ["relay"] });
    const asked: string[] = [];
    useApprovalHub(hub, async (kind) => { asked.push(kind); return { version: "1.0.0" }; });
    const shell = spyOn(shellAgent, "startShellAgent").mockImplementation(async () => null);
    try {
      expect(await agentLaunch(PANE, { kind: "omo", args: ["--x"] })).toEqual({ agent_started: true });
      expect(shell.mock.calls[0]![2]).toEqual(["--x", "--hook", "relay"]);
      expect((await launch("hooked", ["--y"], { platform: "linux", settingsDir: settingsDir() })).args).toEqual(["--y", "--hook", "relay"]);
      expect(asked).toEqual(["omo", "hooked"]);
    } finally {
      shell.mockRestore();
      useApprovalHub(null);
      hub.stop();
    }
  });

  it("hands a Claude's hook the folder herdr says its pane is in", async () => {
    const folders: (string | null | undefined)[] = [];
    const claude: ApprovalAdapter = {
      kind: "claude", supports: () => true, launchArgs: (args, _hook, _dir, cwd) => { folders.push(cwd); return [...args ?? []]; },
      toCard: () => null, decision: () => null, toAnswer: () => "{}",
    };
    const hub = new ApprovalHub(join(dirname(settingsDir()), "h"), [claude], { relay: ["relay"] });
    useApprovalHub(hub, async () => ({ version: "2.1.330" }));
    const pane = spyOn(herdr, "paneGet").mockResolvedValue({ pane_id: PANE, workspace_id: "w1", tab_id: "w1:t1", terminal_id: PANE, cwd: "/work/project", agent_status: "idle", focused: true, revision: 0 });
    try {
      await launch("claude", [], { platform: "linux", settingsDir: settingsDir() });
      expect(folders).toEqual(["/work/project"]);
    } finally {
      pane.mockRestore();
      useApprovalHub(null);
      hub.stop();
    }
  });

  it("puts no label on a pane it starts an agent in on herdr-core: nothing reads one", async () => {
    const labelled: unknown[] = [];
    const core = { call: async (method: string, params: unknown) => { if (method === "terminal.label") labelled.push(params); return {}; } };
    const runtimeHere = spyOn(served, "capabilities").mockReturnValue(served.HERDR_CORE);
    const local = spyOn(runtime, "hcMachine").mockReturnValue(null);
    const connection = spyOn(runtime, "coreConnection").mockReturnValue(core as unknown as ReturnType<typeof runtime.coreConnection>);
    try {
      await launch("claude", [], { platform: "linux", settingsDir: settingsDir() });
    } finally { connection.mockRestore(); local.mockRestore(); runtimeHere.mockRestore(); }
    expect(labelled).toEqual([]);
  });

  it("hands --mod only to the cmd executable probed, not a workspace PATH override", async () => {
    const dir = dirname(settingsDir());
    const other = join(dir, "workspace bin");
    mkdirSync(other);
    for (const bin of [dir, other]) writeFileSync(join(bin, "cmd"), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 });
    const hub = new ApprovalHub(join(dir, "h"), [cmdApprovals]);
    useApprovalHub(hub, async () => ({ version: "1.93.4", executable: join(dir, "cmd") }));
    const runtime = spyOn(served, "capabilities").mockReturnValue(served.HERDR_CORE);
    // the server's own PATH lookup (#3843), not this machine's
    const found = spyOn(shellAgent, "shellAgentExecutable").mockReturnValue(join(dir, "cmd"));
    try {
      const plain = ["--name", "a user's run"];
      const start = await launch("cmd", plain, { platform: "linux", settingsDir: dir });
      for (const path of [dir, other]) {
        const proc = Bun.spawn([start.program!], { env: { ...process.env, PATH: path }, stdout: "pipe" });
        const words = (await new Response(proc.stdout).text()).trimEnd().split("\n");
        expect(await proc.exited).toBe(0);
        expect(words).toEqual(path === dir ? ["--mod", expect.stringMatching(/ovis-chat-bridge\.ts$/), ...plain] : plain);
      }
      starts.length = 0;
      runtime.mockReturnValue(served.HERDR);
      // on herdr the pane's shell starts Command Code (shell-agents.ts), without the mod
      const typed = spyOn(shellAgent, "startShellAgent").mockResolvedValue(null);
      try {
        expect(await agentLaunch(PANE, { kind: "cmd", name: "cmd-launch-test", args: plain }, undefined, undefined, { platform: "linux", settingsDir: dir })).toEqual({ agent_started: true });
        expect(typed.mock.calls.map((call) => call[2])).toEqual([plain]);
      } finally { typed.mockRestore(); }
    } finally { found.mockRestore(); runtime.mockRestore(); useApprovalHub(null); hub.stop(); }
  });

  it("starts a Codex through its launcher where the runtime runs one, and drops the launcher of a start that failed", async () => {
    const launches: { paneId: string; args: readonly string[] | undefined; version: string | null }[] = [];
    const abandoned: string[] = [];
    const codex = {
      launch: (paneId: string, args: readonly string[] | undefined, version: string | null) => { launches.push({ paneId, args, version }); return "/tmp/ovis-codex-x/launch"; },
      abandon: (paneId: string, program: string) => { abandoned.push(`${paneId} ${program}`); },
    } as unknown as CodexServers;
    const hub = new ApprovalHub(join(dirname(settingsDir()), "h"), []);
    useApprovalHub(hub, async () => ({ version: "0.171.0" }), codex);
    const runtimeHere = spyOn(served, "capabilities").mockReturnValue(served.HERDR_CORE);
    try {
      expect(await launch("codex", ["--model", "m"], { platform: "linux", settingsDir: settingsDir() })).toMatchObject({ kind: "codex", args: ["--model", "m"], program: "/tmp/ovis-codex-x/launch" });
      expect(launches).toEqual([{ paneId: PANE, args: ["--model", "m"], version: "0.171.0" }]);
      starts.length = 0;
      expect((await launch("codex", ["--model", "m"], { platform: "win32", settingsDir: settingsDir() })).program).toBeUndefined();
      starts.length = 0;
      const failing = spyOn(herdr, "agentStart").mockRejectedValue(new Error("no shell"));
      try {
        expect(await agentLaunch(PANE, { kind: "codex", name: "codex-1", args: [] }, undefined, undefined, { platform: "linux" })).toMatchObject({ agent_started: false });
      } finally { failing.mockRestore(); }
      expect(abandoned).toEqual([`${PANE} /tmp/ovis-codex-x/launch`]);
      runtimeHere.mockReturnValue(served.HERDR);
      expect((await launch("codex", ["--model", "m"], { platform: "linux", settingsDir: settingsDir() })).program).toBeUndefined();
      expect(launches).toHaveLength(2);
    } finally {
      runtimeHere.mockRestore();
      useApprovalHub(null);
      hub.stop();
    }
  });

  it("starts an agent only an alias names by that file with its args where the runtime quotes the name, and by name on herdr (#3727)", async () => {
    const launches: string[] = [];
    const codex = { launch: () => { launches.push("codex"); return "/tmp/ovis-codex-x/launch"; }, abandon: () => {} } as unknown as CodexServers;
    const hub = new ApprovalHub(join(dirname(settingsDir()), "h"), []);
    useApprovalHub(hub, async () => ({ version: "0.171.0" }), codex);
    readAgentAliases(async (kind) => kind === "claude" || kind === "codex" ? `/home/me/bin/${kind}` : null);
    const runtimeHere = spyOn(served, "capabilities").mockReturnValue(served.HERDR_CORE);
    try {
      expect(await launch("claude", ["--model", "m"], { platform: "linux", settingsDir: settingsDir() })).toMatchObject({ args: ["--model", "m"], agentProgram: "/home/me/bin/claude" });
      starts.length = 0;
      // the Codex launcher would start `codex` by name
      const started = await launch("codex", ["--model", "m"], { platform: "linux", settingsDir: settingsDir() });
      expect(started).toMatchObject({ args: ["--model", "m"], agentProgram: "/home/me/bin/codex" });
      expect(started.program).toBeUndefined();
      expect(launches).toEqual([]);
      starts.length = 0;
      expect((await launch("gemini", [], { platform: "linux", settingsDir: settingsDir() })).agentProgram).toBeUndefined();
      starts.length = 0;
      runtimeHere.mockReturnValue(served.HERDR);
      expect((await launch("claude", [], { platform: "linux", settingsDir: settingsDir() })).agentProgram).toBeUndefined();
    } finally {
      runtimeHere.mockRestore();
      readAgentAliases(async () => null);
      useApprovalHub(null);
      hub.stop();
    }
  });

  it("takes a dsh-tui launch's --effort off its command line, before -- only, and keeps only a level the check takes", () => {
    expect(dshEffortArgs([])).toEqual({ args: [], effort: undefined });
    expect(dshEffortArgs(["--effort", "low"])).toEqual({ args: [], effort: "low" });
    expect(dshEffortArgs(["--effort=off", "/tmp/project"])).toEqual({ args: ["/tmp/project"], effort: "off" });
    expect(dshEffortArgs(["--", "--effort", "bogus"])).toEqual({ args: ["--", "--effort", "bogus"], effort: undefined });
    expect(dshEffortArgs(["--effort", "high", "--", "--effort=max"])).toEqual({ args: ["--", "--effort=max"], effort: "high" });
    expect(dshEffortArgs(["--effort", "medium"]).effort).toBeUndefined();
  });

  describe("a dsh-tui start", () => {
    const home = (): string => dirname(settingsDir());
    const effortFile = (root: string): string => join(root, ".dsh-tui", "effort.json");
    const saved = (root: string): unknown => JSON.parse(readFileSync(effortFile(root), "utf8"));
    const shellStarts = (root: string) => {
      const calls: { kind: string; args: string[] | undefined; file: string | null; finish: (pid: number | null) => void; fail: (error: Error) => void }[] = [];
      const waiting: (() => void)[] = [];
      const spy = spyOn(shellAgent, "startShellAgent").mockImplementation((kind, _pane, args) => new Promise((resolve, reject) => {
        calls.push({ kind, args, file: existsSync(effortFile(root)) ? readFileSync(effortFile(root), "utf8") : null, finish: resolve, fail: reject });
        waiting.splice(0).forEach((wake) => wake());
      }));
      const called = async (count: number): Promise<void> => {
        while (calls.length < count) await new Promise<void>((wake) => waiting.push(wake));
      };
      return { calls, called, restore: () => spy.mockRestore() };
    };

    it("saves the checked level where dsh-tui's /effort does and types the command without it", async () => {
      const root = home();
      const shell = shellStarts(root);
      try {
        const launched = agentLaunch(PANE, { kind: "dsh-tui", args: ["--effort", "low", "/tmp/project"] }, undefined, undefined, { home: root });
        await shell.called(1);
        expect(shell.calls[0]!.args).toEqual(["/tmp/project"]);
        expect(JSON.parse(shell.calls[0]!.file!)).toEqual({ effort: "low" });
        shell.calls[0]!.finish(4242);
        expect(await launched).toEqual({ agent_started: true });
        expect(saved(root)).toEqual({ effort: "low" });
      } finally {
        shell.restore();
      }
    });

    it("saves nothing for another agent or for an effort after --", async () => {
      const root = home();
      const shell = shellStarts(root);
      try {
        const answers = [
          agentLaunch(PANE, { kind: "gjc", args: ["--effort", "low"] }, undefined, undefined, { home: root }),
          agentLaunch(PANE, { kind: "dsh-tui", args: ["--", "--effort", "bogus"] }, undefined, undefined, { home: root }),
        ];
        await shell.called(2);
        expect(shell.calls.map((call) => call.args)).toEqual([["--effort", "low"], ["--", "--effort", "bogus"]]);
        for (const call of shell.calls) call.finish(null);
        expect(await Promise.all(answers)).toEqual([{ agent_started: true }, { agent_started: true }]);
        expect(existsSync(join(root, ".dsh-tui"))).toBeFalse();
      } finally {
        shell.restore();
      }
    });

    it("refuses a chosen level with no home to save it in, and starts dsh-tui there when none was chosen", async () => {
      const shell = shellStarts(home());
      try {
        const refused = await agentLaunch(PANE, { kind: "dsh-tui", args: ["--effort", "max"] }, undefined, undefined, { home: "" });
        expect(refused).toMatchObject({ agent_started: false, error: { code: "agent_start_failed" } });
        expect(refused.agent_started === false && refused.error.message).toContain("effort.json");
        expect(shell.calls).toHaveLength(0);
        expect(existsSync(join(process.cwd(), ".dsh-tui"))).toBeFalse();

        const plain = agentLaunch(PANE, { kind: "dsh-tui", args: ["/tmp/project"] }, undefined, undefined, { home: "" });
        await shell.called(1);
        expect(shell.calls[0]!.args).toEqual(["/tmp/project"]);
        shell.calls[0]!.finish(null);
        expect(await plain).toEqual({ agent_started: true });
      } finally {
        shell.restore();
      }
    });

    it("puts the saved level back as it was when dsh-tui does not start", async () => {
      const root = home();
      mkdirSync(join(root, ".dsh-tui"));
      writeFileSync(effortFile(root), JSON.stringify({ effort: "high" }));
      const fresh = home();
      const shell = shellStarts(root);
      try {
        const kept = agentLaunch(PANE, { kind: "dsh-tui", args: ["--effort", "off"] }, undefined, undefined, { home: root });
        await shell.called(1);
        expect(saved(root)).toEqual({ effort: "off" });
        shell.calls[0]!.fail(new Error("dsh-tui did not start in the pane"));
        expect(await kept).toMatchObject({ agent_started: false, error: { message: "dsh-tui did not start in the pane" } });
        expect(saved(root)).toEqual({ effort: "high" });

        const none = agentLaunch(PANE, { kind: "dsh-tui", args: ["--effort", "low"] }, undefined, undefined, { home: fresh });
        await shell.called(2);
        expect(saved(fresh)).toEqual({ effort: "low" });
        shell.calls[1]!.fail(new Error("dsh-tui is not on this server's PATH or its login shell's"));
        expect(await none).toMatchObject({ agent_started: false });
        expect(existsSync(effortFile(fresh))).toBeFalse();
      } finally {
        shell.restore();
      }
    });

    it("leaves a level set meanwhile when dsh-tui does not start, with a file before or none", async () => {
      const root = home();
      mkdirSync(join(root, ".dsh-tui"));
      writeFileSync(effortFile(root), JSON.stringify({ effort: "high" }));
      const fresh = home();
      const shell = shellStarts(root);
      try {
        const kept = agentLaunch(PANE, { kind: "dsh-tui", args: ["--effort", "off"] }, undefined, undefined, { home: root });
        const made = agentLaunch(PANE, { kind: "dsh-tui", args: ["--effort", "low"] }, undefined, undefined, { home: fresh });
        await shell.called(2);
        for (const at of [root, fresh]) writeFileSync(effortFile(at), JSON.stringify({ effort: "max" }, null, 2));
        for (const call of shell.calls) call.fail(new Error("dsh-tui did not start in the pane"));
        expect(await Promise.all([kept, made])).toMatchObject([{ agent_started: false }, { agent_started: false }]);
        expect(saved(root)).toEqual({ effort: "max" });
        expect(saved(fresh)).toEqual({ effort: "max" });
      } finally {
        shell.restore();
      }
    });

    it("leaves the same level written again meanwhile when dsh-tui does not start", async () => {
      const root = home();
      mkdirSync(join(root, ".dsh-tui"));
      writeFileSync(effortFile(root), JSON.stringify({ effort: "high" }));
      const shell = shellStarts(root);
      try {
        const answer = agentLaunch(PANE, { kind: "dsh-tui", args: ["--effort", "off"] }, undefined, undefined, { home: root });
        await shell.called(1);
        writeFileSync(effortFile(root), JSON.stringify({ effort: "off" }, null, 2));
        utimesSync(effortFile(root), new Date(2001, 0, 1), new Date(2001, 0, 1));
        shell.calls[0]!.fail(new Error("dsh-tui did not start in the pane"));
        expect(await answer).toMatchObject({ agent_started: false });
        expect(saved(root)).toEqual({ effort: "off" });
      } finally {
        shell.restore();
      }
    });

    it("answers with the start's error when putting the level back fails too", async () => {
      const root = home();
      const shell = shellStarts(root);
      const warned = spyOn(console, "warn").mockImplementation(() => {});
      const removal = spyOn(fs, "rmSync").mockImplementation(() => { throw new Error("EACCES: permission denied"); });
      try {
        const answer = agentLaunch(PANE, { kind: "dsh-tui", args: ["--effort", "low"] }, undefined, undefined, { home: root });
        await shell.called(1);
        shell.calls[0]!.fail(new Error("dsh-tui did not start in the pane"));
        expect(await answer).toMatchObject({ agent_started: false, error: { code: "agent_start_failed", message: "dsh-tui did not start in the pane" } });
        expect(removal).toHaveBeenCalledTimes(1);
        expect(warned).toHaveBeenCalledTimes(1);
      } finally {
        removal.mockRestore();
        warned.mockRestore();
        shell.restore();
      }
    });
  });

  it("refuses a shell-started agent on another machine of the core, typing nothing into its shell", async () => {
    const machine = spyOn(runtime, "hcMachine").mockReturnValue({ name: "lab", id: "lab-id" });
    const typed = spyOn(herdr, "paneSendText").mockImplementation(async () => ({}) as never);
    try {
      const answer = await agentLaunch(PANE, { kind: "gjc" });
      expect(answer).toMatchObject({ agent_started: false, error: { code: "other_machine" } });
      expect(typed).not.toHaveBeenCalled();
    } finally {
      machine.mockRestore();
      typed.mockRestore();
    }
  });
});

describe("a failed agent start's answer", () => {
  it("is worded by the request's view of failed herdr calls, and answers as before without one", async () => {
    const view = () => ({ code: "worded", message: "the view's words" });
    const start = spyOn(herdr, "agentStart").mockImplementation(async () => { throw new herdr.HerdrError("agent_name_taken", "herdr's own words", true, true); });
    try {
      const plain = await agentLaunch(PANE, { kind: "claude", name: "claude-view-test" });
      expect(plain).toEqual({ agent_started: false, error: { code: "agent_name_taken", message: "herdr's own words" } });
      const worded = await requestIdContext.run({ id: "r", route: "" }, async () => {
        wordHerdrFailures(view, (reason) => reason);
        return agentLaunch(PANE, { kind: "claude", name: "claude-view-test" });
      });
      expect(worded).toEqual({ agent_started: false, error: view() });
    } finally { start.mockRestore(); }
  });
});

describe("an agent start that failed in the bridge", () => {
  it("keeps agent_start_failed in the view's sentence, and its own words without a view", async () => {
    const view = () => ({ code: "worded", message: "the view's words" });
    const start = spyOn(herdr, "agentStart").mockImplementation(async () => { throw new TypeError("a fault of the bridge's own"); });
    try {
      const plain = await agentLaunch(PANE, { kind: "claude", name: "claude-type-test" });
      const worded = await requestIdContext.run({ id: "r", route: "" }, async () => {
        wordHerdrFailures(view, (reason) => reason);
        return agentLaunch(PANE, { kind: "claude", name: "claude-type-test" });
      });
      expect([plain, worded]).toEqual([{ agent_started: false, error: { code: "agent_start_failed", message: "a fault of the bridge's own" } },
        { agent_started: false, error: { code: "agent_start_failed", message: view().message } }]);
    } finally { start.mockRestore(); }
  });
});

// Continue in… types `continues resume` into a new tab's idle shell, with the target's approvals hook after `--`
// (upstream has no harness tool door or built-in browser grant to arm, #5744, #5758)
describe("continueAgentLaunch", () => {
  const roots: string[] = [];
  afterEach(() => {
    useApprovalHub(null);
    launchedAgents.forget(PANE);
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });
  /** an approval hub whose `kind` adapter adds a hook after the agent's own arguments; its launchArgs lets a pane's
   *  earlier launch go first (one forget per launch), so a launch that fails is a second forget */
  const hooked = (kind: string, hook: (args: readonly string[] | undefined) => string[] = (args) => [...args ?? [], "--hook", "relay"]) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "ovis-continue-hub-")));
    roots.push(dir);
    const adapter: ApprovalAdapter = { kind, supports: () => true, launchArgs: (args) => hook(args), toCard: () => null, decision: () => null, toAnswer: () => "{}" };
    const hub = new ApprovalHub(join(dir, "h"), [adapter], { relay: ["relay"] });
    useApprovalHub(hub, async () => ({ version: "1.0.0" }));
    return { hub, forgot: spyOn(hub, "forget") };
  };
  const idle = (shell: string[]) => ({ shell_pid: 100, foreground_process_group_id: 100, foreground_processes: [{ pid: 100, argv: shell }] });
  const wrapper = (agent: string) => ({ shell_pid: 100, foreground_process_group_id: 200, foreground_processes: [{ pid: 200, name: "sh", argv: ["sh", "-m", "-c", "\"$@\"", "sh", agent] }] });
  const base = { continuesExecutable: "/home/jimmy/.local/bin/continues", sessionId: "abc-123", cwd: "/work/project", platform: "linux" } as const;

  it("runs CONTINUES_OVIS=1 continues resume in the pane's idle shell, the target's approval arguments after --", async () => {
    const { hub } = hooked("codex");
    const typed: string[] = [];
    let poll = 0;
    const paneProcesses = async () => {
      poll += 1;
      if (poll === 1) return idle(["/bin/zsh", "-l"]);
      if (poll === 2) return wrapper("codex");
      return { shell_pid: 100, foreground_process_group_id: 300, foreground_processes: [{ pid: 300, argv: ["codex"] }] };
    };
    try {
      const result = await continueAgentLaunch(PANE, {
        ...base, targetKind: "codex", continuesTarget: "codex", paneProcesses, sendText: async (_paneId, text) => { typed.push(text); },
      });
      expect(result).toEqual({ agent_started: true });
      expect(poll).toBeGreaterThanOrEqual(3);
      expect(typed).toEqual([`'/usr/bin/env' 'CONTINUES_OVIS=1' '/home/jimmy/.local/bin/continues' 'resume' 'abc-123' '--in' 'codex' '--no-tui' '--' '--hook' 'relay'\r`]);
      expect(launchedAgents.settle(PANE, "working")).toBe("idle");
    } finally { hub.stop(); }
  });

  it("waits past the sh -m wrapper until the pane's detected agent matches the target kind (claude-code is claude)", async () => {
    let poll = 0;
    const paneProcesses = async () => { poll += 1; return poll === 1 ? idle(["/bin/zsh"]) : wrapper("claude"); };
    const readPane = async () => (poll >= 4 ? { agent: "claude-code" } : undefined);
    const result = await continueAgentLaunch(PANE, {
      ...base, targetKind: "claude", continuesTarget: "claude", paneProcesses, readPane, sendText: async () => {},
    });
    expect(result).toEqual({ agent_started: true });
    expect(poll).toBeGreaterThanOrEqual(4);
  });

  it("says agent_still_starting, keeping the approvals hook, when continues still runs past startTimeoutMs", async () => {
    const { hub, forgot } = hooked("codex");
    let poll = 0;
    const paneProcesses = async () => { poll += 1; return poll === 1 ? idle(["/bin/bash"]) : wrapper("codex"); };
    try {
      const result = await continueAgentLaunch(PANE, {
        ...base, targetKind: "codex", continuesTarget: "codex", startTimeoutMs: 60, paneProcesses, readPane: async () => undefined, sendText: async () => {},
      });
      expect(result).toEqual({ agent_started: false, error: { code: "agent_still_starting", message: "codex is still starting in the new tab." } });
      expect(forgot).toHaveBeenCalledTimes(1);
    } finally { hub.stop(); }
  });

  it("fails, and lets the approvals hook go, when continues exits back to the shell without starting the target", async () => {
    const { hub, forgot } = hooked("codex");
    let poll = 0;
    const paneProcesses = async () => {
      poll += 1;
      return poll === 2 ? wrapper("codex") : idle(["/bin/bash"]);
    };
    try {
      const result = await continueAgentLaunch(PANE, {
        ...base, targetKind: "codex", continuesTarget: "codex", paneProcesses, readPane: async () => undefined, sendText: async () => {},
      });
      expect(result).toEqual({ agent_started: false, error: { code: "agent_start_failed", message: "continues exited before starting the target agent" } });
      expect(forgot.mock.calls).toEqual([[PANE], [PANE]]);
    } finally { hub.stop(); }
  });

  it("quotes cmd.exe's env assignment and arguments through cmdQuote, refusing a %, and types PowerShell's with $env:", async () => {
    let hook = "relay";
    const { hub, forgot } = hooked("codex", (args) => [...args ?? [], "--hook", hook]);
    const sent: string[] = [];
    const keys: string[][] = [];
    const shell = (argv0: string) => async () => ({ shell_pid: 100, foreground_processes: [{ pid: 100, argv: [argv0] }] });
    const windows = { continuesExecutable: "C:\\bin\\continues.cmd", sessionId: "abc-123", cwd: "C:\\work", platform: "win32", targetKind: "codex", continuesTarget: "codex",
      sendText: async (_pane: string, text: string) => { sent.push(text); }, sendKeys: async (_pane: string, entered: string[]) => { keys.push(entered); } } as const;
    try {
      expect(await continueAgentLaunch(PANE, { ...windows, paneProcesses: shell("C:\\Windows\\System32\\cmd.exe") })).toEqual({ agent_started: true });
      expect(sent.at(-1)).toBe(`set "CONTINUES_OVIS=1" && "C:\\bin\\continues.cmd" "resume" "abc-123" "--in" "codex" "--no-tui" "--" "--hook" "relay"`);
      expect(await continueAgentLaunch(PANE, { ...windows, paneProcesses: shell("C:\\Program Files\\PowerShell\\7\\pwsh.exe") })).toEqual({ agent_started: true });
      expect(sent.at(-1)).toBe(`$env:CONTINUES_OVIS='1'; & 'C:\\bin\\continues.cmd' 'resume' 'abc-123' '--in' 'codex' '--no-tui' '--' '--hook' 'relay'`);
      expect(keys).toEqual([["Enter"], ["Enter"]]);
      expect(forgot).toHaveBeenCalledTimes(2);

      hook = "C:\\Users\\%DEV%\\relay";
      const refused = await continueAgentLaunch(PANE, { ...windows, paneProcesses: shell("C:\\Windows\\System32\\cmd.exe") });
      expect(refused).toEqual({ agent_started: false, error: { code: "agent_start_failed", message: "this argument cannot be typed into cmd.exe" } });
      expect(sent).toHaveLength(2);
      expect(forgot).toHaveBeenCalledTimes(4);
    } finally { hub.stop(); }
  });
});
