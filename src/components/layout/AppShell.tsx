// Workspace frame, composed from Voltron UI: toolbar on top, a resizable left
// column (or its icon rail when closed), the main area, and the per-workspace
// right panel. Below 900px both side panels hide.
import { AppFrame, Main, SidePanel, usePanelLayout } from "@jordanpapaleo/voltron-ui";
import type { ReactNode } from "react";
import { forgeLayout, RIGHT_BOUNDS } from "../../store/layout";
import { useCurrentPanel, usePanelStore } from "../../store/panel";
import { AppToolbar } from "./AppToolbar";
import { IconRail } from "./IconRail";
import { LeftColumn } from "./LeftColumn";
import { RightPanel } from "./RightPanel";

export const NARROW_WIDTH = 900;

export function AppShell({
  children,
  toolbarTrailing,
}: {
  children: ReactNode;
  toolbarTrailing?: ReactNode;
}) {
  const layout = usePanelLayout(forgeLayout);
  const { open: rightOpen, width: rightWidth, workspaceKey } = useCurrentPanel();
  return (
    <AppFrame collapseBelow={NARROW_WIDTH}>
      <AppToolbar trailing={toolbarTrailing} />
      <AppFrame.Body>
        <SidePanel {...layout.panel("left")} collapsed={<IconRail />}>
          <LeftColumn />
        </SidePanel>
        <Main>{children}</Main>
        <SidePanel
          side="right"
          open={rightOpen}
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
