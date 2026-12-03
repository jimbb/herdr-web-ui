import { describe, expect, it } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HerdrPane } from "../../shared/protocol.ts";
import { handlers, hub, root } from "./status.fake.ts";

const pane = (paneId: string, overrides: Partial<HerdrPane> = {}): HerdrPane => ({
  pane_id: paneId, terminal_id: paneId, workspace_id: "w1", tab_id: "w1:t1", agent_status: "idle", agent: null, focused: false, revision: 0, ...overrides,
});

const claudeFailedFixture = readFileSync(join(import.meta.dir, "..", "fixtures", "claude-api-error-2.1.321.jsonl"), "utf8");

describe("the queue bridge's status hooks in status.ts", () => {
  it("reports effective status across baseline, resync, live events, and moves", () => {
    const h = hub();
    const resting = pane("p1", { agent: "codex", agent_status: "done" });
    h.herdrSays(resting);
    handlers.onBaseline([resting]);
    expect(h.queueStatuses).toContainEqual({ paneId: "p1", status: "done", failed: false, held: false });

    const working = { ...resting, agent_status: "working" as const };
    h.herdrSays(working);
    handlers.onResync?.([working], new Set(), Date.now());
    expect(h.queueStatuses.at(-1)).toEqual({ paneId: "p1", status: "working", failed: false, held: false });

    const agent = pane("p2", { agent: "agy", agent_status: "idle" });
    h.herdrSays(working, agent);
    handlers.onStatus("p2", "working", "agy");
    expect(h.queueStatuses.at(-1)).toEqual({ paneId: "p2", status: "working", failed: false, held: false });

    handlers.onStatus("p2", "idle", "agy", undefined, undefined, "executor failed");
    expect(h.queueStatuses.at(-1)).toEqual({ paneId: "p2", status: "idle", failed: true, held: false });

    handlers.onPaneMoved?.("p2", "p2-moved");
    expect(h.queueMoved).toContainEqual({ from: "p2", to: "p2-moved" });
  });

  it("marks failed=true when a Claude turn ends with an API error in its transcript", async () => {
    const id = "88888888-8888-4888-8888-888888888888";
    const transcript = join(root, `${id}.jsonl`);
    writeFileSync(transcript, "");
    const h = hub(transcript);
    const cp = pane("c1", { agent: "claude", agent_status: "idle", agent_session: { agent: "claude", source: "hook", kind: "id", value: id } });
    h.herdrSays(cp);
    handlers.onBaseline([cp]);
    await h.snapshot();
    handlers.onStatus("c1", "working", "claude");
    writeFileSync(transcript, claudeFailedFixture);
    handlers.onStatus("c1", "done", "claude");
    expect(h.queueStatuses.filter((q) => q.paneId === "c1").at(-1)).toEqual({ paneId: "c1", status: "idle", failed: true, held: false });
  });
});
