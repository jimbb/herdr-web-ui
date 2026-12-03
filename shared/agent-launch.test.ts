import { describe, expect, it } from "bun:test";

import { launchSpecFromPreferences } from "./agent-launch.ts";

// A queued task (server/agent-queue.ts) starts as the New workspace dialog would start it with nothing changed.
describe("a queued task's launch from the shared settings", () => {
  it("takes each agent's permission choice and model, as the dialog does", () => {
    const settings = {
      agentPermissions: { agy: "on", cmd: "yolo", devin: "not-a-mode" },
      agentModels: { agy: { model: "gemini-4-hydrogen", effort: "high" }, cmd: { model: "deepseek-v4-pro", effort: "" } },
    };
    expect(launchSpecFromPreferences("agy", settings, "Fix the build")).toEqual({
      agent: { kind: "agy", args: ["--dangerously-skip-permissions", "--model", "gemini-4-hydrogen", "--effort", "high"] },
      prompt: { text: "Fix the build", via: "pending" },
    });
    expect(launchSpecFromPreferences("cmd", settings, "Fix the build").agent).toEqual({ kind: "cmd", args: ["--permission-mode", "yolo", "--model", "deepseek-v4-pro"] });
    // a choice the agent's flag does not take adds nothing
    expect(launchSpecFromPreferences("devin", settings, "Fix the build").agent).toEqual({ kind: "devin" });
  });

  it("keeps Claude Code's and Codex's modes, models and prompt routes", () => {
    const settings = { claudeLaunchMode: "acceptEdits", claudeLaunchModel: "opus", codexLaunchMode: "fullAccess", codexLaunchEffort: "high" };
    expect(launchSpecFromPreferences("claude", settings, " Fix it ")).toEqual({
      agent: { kind: "claude", args: ["--permission-mode", "acceptEdits", "--model", "opus"] },
      prompt: { text: "Fix it", via: "pending" },
    });
    expect(launchSpecFromPreferences("codex", settings, "Fix it")).toEqual({
      agent: { kind: "codex", args: ["--sandbox", "danger-full-access", "--ask-for-approval", "never", "-c", "model_reasoning_effort=high", "--", "Fix it"] },
      prompt: { text: "Fix it", via: "positional" },
    });
    expect(launchSpecFromPreferences("claude", undefined, "")).toEqual({ agent: { kind: "claude" }, prompt: null });
  });
});
