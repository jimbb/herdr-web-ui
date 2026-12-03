import { describe, expect, it } from "bun:test";
import { ChildBackgroundHold } from "./child-background-hold.ts";

describe("child background hold", () => {
  it("holds ancestors while a child works and releases after grace", () => {
    const hold = new ChildBackgroundHold(1000);
    hold.sync([
      { pane_id: "parent", parent_pane_id: undefined, agent_status: "idle" },
      { pane_id: "child", parent_pane_id: "parent", agent_status: "working" },
    ], 0);
    expect(hold.holds("parent", 0)).toBe(true);
    hold.status("child", "idle", 10);
    expect(hold.holds("parent", 500)).toBe(true);
    expect(hold.holds("parent", 1011)).toBe(false);
  });

  it("propagates a child hold through multiple ancestors", () => {
    const hold = new ChildBackgroundHold(1000);
    hold.sync([
      { pane_id: "root", parent_pane_id: undefined, agent_status: "idle" },
      { pane_id: "middle", parent_pane_id: "root", agent_status: "idle" },
      { pane_id: "leaf", parent_pane_id: "middle", agent_status: "blocked" },
    ], 0);
    expect(hold.holds("root", 0)).toBe(true);
    expect(hold.holds("middle", 0)).toBe(true);
  });
});
