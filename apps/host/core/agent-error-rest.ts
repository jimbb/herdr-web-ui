/**
 * A pane whose program reports its turn stopped on an error of its own (herdr-core's `error` state, as agy does when
 * its agent executor stops): herdr's words have no error state, so the status hub takes that rest as a failed one
 * (server/core/status.ts). The rest stays failed, whatever the pane reports next, until the next turn starts; a
 * repeated error frame is no new failure; and an error found before this server saw the pane work (a first sighting)
 * rests failed without being news to alert.
 */
export class AgentErrorRest {
  /** panes this server saw work: an error after it is news */
  private readonly armed = new Set<string>();
  /** panes whose turn stopped on their own error, until the next one starts */
  private readonly failed = new Set<string>();

  /** a status of the pane, with the program's own error when it reports one: whether it rests failed, and whether to alert */
  status(paneId: string, raw: string, error: string | undefined): { failed: boolean; alert: boolean } {
    if (raw === "working") { this.failed.delete(paneId); this.armed.add(paneId); }
    const now = error !== undefined && !this.failed.has(paneId);
    if (now) this.failed.add(paneId);
    return { failed: this.failed.has(paneId), alert: now && this.armed.has(paneId) };
  }

  /** a snapshot's reading: a pane already at work counts as seen working */
  seen(paneId: string, status: string): void {
    if (status === "working") this.armed.add(paneId);
  }

  isFailed(paneId: string): boolean {
    return this.failed.has(paneId);
  }

  /** whether any pane rests on its own error: a snapshot with none is left as herdr read it */
  get anyFailed(): boolean {
    return this.failed.size > 0;
  }

  clear(paneId: string): void {
    this.armed.delete(paneId);
    this.failed.delete(paneId);
  }

  moved(from: string, to: string): void {
    if (this.armed.delete(from)) this.armed.add(to);
    if (this.failed.delete(from)) this.failed.add(to);
  }
}
