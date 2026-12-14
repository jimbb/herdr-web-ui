import { readFileSync, realpathSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { launchSpecFromPreferences } from "../../../packages/protocol/agent-launch.ts";
import { normalizeQueueFolder, queueFolderName, type QueueSnapshot } from "../../../packages/protocol/agent-queue.ts";
import { MAX_LABEL_CHARS } from "../../../packages/protocol/labels.ts";
import type { SharedPreferences } from "../../../packages/protocol/preferences.ts";
import type { AgentStatus } from "../../../packages/protocol/protocol.ts";
import { agentLaunch } from "../panes/agent-launch.ts";
import { launchedAgents } from "../panes/launched-agents.ts";
import { jsonResponse, setRequestRoute } from "../platform/http.ts";
import { sessionSnapshot, tabCreate, workspaceCreate } from "../herdr/client.ts";
import { coreConnection, coreTerminalEnv } from "../herdr-core/runtime.ts";
import { LAYOUT_DOC, OTHER_WORKSPACE_ID, SPACE_LABEL, TAB_LABEL, TAB_NAME_LABEL, WORKSPACE_NAME_LABEL } from "../../../packages/hc/snapshot.ts";
import { isRecord } from "../../../packages/hc/record.ts";
import { SEEN_LABEL } from "../../../packages/protocol/attention.ts";
import { userHome } from "../../../packages/protocol/user-home.ts";

export const DEFAULT_AGENT_QUEUE_URL = "http://127.0.0.1:7318";
export const DEFAULT_LAUNCH_TIMEOUT_MS = 75_000;
const DEFAULT_RECONNECT_MS = 250;
const MAX_RECONNECT_MS = 10_000;

export interface AgentQueueBridgeOptions {
  getPreferences: () => SharedPreferences;
  url?: string;
  tokenFile?: string;
  token?: string;
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  openTab?: (folder: string, title?: string | null) => Promise<string>;
  launchAgent?: typeof agentLaunch;
  forgetLaunchedAgent?: (paneId: string) => void;
  reconnectMs?: number;
  launchTimeoutMs?: number;
}

export interface AgentQueueBridgeLike {
  readonly available: () => boolean;
  readonly availableNow?: () => Promise<boolean>;
  readonly cachedSnapshot: () => QueueSnapshot | null;
  readonly subscribe: (listener: (queue: QueueSnapshot) => void) => () => void;
  readonly snapshot: () => Promise<QueueSnapshot>;
  readonly start: () => void;
  readonly stop: () => void;
  readonly handleRequest: (request: Request, pathname: string) => Promise<Response>;
  readonly onPaneStatus?: (paneId: string, status: AgentStatus, failed: boolean, held: boolean) => void;
  readonly onPaneMoved?: (from: string, to: string) => void;
  readonly onPanePromptAnswered?: (paneId: string) => void;
}

type LauncherPaneStatus = Exclude<AgentStatus, "unknown">;

interface PaneSyncState {
  status: LauncherPaneStatus;
  failed: boolean;
  held: boolean;
}

interface LaunchRequest {
  request_id: string;
  task_id: string;
  folder: string;
  agent: string;
  title?: string | null;
}

interface SseEvent {
  event: string;
  data: string;
}

function tokenAt(path: string): string {
  try { return readFileSync(path, "utf8").trim(); } catch { return ""; }
}

function canonicalProjectKey(folder: string): string {
  const normalized = normalizeQueueFolder(folder);
  try { return normalizeQueueFolder(realpathSync(normalized)); } catch { return normalized; }
}

function truncateTabLabel(title: string, maxChars = MAX_LABEL_CHARS): string {
  const clean = title.replace(/[\r\n\t]+/gu, " ").trim();
  if (clean.length <= maxChars) return clean;
  let end = maxChars;
  if (end > 0 && clean.charCodeAt(end - 1) >= 0xd800 && clean.charCodeAt(end - 1) <= 0xdbff) end -= 1;
  return clean.slice(0, end).trimEnd();
}

function launchRequest(value: unknown): LaunchRequest | null {
  if (!isRecord(value) || typeof value["request_id"] !== "string" || typeof value["task_id"] !== "string"
    || typeof value["folder"] !== "string" || typeof value["agent"] !== "string") return null;
  return {
    request_id: value["request_id"], task_id: value["task_id"], folder: value["folder"], agent: value["agent"],
    ...(typeof value["title"] === "string" ? { title: value["title"] } : {}),
  };
}

function queueSnapshot(value: unknown): QueueSnapshot | null {
  if (!isRecord(value) || value["version"] !== 1 || !Array.isArray(value["tasks"]) || !isRecord(value["settings"])
    || !isRecord(value["gate"]) || (typeof value["lastLaunchAt"] !== "string" && value["lastLaunchAt"] !== null)) return null;
  return value as unknown as QueueSnapshot;
}

async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "message";
  let data: string[] = [];
  const emit = (): SseEvent | null => {
    if (data.length === 0) { event = "message"; return null; }
    const result = { event, data: data.join("\n") };
    event = "message";
    data = [];
    return result;
  };
  try {
    for (;;) {
      const next = await reader.read();
      buffer += decoder.decode(next.value ?? new Uint8Array(), { stream: !next.done });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        let line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line === "") {
          const complete = emit();
          if (complete) yield complete;
        } else if (line.startsWith("event:")) {
          event = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          data.push(line.slice(5).trimStart());
        }
      }
      if (next.done) break;
    }
    const complete = emit();
    if (complete) yield complete;
  } finally {
    reader.releaseLock();
  }
}

function parseJson(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return null; }
}

function responseHeaders(response: Response): Headers {
  const headers = new Headers();
  for (const [name, value] of response.headers) if (name !== "set-cookie") headers.set(name, value);
  return headers;
}

/** Thin Ovis-side adapter for the standalone agent-queue service. */
export class AgentQueueBridge implements AgentQueueBridgeLike {
  private readonly baseUrl: string;
  private readonly tokenOverride: string | undefined;
  private readonly tokenFile: string;
  private readonly fetchImpl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  private readonly getPreferences: () => SharedPreferences;
  private readonly openTab: (folder: string, title?: string | null) => Promise<string>;
  private readonly launchAgentFn: typeof agentLaunch;
  private readonly forgetLaunchedAgent: (paneId: string) => void;
  private readonly reconnectMs: number;
  private readonly launchTimeoutMs: number;
  private readonly listeners = new Set<(queue: QueueSnapshot) => void>();
  private readonly controllers = new Set<AbortController>();
  private readonly launchCancels = new Set<() => void>();
  private readonly paneStates = new Map<string, PaneSyncState>();
  private readonly lastSentStatus = new Map<string, string>();
  private readonly activeQueuePanes = new Set<string>();
  private readonly pendingMoves = new Map<string, string>();
  private syncChain: Promise<void> = Promise.resolve();
  private queue: QueueSnapshot | null = null;
  private eventsConnected = false;
  private launcherConnected = false;
  private started = false;
  private stopped = false;

  constructor(options: AgentQueueBridgeOptions) {
    this.baseUrl = (options.url ?? process.env["AGENT_QUEUE_URL"] ?? DEFAULT_AGENT_QUEUE_URL).replace(/\/$/u, "");
    this.tokenOverride = options.token;
    this.tokenFile = options.tokenFile ?? join(userHome(), ".config", "agent-queue", "token");
    this.fetchImpl = options.fetch ?? fetch;
    this.getPreferences = options.getPreferences;
    this.openTab = options.openTab ?? openQueueTab;
    this.launchAgentFn = options.launchAgent ?? agentLaunch;
    this.forgetLaunchedAgent = options.forgetLaunchedAgent ?? ((paneId) => launchedAgents.forget(paneId));
    this.reconnectMs = options.reconnectMs ?? DEFAULT_RECONNECT_MS;
    this.launchTimeoutMs = options.launchTimeoutMs ?? DEFAULT_LAUNCH_TIMEOUT_MS;
  }

  available(): boolean { return this.eventsConnected; }

  async availableNow(): Promise<boolean> {
    if (this.eventsConnected) return true;
    try {
      const response = await this.fetchService("/api/queue", { method: "GET", signal: AbortSignal.timeout(1_000) });
      if (!response.ok) return false;
      const snapshot = queueSnapshot(await response.json().catch(() => null));
      if (snapshot) this.updateSnapshot(snapshot);
      return true;
    } catch {
      return false;
    }
  }

  cachedSnapshot(): QueueSnapshot | null { return this.eventsConnected ? this.queue : null; }

  subscribe(listener: (queue: QueueSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async snapshot(): Promise<QueueSnapshot> {
    const response = await this.fetchService("/api/queue", { method: "GET" });
    if (!response.ok) {
      throw new Error(`agent queue returned ${response.status}`);
    }
    const snapshot = queueSnapshot(await response.json().catch(() => null));
    if (!snapshot) throw new Error("agent queue returned an invalid snapshot");
    this.updateSnapshot(snapshot);
    return snapshot;
  }

  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    void this.consume("/api/queue/events", (event) => {
      const snapshot = queueSnapshot(parseJson(event.data));
      if (event.event === "queue" && snapshot) this.updateSnapshot(snapshot);
    }, {
      onConnect: () => {
        this.eventsConnected = true;
      },
      onDisconnect: () => {
        this.eventsConnected = false;
        this.queue = null;
        this.activeQueuePanes.clear();
        this.lastSentStatus.clear();
      },
    });
    void this.consume("/api/queue/launcher", (event) => {
      if (event.event !== "launch") return;
      const launch = launchRequest(parseJson(event.data));
      if (launch) void this.launchFromService(launch);
    }, {
      onConnect: () => {
        this.launcherConnected = true;
        this.lastSentStatus.clear();
        this.syncQueuePanes();
      },
      onDisconnect: () => {
        this.launcherConnected = false;
        this.lastSentStatus.clear();
      },
    });
  }

  stop(): void {
    this.stopped = true;
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
    for (const cancel of this.launchCancels) cancel();
    this.launchCancels.clear();
    this.eventsConnected = false;
    this.launcherConnected = false;
    this.queue = null;
    this.activeQueuePanes.clear();
    this.lastSentStatus.clear();
  }

  onPaneStatus(paneId: string, status: AgentStatus, failed: boolean, held: boolean): void {
    if (status === "unknown") {
      this.paneStates.delete(paneId);
      return;
    }
    if (!this.paneStates.has(paneId) && this.paneStates.size >= 1000) {
      const oldest = this.paneStates.keys().next().value;
      if (oldest !== undefined) this.paneStates.delete(oldest);
    }
    const next: PaneSyncState = { status, failed, held };
    this.paneStates.set(paneId, next);
    if (this.launcherConnected && this.activeQueuePanes.has(paneId)) {
      this.sendPaneStatusIfChanged(paneId, next);
    }
  }

  onPaneMoved(from: string, to: string): void {
    const prior = this.paneStates.get(from);
    if (prior) {
      this.paneStates.delete(from);
      this.paneStates.set(to, prior);
    }
    this.lastSentStatus.delete(from);
    if (!this.activeQueuePanes.has(from)) return;
    this.activeQueuePanes.delete(from);
    this.activeQueuePanes.add(to);
    let updated = false;
    for (const [orig, current] of this.pendingMoves) {
      if (current === from) {
        this.pendingMoves.set(orig, to);
        updated = true;
      }
    }
    if (!updated) this.pendingMoves.set(from, to);
    if (this.launcherConnected) {
      this.enqueueLauncherPost("/api/queue/launcher/moved", { from, to });
    }
  }

  onPanePromptAnswered(paneId: string): void {
    if (!this.launcherConnected || !this.activeQueuePanes.has(paneId)) return;
    this.enqueueLauncherPost("/api/queue/launcher/answered", { pane_id: paneId });
  }

  async handleRequest(request: Request, pathname: string): Promise<Response> {
    const url = new URL(request.url);
    const target = `${pathname}${url.search}`;
    try {
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
      const response = await this.fetchService(target, {
        method: request.method,
        headers: this.requestHeaders(request),
        signal: request.signal,
        ...(body === undefined ? {} : { body }),
      });
      if (response.status === 401 || response.status === 403) {
        this.eventsConnected = false;
        this.queue = null;
        this.activeQueuePanes.clear();
        this.lastSentStatus.clear();
        return jsonResponse(
          { error: { code: "queue_auth_failed", message: "Agent queue service rejected bridge authentication" } },
          502,
          { "cache-control": "no-store" },
        );
      }
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: responseHeaders(response) });
    } catch {
      if (!request.signal.aborted) {
        this.eventsConnected = false;
        this.queue = null;
      }
      return jsonResponse({ error: { code: "queue_unavailable", message: "Agent queue service is unavailable" } }, 502, { "cache-control": "no-store" });
    }
  }

  private requestHeaders(request: Request): Headers {
    const headers = new Headers();
    for (const [name, value] of request.headers) {
      if (["authorization", "cookie", "host", "content-length", "connection", "keep-alive", "transfer-encoding", "upgrade"].includes(name)) continue;
      headers.set(name, value);
    }
    headers.set("authorization", `Bearer ${this.serviceToken()}`);
    return headers;
  }

  private async fetchService(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${this.serviceToken()}`);
    return this.fetchImpl(new URL(path, `${this.baseUrl}/`), { ...init, headers, redirect: "manual" });
  }

  private serviceToken(): string { return this.tokenOverride ?? tokenAt(this.tokenFile); }

  private async consume(
    path: string,
    onEvent: (event: SseEvent) => void,
    hooks?: { onConnect?: () => void; onDisconnect?: () => void },
  ): Promise<void> {
    let delay = this.reconnectMs;
    while (!this.stopped) {
      const controller = new AbortController();
      this.controllers.add(controller);
      try {
        const response = await this.fetchService(path, { method: "GET", headers: { accept: "text/event-stream" }, signal: controller.signal });
        if (!response.ok || response.body === null) throw new Error(`agent queue stream returned ${response.status}`);
        hooks?.onConnect?.();
        delay = this.reconnectMs;
        for await (const event of sseEvents(response.body)) if (!this.stopped) onEvent(event);
        hooks?.onDisconnect?.();
      } catch {
        hooks?.onDisconnect?.();
      } finally {
        this.controllers.delete(controller);
      }
      if (this.stopped) break;
      await this.wait(delay);
      delay = Math.min(MAX_RECONNECT_MS, delay * 2);
    }
  }

  private wait(delay: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, delay);
      timer.unref?.();
    });
  }

  private updateSnapshot(snapshot: QueueSnapshot): void {
    this.queue = snapshot;
    const nextActive = new Set<string>();
    for (const task of snapshot.tasks) {
      if (task.status === "running" && typeof task.terminal === "string" && task.terminal.length > 0) {
        nextActive.add(task.terminal);
        if (!task.needsInput) this.forgetLaunchedAgent(task.terminal);
      }
    }
    for (const [from, to] of this.pendingMoves) {
      if (!nextActive.has(from) || nextActive.has(to)) {
        this.pendingMoves.delete(from);
      } else {
        nextActive.delete(from);
        nextActive.add(to);
      }
    }
    this.activeQueuePanes.clear();
    for (const paneId of nextActive) this.activeQueuePanes.add(paneId);
    this.syncQueuePanes();
    for (const listener of this.listeners) listener(snapshot);
  }

  private syncQueuePanes(): void {
    for (const paneId of this.lastSentStatus.keys()) {
      if (!this.activeQueuePanes.has(paneId)) this.lastSentStatus.delete(paneId);
    }
    if (!this.launcherConnected) return;
    for (const paneId of this.activeQueuePanes) {
      const state = this.paneStates.get(paneId);
      if (state) this.sendPaneStatusIfChanged(paneId, state);
    }
  }

  private sendPaneStatusIfChanged(paneId: string, state: PaneSyncState): void {
    const key = `${state.status}:${state.failed}:${state.held}`;
    if (this.lastSentStatus.get(paneId) === key) return;
    this.lastSentStatus.set(paneId, key);
    this.enqueueLauncherPost("/api/queue/launcher/status", {
      pane_id: paneId,
      status: state.status,
      failed: state.failed,
      held: state.held,
    });
  }

  private enqueueLauncherPost(path: string, body: Record<string, unknown>): void {
    this.syncChain = this.syncChain.then(async () => {
      if (this.stopped) return;
      await this.fetchService(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
      });
    }).catch(() => undefined);
  }

  async launchFromService(request: LaunchRequest): Promise<void> {
    let pid: number | undefined;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelWait: (() => void) | undefined;
    const work = (async () => {
      const spec = launchSpecFromPreferences(request.agent, this.getPreferences().settings);
      if (!spec.agent) throw new Error(`Invalid agent kind: ${request.agent}`);
      const paneId = await this.openTab(request.folder, request.title ?? null);
      const launched = await this.launchAgentFn(paneId, spec.agent, (value) => { pid = value; });
      if (!launched.agent_started) throw new Error(launched.error.message || "Agent launch failed");
      return { paneId, pid };
    })();
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error("launch_timeout"));
      }, this.launchTimeoutMs);
      timer.unref?.();
      cancelWait = () => {
        clearTimeout(timer);
        reject(new Error("launcher_stopped"));
      };
      this.launchCancels.add(cancelWait);
    });
    let resultBody: Record<string, unknown>;
    try {
      const done = await Promise.race([work, timeout]);
      resultBody = {
        request_id: request.request_id,
        ok: true,
        pane_id: done.paneId,
        ...(done.pid === undefined ? {} : { pid: done.pid }),
      };
    } catch (error) {
      if (this.stopped) {
        void work.catch(() => undefined);
        return;
      }
      resultBody = {
        request_id: request.request_id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      clearTimeout(timer);
      if (cancelWait) this.launchCancels.delete(cancelWait);
    }
    if (this.stopped) return;
    await this.launchResult(resultBody).catch(() => undefined);
    if (timedOut) {
      // If the in-flight launch finishes after timing out, report the late ok:true result so agent-queue
      // can adopt it (or answer 409, in which case we leave the tab as it is).
      void work.then(
        (done) => (this.stopped ? undefined : this.launchResult({
          request_id: request.request_id,
          ok: true,
          pane_id: done.paneId,
          ...(done.pid === undefined ? {} : { pid: done.pid }),
        }).catch(() => undefined)),
        () => undefined,
      );
    }
  }

  private async launchResult(body: Record<string, unknown>): Promise<void> {
    const response = await this.fetchService("/api/queue/launcher/result", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.status === 409) return;
    if (!response.ok) throw new Error(`agent queue launcher returned ${response.status}`);
  }
}

function unsupported(): Response {
  return jsonResponse({ error: { code: "unsupported", message: "Agent queue requires the agent-queue service" } }, 501);
}

/** The Ovis auth and read-only gates run in dispatch before this thin service proxy. */
export async function handleAgentQueueRequest(
  request: Request,
  pathname: string,
  ctx: { timeout(request: Request, seconds: number): void },
  bridge: AgentQueueBridgeLike | null,
): Promise<Response | undefined> {
  if (pathname !== "/api/queue" && !pathname.startsWith("/api/queue/")) return undefined;
  setRequestRoute(pathname === "/api/queue" ? pathname : "/api/queue/:path");
  if (pathname === "/api/queue/launcher" || pathname.startsWith("/api/queue/launcher/")) {
    return jsonResponse({ error: { code: "not_found", message: `unknown endpoint ${pathname}` } }, 404);
  }
  if (!bridge) return unsupported();
  if (pathname === "/api/queue/tasks" || pathname === "/api/queue/reorder" || pathname === "/api/queue/settings") ctx.timeout(request, 60);
  if (pathname.endsWith("/events")) ctx.timeout(request, 0);
  if (/^\/api\/queue\/tasks\/[^/]+\/start$/u.test(pathname)) ctx.timeout(request, 75);
  return bridge.handleRequest(request, pathname);
}

async function openQueueTab(folder: string, title?: string | null): Promise<string> {
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Project folder does not exist: ${folder}`);
  const hc = coreConnection();
  const tabLabel = title ? truncateTabLabel(title) : "";
  const targetKey = canonicalProjectKey(folder);
  const [doc, snapshot] = await Promise.all([
    hc.call("doc.get", { name: LAYOUT_DOC }).catch(() => null),
    sessionSnapshot(),
  ]);
  const spaces = isRecord(doc?.value) && Array.isArray(doc.value["spaces"]) ? doc.value["spaces"] : [];
  for (const space of spaces) {
    if (!isRecord(space) || typeof space["id"] !== "string" || space["id"] === "" || typeof space["folder"] !== "string" || space["folder"].trim() === "") continue;
    if (canonicalProjectKey(space["folder"]) !== targetKey) continue;
    if (snapshot.workspaces.some((workspace) => workspace.workspace_id === space["id"])) {
      const created = await tabCreate({ workspaceId: space["id"], cwd: folder, ...(tabLabel ? { label: tabLabel } : {}) });
      return created.root_pane.pane_id;
    }
    const env = await coreTerminalEnv();
    const spaceName = typeof space["name"] === "string" && space["name"].trim() !== "" ? space["name"].trim() : queueFolderName(folder) || folder;
    const run = await hc.call("terminal.run", { keep: true, cwd: folder, labels: { [SEEN_LABEL]: "0", [SPACE_LABEL]: space["id"], [TAB_LABEL]: `ovis-${randomUUID()}`, [WORKSPACE_NAME_LABEL]: truncateTabLabel(spaceName) || spaceName, ...(tabLabel ? { [TAB_NAME_LABEL]: tabLabel } : {}) }, ...(Object.keys(env).length > 0 ? { env } : {}) });
    return run.address;
  }
  for (const workspace of snapshot.workspaces) {
    if (workspace.workspace_id === OTHER_WORKSPACE_ID) continue;
    const workspaceFolder = workspace.worktree?.checkout_path ?? snapshot.panes.find((pane) => pane.workspace_id === workspace.workspace_id)?.cwd;
    if (workspaceFolder && canonicalProjectKey(workspaceFolder) === targetKey) {
      const created = await tabCreate({ workspaceId: workspace.workspace_id, cwd: folder, ...(tabLabel ? { label: tabLabel } : {}) });
      return created.root_pane.pane_id;
    }
  }
  const created = await workspaceCreate({ cwd: folder, label: truncateTabLabel(queueFolderName(folder)) || truncateTabLabel(folder) || "Project" });
  if (tabLabel) await hc.call("terminal.label", { terminal: created.root_pane.pane_id, labels: { [TAB_NAME_LABEL]: tabLabel } }).catch(() => undefined);
  return created.root_pane.pane_id;
}
