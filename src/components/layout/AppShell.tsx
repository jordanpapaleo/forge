// Workspace frame, composed from Voltron UI: toolbar on top, a resizable left
// column (or its icon rail when closed), the main area, and the per-workspace
// right panel. Side panels close only when the user closes them; a narrow
// window clamps them instead.
import {
  AppFrame,
  Main,
  Pane,
  PaneWorkspace,
  SettingsButton,
  SidePanel,
  usePanelLayout,
} from "@jordanpapaleo/voltron-ui";
import { type ReactNode, useState } from "react";
import { forgeLayout, forgePanes, RIGHT_BOUNDS } from "../../store/layout";
import { useCurrentPanel, usePanelStore } from "../../store/panel";
import { useNavEntry, useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { AppToolbar } from "./AppToolbar";
import { IconRail } from "./IconRail";
import { LeftColumn } from "./LeftColumn";
import { RightPanel } from "./RightPanel";

/** The main pane's title and context: the chat, or the workspace, or Home. */
function useMainPaneTitle(): { title: string; context?: string } {
  const entry = useNavEntry((e) => e);
  const workspaces = useWorkspacesStore((s) => s.workspaces);
  const chats = useWorkspacesStore((s) => s.chatsByWorkspace);
  if (entry.view === "home") return { title: "Home" };
  const workspace = workspaces.find((w) => w.id === entry.workspaceId)?.name;
  if (entry.view === "chat") {
    const chat = chats[entry.workspaceId]?.find((c) => c.id === entry.chatId)?.title;
    return { title: chat ?? "Chat", context: workspace };
  }
  return { title: workspace ?? "Workspace" };
}

export function AppShell({
  children,
  toolbarTrailing,
}: {
  children: ReactNode;
  toolbarTrailing?: ReactNode;
}) {
  const layout = usePanelLayout(forgeLayout);
  const pane = useMainPaneTitle();
  const openSettings = useUIStore((s) => s.openSettings);
  const { open: rightOpen, width: rightWidth, workspaceKey } = useCurrentPanel();
  // Once the right panel has been open, it stays mounted (see SidePanel below).
  const [rightOpened, setRightOpened] = useState(rightOpen);
  if (rightOpen && !rightOpened) setRightOpened(true);
  return (
    <AppFrame>
      <AppToolbar trailing={toolbarTrailing} />
      <AppFrame.Body>
        <SidePanel
          {...layout.panel("left")}
          collapsed={<IconRail />}
          footer={<SettingsButton title="Settings (⌘,)" onClick={openSettings} />}
        >
          <LeftColumn />
        </SidePanel>
        <Main className="p-1">
          <PaneWorkspace layout={forgePanes} controls="none">
            {() => (
              <Pane title={pane.title} context={pane.context}>
                {children}
              </Pane>
            )}
          </PaneWorkspace>
        </Main>
        <SidePanel
          side="right"
          open={rightOpen}
          // Mounted on first open (nothing in it runs before), then kept while
          // closed, so the Editor keeps unsaved edits.
          keepMounted={rightOpened}
          width={rightWidth}
          bounds={RIGHT_BOUNDS}
          onResize={(width) => usePanelStore.getState().setWidth(workspaceKey, width)}
        >
          <RightPanel />
        </SidePanel>
      </AppFrame.Body>
    </AppFrame>
  );
}
