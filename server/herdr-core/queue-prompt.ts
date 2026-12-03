/**
 * An agent-queue task's first prompt (server/agent-queue.ts), typed into its new tab once its agent takes input.
 *
 * No page sent it, so it is not a chat message: it never joins the chat's pending queue (server/core/pending.ts, whose
 * every message waits on a connection's lease). It is typed the way the agent tools type a task into a terminal child
 * (server/agent-tools/drivers/terminal.ts): with hc's own `terminal.send`, which hc refuses while the program reports
 * itself blocked, and, where herdr reads the agent at rest, only while it still does (`if`). Before each try the screen
 * is read as a queued chat message's is (queue-helpers.ts isQueuePaneDialogBlocked: a menu, Claude's folder trust, a
 * picker, a masked prompt, Codex's own screens): one that waits for the person puts the prompt off and tells the queue
 * the task needs you. It is tried again every RETRY_MS, when a card on the pane is answered and at the pane's next rest.
 * Only proof ends it: its terminal gone, or the agent exited back to its shell (isQueuePaneAgentExited). A send hc
 * could not confirm is never tried again: the prompt may be in the agent's box.
 */
import { claudeInputEmpty } from "../claude-input.ts";
import { claudeBoxReads } from "../core/composer.ts";
import { type HcConnection, HcError } from "./connection.ts";
import { isQueuePaneAgentExited, isQueuePaneDialogBlocked } from "./queue-helpers.ts";
import { coreConnection } from "./runtime.ts";
import type { HcTerminal } from "./snapshot.ts";

/** What a queue task's first prompt tells its queue as it goes (server/agent-queue.ts) */
export interface QueueFirstMessageHooks {
  /** the agent waits for an answer on its screen (a menu, a folder trust, a dialog, a draft): the task needs the person */
  onBlocked?: (paneId: string, reason: string) => void;
  onUnblocked?: (paneId: string) => void;
  /** right before it is typed: from then on the agent's turn is the task's own */
  onBeforeCommit?: (paneId: string) => void;
  onSent?: (paneId: string) => void;
  onFailed?: (paneId: string, reason: string, code: string) => void;
}

export const QUEUE_PROMPT_RETRY_MS = 750;
const SEND_TIMEOUT_MS = 30_000;
export const QUEUE_PROMPT_EXITED = "first_message_launch_ended";

export interface QueuePromptDeps {
  hc?: () => Pick<HcConnection, "call">;
  /** hc's record of the terminal; null once hc has none */
  get?: (paneId: string) => Promise<HcTerminal | null>;
  exited?: (terminal: HcTerminal, kind: string) => Promise<boolean>;
  blocked?: (terminal: HcTerminal, kind: string) => Promise<boolean>;
  /** the agent's own input box drawn empty on its live screen (Claude Code's): what one herdr has no word for yet shows at its prompt */
  emptyBox?: (paneId: string, kind: string) => Promise<boolean | null>;
  retryMs?: number;
}

interface Waiting {
  paneId: string;
  text: string;
  kind: string;
  hooks: QueueFirstMessageHooks;
  launchedPid: number | null;
  timer: ReturnType<typeof setTimeout> | null;
  busy: boolean;
  again: boolean;
  blocked: boolean;
  done: boolean;
}

/** Claude Code's box, read as a send to it is (composer.ts): true empty, false not, null for an agent whose box this does not read */
async function claudeBoxEmpty(paneId: string, kind: string): Promise<boolean | null> {
  if (kind !== "claude") return null;
  try { return claudeInputEmpty(...await claudeBoxReads(paneId)); } catch { return false; }
}

export class QueuePrompts {
  private readonly waiting = new Map<string, Waiting>();
  private stopped = false;
  private readonly hc: () => Pick<HcConnection, "call">;
  private readonly get: (paneId: string) => Promise<HcTerminal | null>;
  private readonly exited: (terminal: HcTerminal, kind: string) => Promise<boolean>;
  private readonly blocked: (terminal: HcTerminal, kind: string) => Promise<boolean>;
  private readonly emptyBox: (paneId: string, kind: string) => Promise<boolean | null>;
  private readonly retryMs: number;

  constructor(deps: QueuePromptDeps = {}) {
    this.hc = deps.hc ?? coreConnection;
    this.get = deps.get ?? (async (paneId) => {
      try { return await this.hc().call("terminal.get", { terminal: paneId }) as unknown as HcTerminal; }
      catch (error) { if (error instanceof HcError && error.kind === "not_found") return null; throw error; }
    });
    this.exited = deps.exited ?? ((terminal, kind) => isQueuePaneAgentExited(terminal, kind));
    this.blocked = deps.blocked ?? ((terminal, kind) => isQueuePaneDialogBlocked(terminal, kind));
    this.emptyBox = deps.emptyBox ?? claudeBoxEmpty;
    this.retryMs = deps.retryMs ?? QUEUE_PROMPT_RETRY_MS;
  }

  /** Waits to type `text` into `paneId`'s agent of `kind`; resolves at once, each step told through `hooks`. */
  deliver(paneId: string, text: string, kind: string, hooks: QueueFirstMessageHooks, launchedPid: number | null = null): Promise<void> {
    this.cancel(paneId);
    const entry: Waiting = { paneId, text, kind, hooks, launchedPid, timer: null, busy: false, again: false, blocked: false, done: false };
    this.waiting.set(paneId, entry);
    void this.attempt(entry);
    return Promise.resolve();
  }

  /** The queue gave the prompt up: it is never typed. One being typed right now still finishes. */
  cancel(paneId: string): void {
    const entry = this.waiting.get(paneId);
    if (!entry) return;
    this.end(entry);
  }

  /** A card on the pane was answered, which cleared its task's needs-you: a screen that still waits tells it again. */
  answered(paneId: string): void {
    const entry = this.waiting.get(paneId);
    if (entry) entry.blocked = false;
    this.poke(paneId);
  }

  /** The agent came to rest: try now, not at the next retry. */
  poke(paneId: string): void {
    const entry = this.waiting.get(paneId);
    if (!entry || entry.done) return;
    if (entry.busy) { entry.again = true; return; }
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    void this.attempt(entry);
  }

  /** herdr moved the pane under a new ID: the prompt waits there */
  moved(from: string, to: string): void {
    const entry = this.waiting.get(from);
    if (!entry || from === to) return;
    this.waiting.delete(from);
    entry.paneId = to;
    this.waiting.set(to, entry);
  }

  waits(paneId: string): boolean { return this.waiting.has(paneId); }

  stop(): void {
    this.stopped = true;
    for (const entry of [...this.waiting.values()]) this.end(entry);
  }

  private end(entry: Waiting): void {
    entry.done = true;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    if (this.waiting.get(entry.paneId) === entry) this.waiting.delete(entry.paneId);
  }

  private later(entry: Waiting): void {
    if (entry.done || this.stopped) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => { entry.timer = null; void this.attempt(entry); }, this.retryMs);
    entry.timer.unref?.();
  }

  private fail(entry: Waiting, reason: string, code: string): void {
    this.end(entry);
    entry.hooks.onUnblocked?.(entry.paneId);
    entry.hooks.onFailed?.(entry.paneId, reason, code);
  }

  private waitsOnPerson(entry: Waiting, reason: string): void {
    if (!entry.blocked) { entry.blocked = true; entry.hooks.onBlocked?.(entry.paneId, reason); }
    this.later(entry);
  }

  private notBlocked(entry: Waiting): void {
    if (entry.blocked) { entry.blocked = false; entry.hooks.onUnblocked?.(entry.paneId); }
  }

  private async attempt(entry: Waiting): Promise<void> {
    if (entry.busy || entry.done || this.stopped) return;
    entry.busy = true;
    try { await this.step(entry); }
    catch { this.later(entry); }
    finally {
      entry.busy = false;
      if (entry.again && !entry.done) { entry.again = false; if (entry.timer) clearTimeout(entry.timer); entry.timer = null; void this.attempt(entry); }
    }
  }

  private async step(entry: Waiting): Promise<void> {
    const { kind } = entry;
    const terminal = await this.get(entry.paneId);
    if (entry.done) return;
    if (terminal === null) return this.fail(entry, "Terminal closed", "pane_not_found");
    if (terminal.state !== "live") return this.fail(entry, "Terminal ended", "pane_not_found");
    if (await this.exited(terminal, kind)) return entry.done ? undefined : this.fail(entry, "Agent exited", QUEUE_PROMPT_EXITED);
    if (entry.done) return;
    // anything on its screen that waits for the person: Claude's folder trust among them, whatever status herdr reads
    if (await this.blocked(terminal, kind)) return entry.done ? undefined : this.waitsOnPerson(entry, "The agent is waiting for an answer in the terminal");
    if (entry.done) return;
    const word = terminal.status?.state;
    if (word === "working") { this.notBlocked(entry); return this.later(entry); }
    // the launch's own program still in front, when the launch said which: a child it runs (git) is waited out
    if (entry.launchedPid !== null && terminal.foreground?.pid !== undefined && terminal.foreground.pid !== entry.launchedPid) return this.later(entry);
    const atRest = word === "idle" || word === "done";
    // before the agent's first report herdr has no word for it: only its own empty box says it is at its prompt
    const box = await this.emptyBox(entry.paneId, kind);
    if (entry.done) return;
    if (!atRest && box !== true) { this.notBlocked(entry); return this.later(entry); }
    // a box that holds text not the queue's (a person typed there) is theirs: the prompt would join it
    if (box === false) return this.waitsOnPerson(entry, "Something is typed in the agent's input box");
    this.notBlocked(entry);
    entry.hooks.onBeforeCommit?.(entry.paneId);
    try {
      await this.hc().call("terminal.send", { terminal: entry.paneId, text: entry.text, ...(atRest ? { if: word } : {}) }, SEND_TIMEOUT_MS);
    } catch (error) {
      if (entry.done) return;
      // nothing typed: hc refuses a blocked program, and one no longer at rest (`if`)
      if (error instanceof Error && /is blocked/.test(error.message)) return this.waitsOnPerson(entry, "The agent is waiting for an answer in the terminal");
      if (error instanceof HcError && (error.kind === "status_mismatch" || error.kind === "not_found")) {
        if (error.kind === "not_found") return this.fail(entry, "Terminal closed", "pane_not_found");
        return this.later(entry);
      }
      return this.fail(entry, "The prompt's delivery could not be confirmed. Check the agent's terminal before sending it again.", "submit_changed");
    }
    this.end(entry);
    entry.hooks.onSent?.(entry.paneId);
  }
}
