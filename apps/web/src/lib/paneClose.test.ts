import { describe, expect, it } from "bun:test";
import type { AgentStatus, HerdrPane } from "../../../../packages/protocol/protocol.ts";
import { paneCloseNeedsConfirm } from "./paneClose.ts";

const pane = (id: string, workspace = "w1", status: AgentStatus = "idle"): HerdrPane => ({ pane_id: id, workspace_id: workspace, tab_id: `${workspace}:t1`, terminal_id: `${id}:term`, revision: 1, focused: false, agent_status: status }) as HerdrPane;

describe("pane close confirmation", () => {
  it("confirms missing rosters, last panes, and active agents", () => {
    const idle = pane("p1");
    expect(paneCloseNeedsConfirm(idle, undefined)).toBe(true);
    expect(paneCloseNeedsConfirm(idle, [idle, pane("p2")])).toBe(false);
    expect(paneCloseNeedsConfirm(idle, [idle, pane("p2", "w1", "done")])).toBe(false);
    expect(paneCloseNeedsConfirm(pane("work", "w1", "working"), [idle, pane("p2")])).toBe(true);
    expect(paneCloseNeedsConfirm(pane("blocked", "w1", "blocked"), [idle, pane("p2")])).toBe(true);
  });
});
