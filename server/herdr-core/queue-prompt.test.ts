import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AgentQueueService } from "../agent-queue.ts";
import { HcError } from "./connection.ts";
import { isQueuePaneAgentExited, isQueuePaneDialogBlocked } from "./queue-helpers.ts";
import { QUEUE_PROMPT_EXITED, QueuePrompts, type QueueFirstMessageHooks } from "./queue-prompt.ts";
import type { HcTerminal } from "./snapshot.ts";

// An agent-queue task's first prompt: typed with hc's terminal.send once the agent takes input, never into a screen
// that waits for the person (Claude Code's folder trust among them), and given up only on proof the agent exited.

const SHELL = 4_194_201, AGENT = 4_194_202;
/** Claude Code 2.1's folder trust on a folder it has not seen (server/dialogs/claude.ts parseClaudeConfirm) */
const TRUST_SCREEN = [
  " Accessing workspace:",
  "",
  " /home/user/project",
  "",
  " Quick safety check: Is this a project you created or one you trust?",
  "",
  " ❯ No, exit",
  "   Yes, I trust this folder",
  "",
  " Enter to confirm · Esc to cancel",
].join("\n");
const EMPTY_BOX = ["────────────────────────────", "❯ ", "────────────────────────────"].join("\n");
const PROMPT = "Reply with just: QUEUE OK";

/** one pane under a fake hc: what it runs, its status, its screen, and every terminal.send made to it */
function pane() {
  const state = {
    screen: TRUST_SCREEN,
    status: "unknown" as "unknown" | "idle" | "working" | "blocked",
    exited: false,
    gone: false,
    sends: [] as Array<{ text: string; if?: string }>,
    refuse: null as Error | null,
    /** each look hc is asked for: one per try */
    tries: 0,
  };
  const terminal = (): HcTerminal => ({
    address: "Q", cols: 120, rows: 40, cwd: "/home/user/project", state: "live", turn: 0, labels: {}, pid: SHELL,
    status: state.status === "unknown" ? null : { state: state.status, app: "claude-code" },
    foreground: state.exited ? { pid: SHELL, name: "bash" } : { pid: AGENT, name: "claude" },
  } as unknown as HcTerminal);
  const prompts = new QueuePrompts({
    retryMs: 10,
    get: async () => { state.tries += 1; return state.gone ? null : terminal(); },
    exited: (t, kind) => isQueuePaneAgentExited(t, kind, {
      platform: "linux",
      stoppedAgentJob: async () => false,
      paneProcessInfo: (async () => ({ shell_pid: SHELL, foreground_processes: state.exited ? [{ pid: SHELL, name: "bash", argv: ["bash"] }] : [{ pid: AGENT, name: "claude", argv: ["claude"] }] })) as never,
    }),
    blocked: (t, kind) => isQueuePaneDialogBlocked(t, kind, { platform: "linux", paneRead: (async () => ({ text: state.screen })) as never }),
    emptyBox: async (_pane, kind) => kind === "claude" ? state.screen === EMPTY_BOX : null,
    hc: () => ({
      call: (async (method: string, params: { text: string; if?: string }) => {
        if (method !== "terminal.send") throw new Error(`unexpected ${method}`);
        if (state.refuse) throw state.refuse;
        state.sends.push({ text: params.text, ...(params.if ? { if: params.if } : {}) });
        return { turn: 1 };
      }) as never,
    }),
  });
  return { state, prompts };
}

const until = async (check: () => boolean, what: string): Promise<void> => {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await Bun.sleep(5);
  }
};
/** waits for `count` more tries of the prompt: what it does meanwhile is what a test reads after */
const tries = async (state: { tries: number }, count = 3): Promise<void> => {
  const from = state.tries;
  await until(() => state.tries >= from + count, `${count} more tries`);
};
const recorder = () => {
  const told: string[] = [];
  const hooks: QueueFirstMessageHooks = {
    onBlocked: () => told.push("blocked"),
    onUnblocked: () => told.push("unblocked"),
    onBeforeCommit: () => told.push("commit"),
    onSent: () => told.push("sent"),
    onFailed: (_pane, reason, code) => told.push(`failed ${code} ${reason}`),
  };
  return { told, hooks };
};

describe("a queue task's first prompt", () => {
  it("waits behind Claude's folder trust as needing you, types nothing into it, and is typed once it is answered", async () => {
    const { state, prompts } = pane();
    const { told, hooks } = recorder();
    try {
      await prompts.deliver("Q", PROMPT, "claude", hooks);
      await until(() => told.includes("blocked"), "the trust to hold the prompt");
      // tried again and again while the trust stays up: nothing typed, never failed, told once
      await tries(state);
      expect(state.sends).toEqual([]);
      expect(told).toEqual(["blocked"]);

      // the person picks "Yes, I trust this folder": Claude draws its empty box, herdr has no status for it yet
      state.screen = EMPTY_BOX;
      prompts.poke("Q");
      await until(() => told.includes("sent"), "the prompt to go");
      expect(state.sends).toEqual([{ text: PROMPT }]);
      expect(told.slice(-3)).toEqual(["unblocked", "commit", "sent"]);
      expect(prompts.waits("Q")).toBe(false);

      // later rests never type it again: nothing waits any more
      state.status = "idle";
      prompts.poke("Q");
      expect(prompts.waits("Q")).toBe(false);
      expect(state.sends).toHaveLength(1);
    } finally { prompts.stop(); }
  });

  it("goes only while herdr still reads the agent at rest, and hc's own refusal of a blocked agent puts it off", async () => {
    const { state, prompts } = pane();
    const { told, hooks } = recorder();
    state.screen = EMPTY_BOX;
    state.status = "idle";
    state.refuse = new Error("terminal Q is blocked");
    try {
      await prompts.deliver("Q", PROMPT, "claude", hooks);
      await until(() => told.includes("blocked"), "hc's refusal to hold the prompt");
      expect(state.sends).toEqual([]);
      state.refuse = null;
      prompts.poke("Q");
      await until(() => told.includes("sent"), "the prompt to go");
      expect(state.sends).toEqual([{ text: PROMPT, if: "idle" }]);
    } finally { prompts.stop(); }
  });

  it("waits while the agent works and while its box holds a person's text", async () => {
    const { state, prompts } = pane();
    const { told, hooks } = recorder();
    state.screen = EMPTY_BOX;
    state.status = "working";
    try {
      await prompts.deliver("Q", PROMPT, "claude", hooks);
      await tries(state);
      expect(state.sends).toEqual([]);
      state.status = "idle";
      state.screen = ["────────────────────────────", "❯ half a thought", "────────────────────────────"].join("\n");
      await until(() => told.includes("blocked"), "the draft to hold the prompt");
      expect(state.sends).toEqual([]);
      state.screen = EMPTY_BOX;
      prompts.poke("Q");
      await until(() => told.includes("sent"), "the prompt to go");
      expect(state.sends).toEqual([{ text: PROMPT, if: "idle" }]);
    } finally { prompts.stop(); }
  });

  it("fails as Agent exited only once Claude really exits at its trust, and never types into the shell", async () => {
    const { state, prompts } = pane();
    const { told, hooks } = recorder();
    try {
      await prompts.deliver("Q", PROMPT, "claude", hooks);
      await until(() => told.includes("blocked"), "the trust to hold the prompt");
      await tries(state);
      expect(told.filter((entry) => entry.startsWith("failed"))).toEqual([]);
      // the person picks "No, exit": Claude ends and the login shell is back
      state.exited = true;
      state.screen = "$ ";
      prompts.poke("Q");
      await until(() => told.some((entry) => entry.startsWith("failed")), "the prompt to fail");
      expect(told.at(-1)).toBe(`failed ${QUEUE_PROMPT_EXITED} Agent exited`);
      expect(state.sends).toEqual([]);
    } finally { prompts.stop(); }
  });

  it("fails when its terminal goes, never types one its queue gave up, and never tries again a send hc could not confirm", async () => {
    const gone = pane(), cancelled = pane(), unconfirmed = pane();
    const first = recorder(), second = recorder(), third = recorder();
    try {
      await gone.prompts.deliver("Q", PROMPT, "claude", first.hooks);
      gone.state.gone = true;
      gone.prompts.poke("Q");
      await until(() => first.told.some((entry) => entry.startsWith("failed")), "the gone terminal to fail it");
      expect(first.told.at(-1)).toBe("failed pane_not_found Terminal closed");

      await cancelled.prompts.deliver("Q", PROMPT, "claude", second.hooks);
      await until(() => second.told.includes("blocked"), "the trust to hold the prompt");
      cancelled.prompts.cancel("Q");
      cancelled.state.screen = EMPTY_BOX;
      cancelled.prompts.poke("Q");
      expect(cancelled.prompts.waits("Q")).toBe(false);
      expect(cancelled.state.sends).toEqual([]);

      unconfirmed.state.screen = EMPTY_BOX;
      unconfirmed.state.status = "idle";
      unconfirmed.state.refuse = new HcError("timeout", "hc did not answer");
      await unconfirmed.prompts.deliver("Q", PROMPT, "claude", third.hooks);
      await until(() => third.told.some((entry) => entry.startsWith("failed")), "the unconfirmed send to fail it");
      expect(third.told.at(-1)).toStartWith("failed submit_changed");
      unconfirmed.state.refuse = null;
      unconfirmed.prompts.poke("Q");
      expect(unconfirmed.prompts.waits("Q")).toBe(false);
      expect(unconfirmed.state.sends).toEqual([]);
    } finally { gone.prompts.stop(); cancelled.prompts.stop(); unconfirmed.prompts.stop(); }
  });
});

describe("a queued Claude task", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  function queued() {
    const root = mkdtempSync(join(tmpdir(), "queue-prompt-"));
    dirs.push(root);
    const folder = join(root, "project");
    mkdirSync(folder);
    const { state, prompts } = pane();
    const service = new AgentQueueService({
      stateDir: join(root, "state"),
      getPreferences: () => ({ revision: 0, settings: {} }),
      openTab: async () => "Q",
      launchAgent: async () => ({ agent_started: true }),
      enqueuePrompt: (paneId, text, kind, hooks, launchedPid) => prompts.deliver(paneId, text, kind, hooks, launchedPid ?? null),
      cancelPrompt: (paneId) => prompts.cancel(paneId),
      retryPrompt: (paneId, answered) => answered ? prompts.answered(paneId) : prompts.poke(paneId),
      movePrompt: (from, to) => prompts.moved(from, to),
      forgetLaunchedAgent: () => {},
      getTerminals: async () => [],
      readMemAvailableMb: () => 64_000,
    });
    const task = service.createTask({ folder, prompt: PROMPT, agent: "claude" }).task;
    const current = () => service.store.getDocument().tasks.find((entry) => entry.id === task.id)!;
    return { state, prompts, service, task, current };
  }

  it("needs you while the folder trust is up, gets its prompt once it is answered, and is done after its turn", async () => {
    const { state, prompts, service, task, current } = queued();
    try {
      await service.startNow(task.id);
      await until(() => current().needsInput === true, "the task to need you");
      expect(current().status).toBe("running");
      expect(state.sends).toEqual([]);

      state.screen = EMPTY_BOX;
      service.onPanePromptAnswered("Q");
      await until(() => state.sends.length === 1, "the prompt to be typed");
      expect(state.sends).toEqual([{ text: PROMPT }]);
      expect(current().status).toBe("running");
      expect(current().needsInput).not.toBe(true);

      service.onPaneStatus("Q", "working");
      service.onPaneStatus("Q", "idle");
      expect(current().status).toBe("done");
    } finally { service.stop(); prompts.stop(); }
  });

  it("stays needing you, not failed, for as long as the trust stays up, and fails only on Claude's real exit", async () => {
    const { state, prompts, service, task, current } = queued();
    try {
      await service.startNow(task.id);
      await until(() => current().needsInput === true, "the task to need you");
      // an answer elsewhere on the pane that leaves the trust up: it needs you again at the next try
      service.onPanePromptAnswered("Q");
      await until(() => current().needsInput === true, "the task to need you again");
      await tries(state);
      expect(current().status).toBe("running");

      state.exited = true;
      state.screen = "$ ";
      service.onPanePromptAnswered("Q");
      await until(() => current().status === "failed", "the task to fail");
      expect(current().error).toBe("Agent exited");
      expect(state.sends).toEqual([]);
    } finally { service.stop(); prompts.stop(); }
  });
});
