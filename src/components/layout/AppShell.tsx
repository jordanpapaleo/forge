// Workspace frame, matching Helm's and Judgement's AppShell: toolbar on top, a
// resizable left column (or its icon rail when closed), the main area, and a
// toggleable right panel. Below 900px both side panels hide.
import { type ReactNode, useState } from "react";
import { useWindowWidth } from "../../hooks/useWindowWidth";
import { LEFT_BOUNDS, RIGHT_BOUNDS, useLayoutStore } from "../../store/layout";
import { useCurrentPanel, usePanelStore } from "../../store/panel";
import { AppToolbar } from "./AppToolbar";
import { IconRail } from "./IconRail";
import { LeftColumn } from "./LeftColumn";
import { PanelSeparator } from "./PanelSeparator";
import { RightPanel } from "./RightPanel";

export const NARROW_WIDTH = 900;

export function AppShell({
  children,
  toolbarTrailing,
}: {
  children: ReactNode;
  toolbarTrailing?: ReactNode;
}) {
  const { leftOpen, leftWidth, resizeLeft } = useLayoutStore();
  const { open: rightOpen, width: rightWidth, workspaceKey } = useCurrentPanel();
  const resizeRight = (w: number) => usePanelStore.getState().setWidth(workspaceKey, w);
  const [leftPreview, setLeftPreview] = useState<number | null>(null);
  const [rightPreview, setRightPreview] = useState<number | null>(null);
  const narrow = useWindowWidth() < NARROW_WIDTH;
  const left = leftPreview ?? leftWidth;
  const right = rightPreview ?? rightWidth;
  return (
    <div className="flex h-screen min-w-0 flex-col overflow-hidden bg-base-100 text-base-content">
      <AppToolbar trailing={toolbarTrailing} />
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {!narrow &&
          (leftOpen ? (
            <>
              <div style={{ width: left }} className="min-h-0 shrink-0">
                <LeftColumn />
              </div>
              <PanelSeparator
                label="Resize left panel"
                width={left}
                bounds={LEFT_BOUNDS}
                onPreview={setLeftPreview}
                onCommit={resizeLeft}
              />
            </>
          ) : (
            <IconRail />
          ))}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">{children}</main>
        {!narrow && rightOpen && (
          <>
            <PanelSeparator
              label="Resize right panel"
              width={right}
              bounds={RIGHT_BOUNDS}
              direction={-1}
              onPreview={setRightPreview}
              onCommit={resizeRight}
            />
            <div style={{ width: right }} className="min-h-0 shrink-0">
              <RightPanel />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
