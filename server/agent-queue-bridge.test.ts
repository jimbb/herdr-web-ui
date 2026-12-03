import { describe, expect, it } from "bun:test";
import type { QueueSnapshot } from "../shared/agent-queue.ts";
import { AgentQueueBridge, handleAgentQueueRequest } from "./agent-queue-bridge.ts";

const snapshot: QueueSnapshot = {
  version: 1,
  settings: { paused: false, minMemMb: 2048, maxWorking: 6, cooldownSec: 180 },
  tasks: [],
  gate: { status: "idle", summary: "Idle", memAvailableMb: null, workingCount: 0, cooldownLeftSec: 0 },
  lastLaunchAt: null,
};

function stream(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close(); } });
}

describe("agent queue bridge", () => {
  it("forwards queue requests with the service bearer and preserves the service response", async () => {
    const seen: Request[] = [];
    const bridge = new AgentQueueBridge({
      token: "service-token",
      getPreferences: () => ({ revision: 0, settings: {} }),
      fetch: async (input, init) => {
        seen.push(new Request(input, init));
        return new Response(JSON.stringify({ ok: true }), { status: 207, headers: { "content-type": "application/json", "x-service": "yes" } });
      },
    });

    const response = await bridge.handleRequest(new Request("http://ovis.test/api/queue/tasks?x=1", {
      method: "POST",
      headers: { authorization: "Bearer ovis-token", cookie: "secret", "content-type": "application/json", "x-client": "kept" },
      body: JSON.stringify({ prompt: "hello" }),
    }), "/api/queue/tasks");

    expect(response.status).toBe(207);
    expect(response.headers.get("x-service")).toBe("yes");
    expect(await response.json()).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("http://127.0.0.1:7318/api/queue/tasks?x=1");
    expect(seen[0]!.headers.get("authorization")).toBe("Bearer service-token");
    expect(seen[0]!.headers.get("cookie")).toBeNull();
    expect(seen[0]!.headers.get("x-client")).toBe("kept");
    expect(await seen[0]!.text()).toContain("hello");
  });

  it("accepts queue snapshots from the service stream and exposes availability", async () => {
    const requests: string[] = [];
    const bridge = new AgentQueueBridge({
      token: "service-token",
      getPreferences: () => ({ revision: 0, settings: {} }),
      fetch: async (input) => {
        const path = new URL(input.toString()).pathname;
        requests.push(path);
        if (path === "/api/queue") return Response.json(snapshot);
        if (path === "/api/queue/events") return new Response(stream(`event: queue\ndata: ${JSON.stringify(snapshot)}\n\n`), { headers: { "content-type": "text/event-stream" } });
        return new Response(null, { status: 204 });
      },
      reconnectMs: 1,
    });
    const received: QueueSnapshot[] = [];
    bridge.subscribe((next) => received.push(next));
    expect(await bridge.availableNow()).toBe(true);
    bridge.start();
    await new Promise((resolve) => setTimeout(resolve, 10));
    bridge.stop();
    expect(requests).toContain("/api/queue/events");
    expect(bridge.cachedSnapshot()).toEqual(snapshot);
    expect(received.at(-1)).toEqual(snapshot);
  });

  it("launches from the service event and reports the pane and pid", async () => {
    const sent: Request[] = [];
    let launched: { pane: string; agent: unknown } | undefined;
    const bridge = new AgentQueueBridge({
      token: "service-token",
      getPreferences: () => ({ revision: 0, settings: { codexLaunchMode: "auto" } }),
      openTab: async () => "p-queue",
      launchAgent: async (pane, agent, onPid) => { launched = { pane, agent }; onPid?.(42); return { agent_started: true }; },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        sent.push(request);
        if (new URL(request.url).pathname === "/api/queue/launcher") {
          return new Response(stream(`event: launch\ndata: ${JSON.stringify({ request_id: "r1", task_id: "t1", folder: "/tmp", agent: "codex", title: "Build it" })}\n\n`), { headers: { "content-type": "text/event-stream" } });
        }
        return new Response(null, { status: 204 });
      },
    });

    bridge.start();
    for (let attempt = 0; attempt < 20 && !sent.some((request) => new URL(request.url).pathname.endsWith("/launcher/result")); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 1));
    bridge.stop();
    expect(launched).toEqual({ pane: "p-queue", agent: { kind: "codex", args: ["--sandbox", "workspace-write", "--ask-for-approval", "on-request"] } });
    const result = sent.find((request) => new URL(request.url).pathname.endsWith("/launcher/result"));
    expect(result).toBeDefined();
    expect(await result!.json()).toEqual({ request_id: "r1", ok: true, pane_id: "p-queue", pid: 42 });
  });

  it("refuses internal launcher routes in the public /api/queue* proxy with 404", async () => {
    let forwarded = 0;
    const bridge = new AgentQueueBridge({
      token: "service-token",
      getPreferences: () => ({ revision: 0, settings: {} }),
      fetch: async () => { forwarded += 1; return new Response(null, { status: 204 }); },
    });
    const ctx = { timeout: () => {} } as never;
    for (const [method, path] of [
      ["GET", "/api/queue/launcher"],
      ["POST", "/api/queue/launcher/result"],
      ["POST", "/api/queue/launcher/status"],
      ["POST", "/api/queue/launcher/moved"],
      ["POST", "/api/queue/launcher/answered"],
    ] as const) {
      const response = await handleAgentQueueRequest(new Request(`http://ovis.test${path}`, { method }), path, ctx, bridge);
      expect(response?.status).toBe(404);
      expect(await response?.json()).toMatchObject({ error: { code: "not_found" } });
      const withoutBridge = await handleAgentQueueRequest(new Request(`http://ovis.test${path}`, { method }), path, ctx, null);
      expect(withoutBridge?.status).toBe(404);
    }
    expect(forwarded).toBe(0);
  });
});
