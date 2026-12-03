import type { AgentStatus, HerdrPane } from "../../shared/protocol.ts";
import { WAIT_GRACE_MS } from "../background-wait.ts";

/** Keeps a resting parent in background_wait while a herdr-core child is active. */
export class ChildBackgroundHold {
  private readonly parentOf = new Map<string, string>();
  private readonly busy = new Set<string>();
  private readonly graceUntil = new Map<string, number>();

  constructor(private readonly graceMs = WAIT_GRACE_MS) {}

  sync(panes: readonly Pick<HerdrPane, "pane_id" | "parent_pane_id" | "agent_status" | "background_wait">[], now: number): Set<string> {
    const before = new Set(this.heldParents(now));
    const live = new Set(panes.map((pane) => pane.pane_id));
    this.parentOf.clear();
    for (const pane of panes) {
      if (pane.parent_pane_id && pane.parent_pane_id !== pane.pane_id) this.parentOf.set(pane.pane_id, pane.parent_pane_id);
      if (pane.agent_status === "working" || pane.agent_status === "blocked" || pane.background_wait === true) this.busy.add(pane.pane_id);
      else this.busy.delete(pane.pane_id);
    }
    for (const paneId of [...this.busy]) if (!live.has(paneId)) this.busy.delete(paneId);
    for (const paneId of [...this.graceUntil.keys()]) if (!live.has(paneId)) this.graceUntil.delete(paneId);
    return symmetricDifference(before, new Set(this.heldParents(now)));
  }

  status(paneId: string, status: AgentStatus, now: number): Set<string> {
    const before = new Set(this.heldParents(now));
    const wasBusy = this.busy.has(paneId);
    const isBusy = status === "working" || status === "blocked";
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

  private heldParents(now: number): Set<string> {
    for (const paneId of [...this.graceUntil.keys()]) if (this.graceUntil.get(paneId)! <= now) this.graceUntil.delete(paneId);
    const held = new Set<string>();
    for (const [child, parent] of this.parentOf) {
      if (!this.busy.has(child) && (this.graceUntil.get(parent) ?? 0) <= now) continue;
      for (let current: string | undefined = parent; current !== undefined; current = this.parentOf.get(current)) held.add(current);
    }
    return held;
  }
}

function symmetricDifference(a: Set<string>, b: Set<string>): Set<string> {
  return new Set([...a, ...b].filter((value) => a.has(value) !== b.has(value)));
}
