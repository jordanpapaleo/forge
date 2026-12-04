/**
 * The right panel's Dock, one per workspace (saved as `forge.dock.<workspace>`).
 * A workspace's first dock starts with the tab its old panel had open.
 */
import {
  createDock,
  type DockStore,
  type DockTool,
  emptyDock,
  openTab,
  type ToolConfig,
} from "@jordanpapaleo/voltron-ui";
import { usePanelStore } from "./panel";

/**
 * Forge's own tools. The right panel adds Voltron's Chat, Terminal, Files,
 * Usage, Changes and PR.
 */
export const FORGE_TOOLS: DockTool[] = [{ id: "todo", label: "To do" }];

/** Which tools may go in which region, in "+" order. */
export const FORGE_TOOL_CONFIG: ToolConfig = {
  right: ["chat", "todo", "terminal", "files", "usage", "changes", "pr"],
};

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
    const offered = FORGE_TOOL_CONFIG.right ?? [];
    for (const group of Object.values(dock.getState().groups)) {
      for (const tab of group.tabs) if (!offered.includes(tab.tool)) dock.closeTab(tab.id);
    }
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
