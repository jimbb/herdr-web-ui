import { describe, expect, it } from "bun:test";

import type { HerdrPane } from "../../shared/protocol.ts";
import { handlers, hub } from "./status.fake.ts";

// The agent queue (server/agent-queue.ts) hears each pane's status from the status hub, by every path that tells one:
// a status event, a snapshot's baseline and resync, a tracker's own turn, a wait's end.
const pane = (paneId: string, overrides: Partial<HerdrPane> = {}): HerdrPane => ({
  pane_id: paneId, terminal_id: paneId, workspace_id: "w1", tab_id: "w1:t1", agent_status: "idle", agent: null, focused: false, revision: 0, ...overrides,
});

describe("the agent queue's view of a pane", () => {
  it("hears what a baseline and a resync read of each pane", () => {
    const h = hub();
    const resting = pane("p1", { agent: "codex", agent_status: "done" });
    h.herdrSays(resting);
    handlers.onBaseline([resting]);
    expect(h.queueStatuses).toContainEqual({ paneId: "p1", status: "done", agent: "codex" });

    const working = { ...resting, agent_status: "working" as const };
    h.herdrSays(working);
    handlers.onResync?.([working], new Set(), Date.now());
    expect(h.queueStatuses.at(-1)).toEqual({ paneId: "p1", status: "working", agent: "codex" });
  });

  it("hears a status event as the hub alerts it", () => {
    const h = hub();
    const agent = pane("p2", { agent: "agy", agent_status: "idle" });
    h.herdrSays(agent);
    handlers.onBaseline([agent]);
    handlers.onStatus("p2", "working", "agy");
    expect(h.queueStatuses.at(-1)).toEqual({ paneId: "p2", status: "working", agent: "agy" });
  });
});
