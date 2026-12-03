import { describe, expect, it } from "bun:test";
import { AgentErrorRest } from "./agent-error-rest.ts";

describe("agent-reported errors", () => {
  it("rests as idle and alerts once only after a working turn", () => {
    const errors = new AgentErrorRest();
    expect(errors.error("p1", "executor stopped")).toBe(false);
    errors.working("p1");
    expect(errors.error("p1", "executor stopped")).toBe(true);
    expect(errors.error("p1", "executor stopped")).toBe(false);
    errors.clear("p1");
    errors.working("p1");
    expect(errors.error("p1", "next failure")).toBe(true);
  });
});
