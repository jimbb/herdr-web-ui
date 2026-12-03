import { describe, expect, it } from "bun:test";
import { Link, Search } from "lucide-react";
import { buildModeMoreItems, buildModeThreadItems, canCloseInboxThread } from "./inboxThreadClose.ts";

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
});
