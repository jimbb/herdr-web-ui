import { describe, expect, it } from "bun:test";
import { Forward, Link, Search } from "lucide-react";
import { buildModeMoreItems, buildModeThreadItems, canCloseInboxThread, canContinueInboxThread } from "./inboxThreadClose.ts";

describe("inbox thread close", () => {
  it("only offers close for a connected unlocked driving thread", () => {
    const base = { inMode: true, inboxShown: false, guideShown: false, watching: false, machineConnected: true, paneLocked: false, hasPane: true };
    expect(canCloseInboxThread(base)).toBe(true);
    for (const change of [{ watching: true }, { machineConnected: false }, { paneLocked: true }, { inboxShown: true }, { hasPane: false }]) expect(canCloseInboxThread({ ...base, ...change })).toBe(false);
  });

  it("keeps Close pane at the end of thread menus and omits it from the list", () => {
    const thread = buildModeThreadItems([{ id: "copy", label: "Copy link", icon: Link, run: () => {} }], { label: "Close pane", run: () => {} });
    expect(thread.map((item) => item.id)).toEqual(["copy", "close"]);
    expect(thread.at(-1)?.danger).toBe(true);
    const menu = buildModeMoreItems({ inboxWide: false, inboxShown: false, hasPane: true }, { palette: [{ id: "palette", label: "Search", icon: Search, run: () => {} }], lead: [], thread, end: [], app: [] });
    expect(menu.map((item) => item.id)).toContain("close");
    expect(buildModeMoreItems({ inboxWide: false, inboxShown: true, hasPane: true }, { palette: [], lead: [], thread, end: [], app: [] }).map((item) => item.id)).not.toContain("close");
  });

  it("only offers Continue in… for a connected driving thread with continues, a supported agent, and another installed target", () => {
    const offers = {
      continues: true,
      agents: [
        { kind: "claude", label: "Claude Code", installed: true },
        { kind: "codex", label: "Codex", installed: true },
        { kind: "gemini", label: "Gemini CLI", installed: false },
      ],
    };
    const base = {
      inMode: true,
      inboxShown: false,
      guideShown: false,
      watching: false,
      machineConnected: true,
      offers,
      agent: "claude",
    };
    expect(canContinueInboxThread(base)).toBe(true);
    for (const change of [
      { inMode: false },
      { inboxShown: true },
      { guideShown: true },
      { watching: true },
      { machineConnected: false },
      { offers: undefined },
      { offers: { agents: offers.agents } },
      { offers: { ...offers, agents: [{ kind: "claude", label: "Claude Code", installed: true }, { kind: "gemini", label: "Gemini CLI", installed: false }] } },
      { agent: null },
      { agent: "gjc" },
    ]) {
      expect(canContinueInboxThread({ ...base, ...change })).toBe(false);
    }
  });

  it("includes Continue in… in the thread More menu on phone and wide layouts and omits it on the inbox list", () => {
    const thread = buildModeThreadItems([
      { id: "copy", label: "Copy link", icon: Link, run: () => {} },
      { id: "continue-in", label: "Continue in…", icon: Forward, run: () => {} },
    ], { label: "Close pane", run: () => {} });
    expect(thread.map((item) => item.id)).toEqual(["copy", "continue-in", "close"]);
    const sections = { palette: [{ id: "palette", label: "Search", icon: Search, run: () => {} }], lead: [{ id: "exit", label: "Back", icon: Search, run: () => {} }], thread, end: [], app: [] };
    expect(buildModeMoreItems({ inboxWide: false, inboxShown: false, hasPane: true }, sections).map((item) => item.id)).toContain("continue-in");
    expect(buildModeMoreItems({ inboxWide: true, inboxShown: false, hasPane: true }, sections).map((item) => item.id)).toContain("continue-in");
    expect(buildModeMoreItems({ inboxWide: false, inboxShown: true, hasPane: true }, sections).map((item) => item.id)).not.toContain("continue-in");
    expect(buildModeMoreItems({ inboxWide: true, inboxShown: false, hasPane: false }, sections).map((item) => item.id)).not.toContain("continue-in");
  });
});
