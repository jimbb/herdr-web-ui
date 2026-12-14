import { describe, expect, it } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_QUEUE_SETTINGS, type QueueSnapshot, type QueueTask } from "../../../../packages/protocol/agent-queue.ts";
import { SettingsProvider } from "../lib/settings.ts";
import { AgentQueueDialog, QueueFootEntry } from "./AgentQueueDialog.tsx";

const task = (id: string, status: QueueTask["status"] = "queued", extra: Partial<QueueTask> = {}): QueueTask => ({
  id, folder: "/work/app", title: id, prompt: `Prompt ${id}`, agent: "claude", hold: false, status, terminal: status === "running" ? `${id}:pane` : null,
  createdAt: "2026-11-18T00:00:00.000Z", startedAt: null, finishedAt: null, error: null, ...extra,
});
const snapshot = (tasks: QueueTask[] = []): QueueSnapshot => ({ version: 1, settings: { ...DEFAULT_QUEUE_SETTINGS }, lastLaunchAt: null, tasks, gate: { status: "idle", summary: "Idle", memAvailableMb: 12288, workingCount: 0, cooldownLeftSec: 0 } });
const staticMarkup = (node: React.ReactElement): string => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { languages: ["en-US"], platform: "Linux" } });
  try { return renderToStaticMarkup(createElement(SettingsProvider, null, node)); }
  finally { if (saved) Object.defineProperty(globalThis, "navigator", saved); else Reflect.deleteProperty(globalThis, "navigator"); }
};

describe("Agent Queue dialog", () => {
  it("shows queue counts and paused state", () => {
    const running = staticMarkup(createElement(QueueFootEntry, { snapshot: snapshot([task("run", "running"), task("next")]), onOpen: () => {} }));
    expect(running).toContain("1 running · 1 queued");
    const paused = staticMarkup(createElement(QueueFootEntry, { snapshot: { ...snapshot([task("next")]), settings: { ...DEFAULT_QUEUE_SETTINGS, paused: true } }, onOpen: () => {} }));
    expect(paused).toContain("Paused · 1 queued");
  });

  it("renders nothing while closed and groups queued tasks when open", () => {
    expect(staticMarkup(createElement(AgentQueueDialog, { open: false, snapshot: snapshot(), onClose: () => {}, onChange: () => {}, onOpenPane: () => {} }))).toBe("");
    const html = staticMarkup(createElement(AgentQueueDialog, { open: true, snapshot: snapshot([task("one"), task("two", "done")]), onClose: () => {}, onChange: () => {}, onOpenPane: () => {} }));
    expect(html).toContain("one");
    expect(html).toContain("Done");
  });

  it("keeps watching mode free of mutating controls", () => {
    const html = staticMarkup(createElement(AgentQueueDialog, { open: true, snapshot: snapshot([task("one")]), watching: true, onClose: () => {}, onChange: () => {}, onOpenPane: () => {} }));
    expect(html).not.toContain("Start now");
    expect(html).not.toContain("Remove");
  });
});
