/**
 * The side panels' Docks. The right panel has one per workspace (saved as
 * `forge.dock.<workspace>`); a workspace's first dock starts with the tab its
 * old panel had open. The left panel has one, shared by every workspace: a
 * locked Forge header above Workspaces, stacked top to bottom.
 */
import {
  createDock,
  type DockStore,
  type DockTool,
  emptyDock,
  openTab,
  stackLayout,
  type ToolConfig,
} from "@jordanpapaleo/voltron-ui";
import { usePanelStore } from "./panel";

/**
 * The left panel's tools: the locked header (brand, New chat, Search) and the
 * workspace tree with its chats and the Settings gear.
 */
export const FORGE_LEFT_TOOLS: DockTool[] = [
  { id: "header", label: "Forge", locked: true },
  { id: "workspaces", label: "Workspaces" },
];

/**
 * Which tools may go in which region, in "+" order. Every right-panel tool is
 * Voltron's (Chat, To do, Terminal, Files, Editor, Usage, Changes, PR). The
 * center holds the current view (pinned, see ./center) and Terminal.
 */
export const FORGE_TOOL_CONFIG: ToolConfig = {
  left: ["header", "workspaces"],
  center: ["current", "terminal"],
  right: ["chat", "todo", "terminal", "files", "editor", "usage", "changes", "pr"],
};

/** Closes every unlocked tab of a tool the region no longer offers. */
function dropUnoffered(dock: DockStore, offered: string[]) {
  for (const group of Object.values(dock.getState().groups)) {
    for (const tab of group.tabs) if (!offered.includes(tab.tool)) dock.closeTab(tab.id);
  }
}

export const LEFT_DOCK_KEY = "forge.leftDock";
const LEFT_HEADER = { id: "header", tool: "header" };

/** The left Dock, loaded from storage (the default stack when nothing is saved). */
export function createLeftDock(): DockStore {
  const dock = createDock({
    storageKey: LEFT_DOCK_KEY,
    // The header fits its three rows; Workspaces gets the rest.
    initial: stackLayout([LEFT_HEADER, { id: "workspaces", tool: "workspaces" }], [1, 5]),
    locked: [LEFT_HEADER],
  });
  dropUnoffered(dock, FORGE_TOOL_CONFIG.left ?? []);
  return dock;
}

export const leftDock = createLeftDock();

/** Created docks by workspace key (cleared by tests). */
export const forgeDocks = new Map<string, DockStore>();

export function dockFor(workspaceKey: string): DockStore {
  let dock = forgeDocks.get(workspaceKey);
  if (!dock) {
    const tool = usePanelStore.getState().forWorkspace(workspaceKey).tab;
    dock = createDock({
      storageKey: `forge.dock.${workspaceKey}`,
      initial: openTab(emptyDock("main"), { id: `${tool}-1`, tool }),
    });
    // Docks saved when the panel also had Dev server, Agent and Browser tools.
    dropUnoffered(dock, FORGE_TOOL_CONFIG.right ?? []);
    forgeDocks.set(workspaceKey, dock);
  }
  return dock;
}

/** The tool shown in the dock's active group, if any. */
export function activeTool(dock: DockStore): string | null {
  const { layout, groups } = dock.getState();
  const group = groups[layout.activeId];
  return group?.tabs.find((t) => t.id === group.activeTabId)?.tool ?? null;
}
