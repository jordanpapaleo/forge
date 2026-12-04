/**
 * The main (center) area's Dock, one per workspace (saved as
 * `forge.center.<workspace>`, apart from the right panel's `forge.dock.*`).
 * Its first tab is the current view: the chat selected on the left (or the
 * workspace or Home screen). That tab is pinned: it can't be closed, and a
 * saved dock without it gets it back. "+" adds Terminal beside it.
 */
import {
  createDock,
  type DockStore,
  type DockTab,
  emptyDock,
  openTab,
} from "@jordanpapaleo/voltron-ui";
import { FORGE_TOOL_CONFIG } from "./dock";
import { NO_WORKSPACE } from "./panel";
import { nav } from "./ui";

export const CENTER_DOCK_PREFIX = "forge.center.";
/** The current view's tab (tool "current"). */
export const CURRENT_TAB: DockTab = { id: "current", tool: "current" };

/** Created center docks by workspace key (cleared by tests). */
export const centerDocks = new Map<string, DockStore>();

export function centerDockFor(workspaceKey: string): DockStore {
  let dock = centerDocks.get(workspaceKey);
  if (!dock) {
    const created = createDock({
      storageKey: `${CENTER_DOCK_PREFIX}${workspaceKey}`,
      initial: openTab(emptyDock("main"), CURRENT_TAB),
      pinned: [CURRENT_TAB],
    });
    // Saved tabs of tools the center doesn't offer are dropped.
    const offered = FORGE_TOOL_CONFIG.center ?? [];
    for (const group of Object.values(created.getState().groups)) {
      for (const tab of group.tabs) if (!offered.includes(tab.tool)) created.closeTab(tab.id);
    }
    dock = created;
    centerDocks.set(workspaceKey, dock);
  }
  return dock;
}

/** Brings the current view's tab to the front of the current workspace's center. */
export function showCurrentView() {
  const entry = nav.getState().current;
  const key = entry.view === "home" ? NO_WORKSPACE : entry.workspaceId;
  const dock = centerDockFor(key);
  const tab = Object.values(dock.getState().groups)
    .flatMap((g) => g.tabs)
    .find((t) => t.tool === CURRENT_TAB.tool);
  if (tab) dock.activateTab(tab.id);
}
