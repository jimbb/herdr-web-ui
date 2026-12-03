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

describe("the end of a child's hold", () => {
  it("tells the parents whose hold the grace's end changed, once, whoever read the hold meanwhile", () => {
    const hold = new ChildBackgroundHold(1000);
    hold.sync([
      { pane_id: "root", parent_pane_id: undefined, agent_status: "idle" },
      { pane_id: "parent", parent_pane_id: "root", agent_status: "idle" },
      { pane_id: "child", parent_pane_id: "parent", agent_status: "working" },
    ], 0);
    expect(hold.status("child", "idle", 10)).toEqual(new Set());
    expect(hold.expire(500)).toEqual(new Set());
    // a snapshot read after the grace ran out sees it ended, and leaves the news to expire()
    expect(hold.holds("parent", 1100)).toBe(false);
    expect(hold.expire(1100)).toEqual(new Set(["parent", "root"]));
    expect(hold.expire(1200)).toEqual(new Set());
  });

  it("keeps a parent held while its resting child waits on work of its own", () => {
    const hold = new ChildBackgroundHold(1000);
    hold.sync([
      { pane_id: "parent", parent_pane_id: undefined, agent_status: "idle" },
      { pane_id: "child", parent_pane_id: "parent", agent_status: "working" },
    ], 0);
    hold.status("child", "idle", 10, true);
    expect(hold.expire(2000)).toEqual(new Set());
    expect(hold.holds("parent", 2000)).toBe(true);
    expect(hold.status("child", "idle", 2000, false)).toEqual(new Set());
    expect(hold.expire(3001)).toEqual(new Set(["parent"]));
  });
});
