import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HerdrPane } from "../../../packages/protocol/protocol.ts";
import { handlers, useStatusFixtures } from "./status.fake.ts";

const { hub } = useStatusFixtures();

const pane = (paneId: string, overrides: Partial<HerdrPane> = {}): HerdrPane => ({
  pane_id: paneId, terminal_id: paneId, workspace_id: "w1", tab_id: "w1:t1", agent_status: "idle", agent: null, focused: false, revision: 0, ...overrides,
});

const claudeFailedFixture = readFileSync(join(import.meta.dir, "..", "fixtures", "claude-api-error-2.1.321.jsonl"), "utf8");
const tempDir = mkdtempSync(join(tmpdir(), "ovis-queue-status-hub-"));
afterAll(() => { rmSync(tempDir, { recursive: true, force: true }); });

describe("the queue bridge's status hooks in status.ts", () => {
  it("reports effective status across baseline, resync, live events, and moves", () => {
    const h = hub();
    const resting = pane("qh-1", { agent: "codex", agent_status: "done" });
    h.herdrSays(resting);
    handlers.onBaseline([resting]);
    expect(h.queueStatuses).toContainEqual({ paneId: "qh-1", status: "done", failed: false, held: false });

    const working = { ...resting, agent_status: "working" as const };
    h.herdrSays(working);
    handlers.onResync?.([working], new Set(), Date.now());
    expect(h.queueStatuses.at(-1)).toEqual({ paneId: "qh-1", status: "working", failed: false, held: false });

    const agent = pane("qh-2", { agent: "agy", agent_status: "idle" });
    h.herdrSays(working, agent);
    handlers.onBaseline([working, agent]);
    handlers.onStatus("qh-2", "working", "agy");
    expect(h.queueStatuses.at(-1)).toEqual({ paneId: "qh-2", status: "working", failed: false, held: false });

    handlers.onStatus("qh-2", "idle", "agy", undefined, undefined, "executor failed");
    expect(h.queueStatuses.at(-1)).toEqual({ paneId: "qh-2", status: "idle", failed: true, held: false });

    handlers.onPaneMoved?.("qh-2", "qh-2-moved");
    expect(h.queueMoved).toContainEqual({ from: "qh-2", to: "qh-2-moved" });
  });

  it("marks failed=true when a Claude turn ends with an API error in its transcript", async () => {
    const id = "88888888-8888-4888-8888-888888888888";
    const transcript = join(tempDir, `${id}.jsonl`);
    writeFileSync(transcript, "");
    const h = hub(transcript);
    const cp = pane("qh-c1", { agent: "claude", agent_status: "idle", agent_session: { agent: "claude", source: "hook", kind: "id", value: id } });
    h.herdrSays(cp);
    handlers.onBaseline([cp]);
    await h.snapshot();
    handlers.onStatus("qh-c1", "working", "claude");
    writeFileSync(transcript, claudeFailedFixture);
    handlers.onStatus("qh-c1", "done", "claude");
    expect(h.queueStatuses.filter((q) => q.paneId === "qh-c1").at(-1)).toEqual({ paneId: "qh-c1", status: "idle", failed: true, held: false });
  });
});
