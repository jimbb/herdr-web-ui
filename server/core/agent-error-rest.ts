export class AgentErrorRest {
  private readonly armed = new Set<string>();
  private readonly reported = new Set<string>();

  working(paneId: string): void {
    this.armed.add(paneId);
  }

  error(paneId: string, message: string | undefined): boolean {
    if (message === undefined || !this.armed.has(paneId) || this.reported.has(paneId)) return false;
    this.reported.add(paneId);
    return true;
  }

  clear(paneId: string): void {
    this.armed.delete(paneId);
    this.reported.delete(paneId);
  }

  moved(from: string, to: string): void {
    if (this.armed.delete(from)) this.armed.add(to);
    if (this.reported.delete(from)) this.reported.add(to);
  }
}
