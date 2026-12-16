// The main area: a Voltron Dock per workspace, like the side panels. Its
// pinned first tab is the current view (the chat selected on the left, or the
// workspace or Home screen); "+" adds a Terminal in the workspace's folder.
// Only the current workspace's dock renders, so a workspace's saved terminals
// start when it is shown.
import {
  Dock,
  type DockTool,
  groupIds,
  type ToolDefinition,
  toolsFor,
  useDock,
} from "@jordanpapaleo/voltron-ui";
import { terminalTool } from "@jordanpapaleo/voltron-ui/terminal";
import { type ReactNode, useEffect, useMemo } from "react";
import { forgeTerminalBackend } from "../../lib/terminal";
import { CURRENT_TAB, centerDockFor, showCurrentView } from "../../store/center";
import { FORGE_TOOL_CONFIG } from "../../store/dock";
import { NO_WORKSPACE } from "../../store/panel";
import { reportError } from "../../store/toast";
import { useNavEntry } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";

const CURRENT_TOOL: DockTool = { id: CURRENT_TAB.tool, label: "Chat", pinned: true };

export function CenterDock({ title, children }: { title: string; children: ReactNode }) {
  const entry = useNavEntry((e) => e);
  const workspaceId = entry.view === "home" ? null : entry.workspaceId;
  const workspaceKey = workspaceId ?? NO_WORKSPACE;
  const cwd = useWorkspacesStore(
    (s) => s.workspaces.find((w) => w.id === workspaceId)?.folders[0]?.path,
  );
  const dock = centerDockFor(workspaceKey);
  const state = useDock(dock);
  // Back/forward (and any other move) shows where you went.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on every move
  useEffect(() => showCurrentView(), [entry]);

  const tools = useMemo<(DockTool | ToolDefinition)[]>(
    () =>
      toolsFor(
        "center",
        [
          CURRENT_TOOL,
          terminalTool({
            backend: forgeTerminalBackend,
            scope: workspaceKey,
            cwd,
            onError: reportError,
          }),
        ],
        FORGE_TOOL_CONFIG,
      ),
    [workspaceKey, cwd],
  );

  return (
    <Dock
      key={workspaceKey}
      dock={dock}
      tools={tools}
      // The grip only moves a window beside another one.
      controls={{ grip: groupIds(state).length > 1 }}
    >
      {() => <Dock.Tab title={title}>{children}</Dock.Tab>}
    </Dock>
  );
}
