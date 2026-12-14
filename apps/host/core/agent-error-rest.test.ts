import { describe, expect, it } from "bun:test";
import { AgentErrorRest } from "./agent-error-rest.ts";

describe("agent-reported errors", () => {
  it("rests failed until the next turn, alerting once per failed turn and only after the pane was seen working", () => {
    const errors = new AgentErrorRest();
    // a first sighting: failed, not news
    expect(errors.status("p1", "unknown", "executor stopped")).toEqual({ failed: true, alert: false });
    expect(errors.status("p1", "idle", undefined)).toEqual({ failed: true, alert: false });
    expect(errors.status("p1", "working", undefined)).toEqual({ failed: false, alert: false });
    expect(errors.status("p1", "unknown", "executor stopped")).toEqual({ failed: true, alert: true });
    // the same error told again, and whatever the pane reports next: still that failed rest, alerted once
    expect(errors.status("p1", "unknown", "executor stopped")).toEqual({ failed: true, alert: false });
    expect(errors.status("p1", "idle", undefined)).toEqual({ failed: true, alert: false });
    // a later turn's error is a failure of its own
    expect(errors.status("p1", "working", undefined)).toEqual({ failed: false, alert: false });
    expect(errors.status("p1", "idle", undefined)).toEqual({ failed: false, alert: false });
    expect(errors.status("p1", "working", undefined)).toEqual({ failed: false, alert: false });
    expect(errors.status("p1", "unknown", "next failure")).toEqual({ failed: true, alert: true });
  });

  it("counts a pane a snapshot read at work as seen working, and follows a moved pane", () => {
    const errors = new AgentErrorRest();
    errors.seen("p1", "working");
    errors.moved("p1", "p2");
    expect(errors.status("p2", "unknown", "executor stopped")).toEqual({ failed: true, alert: true });
    errors.clear("p2");
    expect(errors.status("p2", "unknown", "executor stopped")).toEqual({ failed: true, alert: false });
  });
});
