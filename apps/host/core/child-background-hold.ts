import type { AgentStatus, HerdrPane } from "../../../packages/protocol/protocol.ts";
import { WAIT_GRACE_MS } from "../panes/background-wait.ts";

/** Keeps a resting parent in background_wait while a herdr-core child is active. */
export class ChildBackgroundHold {
  private readonly parentOf = new Map<string, string>();
  private readonly busy = new Set<string>();
  private readonly graceUntil = new Map<string, number>();

  constructor(private readonly graceMs = WAIT_GRACE_MS) {}

  /** A baseline or a resync: every pane's link and whether it is busy, as the snapshot reads them. The parents whose hold changed. */
  sync(panes: readonly Pick<HerdrPane, "pane_id" | "parent_pane_id" | "agent_status" | "background_wait">[], now: number): Set<string> {
    const before = this.heldParents(now);
    this.link(panes, now);
    for (const pane of panes) {
      if (pane.agent_status === "working" || pane.agent_status === "blocked" || pane.background_wait === true) this.busy.add(pane.pane_id);
      else this.busy.delete(pane.pane_id);
    }
    return symmetricDifference(before, this.heldParents(now));
  }

  /**
   * Any snapshot read: the links alone (which child is whose, which pane is gone), never the statuses events told since.
   * A busy child unlinked or gone gives its old parent the grace. The parents whose hold changed.
   */
  relink(panes: readonly Pick<HerdrPane, "pane_id" | "parent_pane_id">[], now: number): Set<string> {
    const before = this.heldParents(now);
    this.link(panes, now);
    return symmetricDifference(before, this.heldParents(now));
  }

  private link(panes: readonly Pick<HerdrPane, "pane_id" | "parent_pane_id">[], now: number): void {
    const live = new Set(panes.map((pane) => pane.pane_id));
    const next = new Map<string, string>();
    for (const pane of panes) if (pane.parent_pane_id && pane.parent_pane_id !== pane.pane_id) next.set(pane.pane_id, pane.parent_pane_id);
    for (const [child, parent] of this.parentOf) {
      if (this.busy.has(child) && next.get(child) !== parent && live.has(parent)) this.graceUntil.set(parent, now + this.graceMs);
    }
    this.parentOf.clear();
    for (const [child, parent] of next) this.parentOf.set(child, parent);
    for (const paneId of [...this.busy]) if (!live.has(paneId)) this.busy.delete(paneId);
    for (const paneId of [...this.graceUntil.keys()]) if (!live.has(paneId)) this.graceUntil.delete(paneId);
  }

  /** `waiting`: the pane at rest waits itself (its own background work, or a child of its own), which holds its parent too */
  status(paneId: string, status: AgentStatus, now: number, waiting = false): Set<string> {
    const before = new Set(this.heldParents(now));
    const wasBusy = this.busy.has(paneId);
    const isBusy = status === "working" || status === "blocked" || waiting;
    if (isBusy) this.busy.add(paneId); else this.busy.delete(paneId);
    if (wasBusy && !isBusy) {
      const parent = this.parentOf.get(paneId);
      if (parent !== undefined) this.graceUntil.set(parent, now + this.graceMs);
    }
    return symmetricDifference(before, new Set(this.heldParents(now)));
  }

  gone(paneId: string, now: number): Set<string> {
    const before = new Set(this.heldParents(now));
    const parent = this.parentOf.get(paneId);
    this.busy.delete(paneId);
    this.parentOf.delete(paneId);
    if (parent !== undefined) this.graceUntil.set(parent, now + this.graceMs);
    return symmetricDifference(before, new Set(this.heldParents(now)));
  }

  moved(from: string, to: string): void {
    if (this.busy.delete(from)) this.busy.add(to);
    const parent = this.parentOf.get(from);
    if (parent !== undefined) this.parentOf.set(to, parent);
    this.parentOf.delete(from);
    for (const [child, owner] of this.parentOf) if (owner === from) this.parentOf.set(child, to);
    if (this.graceUntil.has(from)) this.graceUntil.set(to, this.graceUntil.get(from)!);
    this.graceUntil.delete(from);
  }

  holds(paneId: string, now: number): boolean {
    return this.heldParents(now).has(paneId);
  }

  /**
   * The graces that ran out by `now`, ended: the parents whose hold that changed, to be told (status.ts waitsRanOut).
   * Only this forgets a grace: a read in between (a snapshot) sees it ended without taking the news from here.
   */
  expire(now: number): Set<string> {
    const due = [...this.graceUntil].filter(([, until]) => until <= now);
    if (due.length === 0) return new Set();
    const before = this.heldParents(Math.min(...due.map(([, until]) => until)) - 1);
    for (const [paneId] of due) this.graceUntil.delete(paneId);
    return symmetricDifference(before, this.heldParents(now));
  }

  /** the parents of a busy child, and those in their grace, with every ancestor of each */
  private heldParents(now: number): Set<string> {
    const held = new Set<string>();
    const holdFrom = (start: string): void => {
      for (let current: string | undefined = start; current !== undefined && !held.has(current); current = this.parentOf.get(current)) held.add(current);
    };
    for (const [child, parent] of this.parentOf) if (this.busy.has(child)) holdFrom(parent);
    for (const [paneId, until] of this.graceUntil) if (until > now) holdFrom(paneId);
    return held;
  }
}

function symmetricDifference(a: Set<string>, b: Set<string>): Set<string> {
  return new Set([...a, ...b].filter((value) => a.has(value) !== b.has(value)));
}
