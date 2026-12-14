import { describe, expect, it, spyOn } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { QueueSnapshot, QueueTask } from "../../../packages/protocol/agent-queue.ts";
import { AgentQueueBridge, DEFAULT_LAUNCH_TIMEOUT_MS, handleAgentQueueRequest } from "./agent-queue-bridge.ts";
import { handleRequest, type ServerContext } from "../routes/dispatch.ts";
import * as herdr from "../herdr/client.ts";
import { createServer } from "../index.ts";
import { launchedAgents } from "../panes/launched-agents.ts";

const snapshot: QueueSnapshot = {
  version: 1,
  settings: { paused: false, minMemMb: 2048, maxWorking: 6, cooldownSec: 180 },
  tasks: [],
  gate: { status: "idle", summary: "Idle", memAvailableMb: null, workingCount: 0, cooldownLeftSec: 0 },
  lastLaunchAt: null,
};

function makeTask(overrides: Partial<QueueTask> = {}): QueueTask {
  return {
    id: "t1",
    folder: "/tmp/project",
    title: "Task",
    prompt: "do work",
    agent: "codex",
    hold: false,
    status: "running",
    terminal: "p-queue",
    createdAt: "2026-12-04T00:00:00.000Z",
    startedAt: "2026-12-04T00:00:01.000Z",
    finishedAt: null,
    error: null,
    ...overrides,
  };
}

function stream(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close(); } });
}

function openSse(initial?: string, signal?: AbortSignal) {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      ctrl = controller;
      if (initial) controller.enqueue(encoder.encode(initial));
      signal?.addEventListener("abort", () => { try { controller.close(); } catch {} }, { once: true });
    },
  });
  return {
    body,
    send: (chunk: string) => { try { ctrl.enqueue(encoder.encode(chunk)); } catch {} },
    close: () => { try { ctrl.close(); } catch {} },
  };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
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

  it("accepts queue snapshots from the service stream and clears availability and cache when down", async () => {
    const requests: string[] = [];
    let eventsSse: ReturnType<typeof openSse> | undefined;
    let serviceDown = false;
    const bridge = new AgentQueueBridge({
      token: "service-token",
      getPreferences: () => ({ revision: 0, settings: {} }),
      fetch: async (input, init) => {
        const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
        requests.push(path);
        if (path === "/api/queue/events") {
          if (serviceDown) return new Response(null, { status: 503 });
          eventsSse = openSse(`event: queue\ndata: ${JSON.stringify(snapshot)}\n\n`, init?.signal ?? undefined);
          return new Response(eventsSse.body, { headers: { "content-type": "text/event-stream" } });
        }
        return new Response(null, { status: 204 });
      },
      reconnectMs: 100,
    });
    const received: QueueSnapshot[] = [];
    bridge.subscribe((next) => received.push(next));
    expect(bridge.available()).toBe(false);
    expect(bridge.cachedSnapshot()).toBeNull();

    bridge.start();
    await waitUntil(() => bridge.available() && bridge.cachedSnapshot() !== null);
    expect(requests).toContain("/api/queue/events");
    expect(requests).not.toContain("/api/queue");
    expect(bridge.cachedSnapshot()).toEqual(snapshot);
    expect(received.at(-1)).toEqual(snapshot);

    serviceDown = true;
    eventsSse?.close();
    await waitUntil(() => !bridge.available());
    expect(bridge.cachedSnapshot()).toBeNull();

    bridge.stop();
  });

  it("advertises agent_queue on /api/health from the events stream without calling GET /api/queue", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "ovis-queue-health-"));
    const ping = spyOn(herdr, "ping").mockResolvedValue({ version: "fixture", protocol: 22, terminal_attach: false, terminal_mirror: true });
    let eventsSse: ReturnType<typeof openSse> | undefined;
    let serviceDown = false;
    const requests: string[] = [];
    const bridge = new AgentQueueBridge({
      token: "service-token",
      reconnectMs: 100,
      getPreferences: () => ({ revision: 0, settings: {} }),
      fetch: async (input, init) => {
        const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
        requests.push(path);
        if (path === "/api/queue/events") {
          if (serviceDown) return new Response(null, { status: 503 });
          eventsSse = openSse(`event: queue\ndata: ${JSON.stringify(snapshot)}\n\n`, init?.signal ?? undefined);
          return new Response(eventsSse.body, { headers: { "content-type": "text/event-stream" } });
        }
        return new Response(null, { status: 204 });
      },
    });
    const app = createServer({ port: 0, hostname: "127.0.0.1", stateDir, token: "", tailscaleOwner: null, machines: false, sidecar: false, agentQueue: bridge });
    const ctx: ServerContext = { ...app.context, requestIP: () => ({ address: "127.0.0.1" }), timeout: () => {}, upgrade: () => false };
    const readHealth = async () => (await (await handleRequest(new Request(`http://127.0.0.1:${app.port}/api/health?scope=bridge`, { headers: { host: `127.0.0.1:${app.port}` } }), ctx))!.json()) as { agent_queue?: boolean };
    try {
      await waitUntil(() => bridge.available());
      expect((await readHealth()).agent_queue).toBe(true);
      expect(requests).not.toContain("/api/queue");

      serviceDown = true;
      eventsSse?.close();
      await waitUntil(() => !bridge.available());
      expect((await readHealth()).agent_queue).toBeUndefined();
      expect(requests).not.toContain("/api/queue");
    } finally {
      await app.stop();
      ping.mockRestore();
      rmSync(stateDir, { recursive: true, force: true });
    }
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
    await waitUntil(() => sent.some((request) => new URL(request.url).pathname.endsWith("/launcher/result")));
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

  it("syncs launcher status, moved, and answered only for queue panes and resyncs on reconnect", async () => {
    const posts: Array<{ path: string; body: unknown }> = [];
    let eventsSse: ReturnType<typeof openSse> | undefined;
    let launcherSse: ReturnType<typeof openSse> | undefined;
    let launcherConnects = 0;
    const runningSnap: QueueSnapshot = { ...snapshot, tasks: [makeTask({ id: "t1", status: "running", terminal: "p-queue" })] };

    const bridge = new AgentQueueBridge({
      token: "service-token",
      reconnectMs: 5,
      getPreferences: () => ({ revision: 0, settings: {} }),
      fetch: async (input, init) => {
        const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
        if (path === "/api/queue/events") {
          eventsSse = openSse(`event: queue\ndata: ${JSON.stringify(runningSnap)}\n\n`, init?.signal ?? undefined);
          return new Response(eventsSse.body, { headers: { "content-type": "text/event-stream" } });
        }
        if (path === "/api/queue/launcher") {
          launcherConnects += 1;
          launcherSse = openSse(": connected\n\n", init?.signal ?? undefined);
          return new Response(launcherSse.body, { headers: { "content-type": "text/event-stream" } });
        }
        const body = init?.body ? JSON.parse(typeof init.body === "string" ? init.body : "null") : null;
        posts.push({ path, body });
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });

    // Status recorded before connect is synced once connected.
    bridge.onPaneStatus("p-queue", "working", false, false);
    bridge.onPaneStatus("p-other", "working", false, false);
    bridge.start();
    await waitUntil(() => posts.length === 1);
    expect(posts).toEqual([{ path: "/api/queue/launcher/status", body: { pane_id: "p-queue", status: "working", failed: false, held: false } }]);

    // Ignored: non-queue pane, unknown status, duplicate status.
    bridge.onPaneStatus("p-other", "idle", true, false);
    bridge.onPaneStatus("p-queue", "unknown", false, false);
    bridge.onPaneStatus("p-queue", "working", false, false);
    bridge.onPanePromptAnswered("p-other");
    bridge.onPaneMoved("p-other", "p-other-2");

    // Held resting status, failure, and answered.
    bridge.onPaneStatus("p-queue", "working", false, true);
    bridge.onPaneStatus("p-queue", "idle", true, false);
    bridge.onPanePromptAnswered("p-queue");
    await waitUntil(() => posts.length === 4);
    expect(posts.slice(1)).toEqual([
      { path: "/api/queue/launcher/status", body: { pane_id: "p-queue", status: "working", failed: false, held: true } },
      { path: "/api/queue/launcher/status", body: { pane_id: "p-queue", status: "idle", failed: true, held: false } },
      { path: "/api/queue/launcher/answered", body: { pane_id: "p-queue" } },
    ]);

    // Move updates active pane id even before next snapshot arrives.
    bridge.onPaneMoved("p-queue", "p-moved");
    bridge.onPaneStatus("p-moved", "done", false, false);
    await waitUntil(() => posts.length === 6);
    expect(posts.slice(4)).toEqual([
      { path: "/api/queue/launcher/moved", body: { from: "p-queue", to: "p-moved" } },
      { path: "/api/queue/launcher/status", body: { pane_id: "p-moved", status: "done", failed: false, held: false } },
    ]);

    // Reconnecting /api/queue/launcher sends status once again for every queue pane.
    eventsSse?.send(`event: queue\ndata: ${JSON.stringify({ ...snapshot, tasks: [makeTask({ id: "t1", status: "running", terminal: "p-moved" })] })}\n\n`);
    const beforeCount = posts.length;
    launcherSse?.close();
    await waitUntil(() => launcherConnects >= 2 && posts.length > beforeCount);
    expect(posts.slice(beforeCount)).toEqual([
      { path: "/api/queue/launcher/status", body: { pane_id: "p-moved", status: "done", failed: false, held: false } },
    ]);

    bridge.stop();
  });

  it("bounds launchFromService at 75 s, reports launch_timeout, and handles 409 on a late result without closing the tab", async () => {
    expect(DEFAULT_LAUNCH_TIMEOUT_MS).toBe(75_000);
    const posted: Array<Record<string, unknown>> = [];
    const finishLaunch = Promise.withResolvers<{ agent_started: true }>();
    const bridge = new AgentQueueBridge({
      token: "service-token",
      launchTimeoutMs: 15,
      getPreferences: () => ({ revision: 0, settings: {} }),
      openTab: async () => "p-slow",
      launchAgent: async (_pane, _agent, onPid) => {
        onPid?.(99);
        return await finishLaunch.promise;
      },
      fetch: async (_input, init) => {
        const body = JSON.parse(typeof init?.body === "string" ? init.body : "null") as Record<string, unknown>;
        posted.push(body);
        return new Response(JSON.stringify({ error: { code: "conflict", message: "too late" } }), { status: body["ok"] ? 409 : 200 });
      },
    });

    await bridge.launchFromService({ request_id: "r-slow", task_id: "t-slow", folder: "/tmp", agent: "codex", title: "Slow" });
    expect(posted).toEqual([{ request_id: "r-slow", ok: false, error: "launch_timeout" }]);

    finishLaunch.resolve({ agent_started: true });
    await waitUntil(() => posted.length === 2);
    expect(posted).toEqual([
      { request_id: "r-slow", ok: false, error: "launch_timeout" },
      { request_id: "r-slow", ok: true, pane_id: "p-slow", pid: 99 },
    ]);
    bridge.stop();
  });

  it("does not post a spurious ok:false when /launcher/result returns 404 or 409", async () => {
    const posted: Array<Record<string, unknown>> = [];
    const bridge = new AgentQueueBridge({
      token: "service-token",
      getPreferences: () => ({ revision: 0, settings: {} }),
      openTab: async () => "p-late",
      launchAgent: async () => ({ agent_started: true }),
      fetch: async (_input, init) => {
        posted.push(JSON.parse(typeof init?.body === "string" ? init.body : "null") as Record<string, unknown>);
        return new Response(null, { status: 404 });
      },
    });

    await bridge.launchFromService({ request_id: "r-late", task_id: "t-late", folder: "/tmp", agent: "codex" });
    expect(posted).toEqual([{ request_id: "r-late", ok: true, pane_id: "p-late" }]);
    bridge.stop();
  });

  it("forgets launchedAgents startup suppression once a running queue task clears needsInput", async () => {
    let eventsSse: ReturnType<typeof openSse> | undefined;
    launchedAgents.clear();
    launchedAgents.launched("p-q1", "codex");
    expect(launchedAgents.settle("p-q1", "working")).toBe("idle");

    const blockedSnap: QueueSnapshot = { ...snapshot, tasks: [makeTask({ id: "t1", status: "running", terminal: "p-q1", needsInput: true })] };
    const runningSnap: QueueSnapshot = { ...snapshot, tasks: [makeTask({ id: "t1", status: "running", terminal: "p-q1", needsInput: false })] };

    const bridge = new AgentQueueBridge({
      token: "service-token",
      getPreferences: () => ({ revision: 0, settings: {} }),
      fetch: async (input, init) => {
        if (new URL(input instanceof Request ? input.url : String(input)).pathname === "/api/queue/events") {
          eventsSse = openSse(`event: queue\ndata: ${JSON.stringify(blockedSnap)}\n\n`, init?.signal ?? undefined);
          return new Response(eventsSse.body, { headers: { "content-type": "text/event-stream" } });
        }
        return new Response(null, { status: 204 });
      },
    });
    try {
      bridge.start();
      await waitUntil(() => bridge.cachedSnapshot()?.tasks[0]?.needsInput === true);
      expect(launchedAgents.settle("p-q1", "working")).toBe("idle");

      eventsSse?.send(`event: queue\ndata: ${JSON.stringify(runningSnap)}\n\n`);
      await waitUntil(() => bridge.cachedSnapshot()?.tasks[0]?.needsInput === false);
      expect(launchedAgents.settle("p-q1", "working")).toBe("working");
    } finally {
      bridge.stop();
      launchedAgents.clear();
    }
  });

  it("maps upstream 401 and 403 from agent-queue to 502 queue_auth_failed and marks service down", async () => {
    for (const status of [401, 403] as const) {
      let eventsSse: ReturnType<typeof openSse> | undefined;
      const bridge = new AgentQueueBridge({
        token: "wrong-token",
        reconnectMs: 100,
        getPreferences: () => ({ revision: 0, settings: {} }),
        fetch: async (input, init) => {
          const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
          if (path === "/api/queue/events") {
            eventsSse = openSse(`event: queue\ndata: ${JSON.stringify(snapshot)}\n\n`, init?.signal ?? undefined);
            return new Response(eventsSse.body, { headers: { "content-type": "text/event-stream" } });
          }
          return new Response(JSON.stringify({ error: { code: "unauthorized", message: "bad token" } }), { status });
        },
      });
      bridge.start();
      await waitUntil(() => bridge.available() && bridge.cachedSnapshot() !== null);

      const response = await bridge.handleRequest(new Request("http://ovis.test/api/queue"), "/api/queue");
      expect(response.status).toBe(502);
      expect(await response.json()).toMatchObject({ error: { code: "queue_auth_failed" } });
      expect(bridge.available()).toBe(false);
      expect(bridge.cachedSnapshot()).toBeNull();
      eventsSse?.close();
      bridge.stop();
    }
  });
});
