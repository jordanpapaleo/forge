// Closed left panel: the 52px icon rail with workspace tiles and their flyouts.
import { Icon } from "@iconify/react";
import type { WorkspaceView } from "../../bindings/WorkspaceView";
import { useLayoutStore } from "../../store/layout";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { ChatRow } from "./ChatRow";
import { basename, folderCount, useCurrentWorkspaceId } from "./LeftColumn";

export function monogram(name: string) {
  const letters = name.replace(/[^a-z0-9]/gi, "");
  return (letters.slice(0, 2) || "?").toUpperCase();
}

function RailFlyout({ workspace }: { workspace: WorkspaceView }) {
  const chats = useWorkspacesStore((s) => s.chatsByWorkspace[workspace.id] ?? []);
  const createChat = useWorkspacesStore((s) => s.createChat);
  const closeFlyout = useUIStore((s) => s.closeFlyout);
  return (
    <div
      role="dialog"
      aria-label={workspace.name}
      className="absolute left-[56px] top-2 z-30 flex w-72 flex-col gap-1 rounded-lg border border-subtle bg-base-100 p-2 shadow-xl"
    >
      <div className="flex items-center justify-between px-2 pt-1">
        <div>
          <div className="font-semibold">{workspace.name}</div>
          <div className="text-[11px] text-muted">{folderCount(workspace.folders.length)}</div>
        </div>
        <button
          type="button"
          className="workspace-toolbar-button h-6 w-6"
          aria-label="Close"
          onClick={closeFlyout}
        >
          <Icon icon="uil:times" className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="flex flex-wrap gap-1 px-2">
        {workspace.folders.map((f) => (
          <span key={f.id} className="rounded bg-base-200 px-1.5 py-0.5 text-[11px] text-muted">
            {basename(f.path)}
          </span>
        ))}
      </div>
      <div className="flex flex-col gap-0.5">
        {chats.map((c) => (
          <ChatRow key={c.id} chat={c} onOpen={closeFlyout} />
        ))}
      </div>
      <button
        type="button"
        className="nav-row text-muted"
        onClick={() => {
          closeFlyout();
          createChat(workspace.id).catch((e) => reportError("Couldn't start a chat", e));
        }}
      >
        <Icon icon="uil:plus" className="h-4 w-4" aria-hidden="true" />
        New chat in {workspace.name}
      </button>
    </div>
  );
}

export function IconRail() {
  const workspaces = useWorkspacesStore((s) => s.workspaces);
  const chats = useWorkspacesStore((s) => s.chatsByWorkspace);
  const createChat = useWorkspacesStore((s) => s.createChat);
  const currentId = useCurrentWorkspaceId();
  const flyoutId = useUIStore((s) => s.flyoutWorkspaceId);
  const toggleFlyout = useUIStore((s) => s.toggleFlyout);
  const closeFlyout = useUIStore((s) => s.closeFlyout);
  const openSettings = useUIStore((s) => s.openSettings);
  const setNewWorkspaceOpen = useUIStore((s) => s.setNewWorkspaceOpen);
  const toggleLeft = useLayoutStore((s) => s.toggleLeft);
  const flyout = workspaces.find((w) => w.id === flyoutId);
  return (
    <nav
      aria-label="Workspace rail"
      className="relative flex w-[52px] shrink-0 flex-col items-center gap-1 border-r border-subtle py-2"
    >
      <button
        type="button"
        className="workspace-toolbar-button"
        title="New chat (⌘N)"
        aria-label="New chat"
        disabled={!currentId}
        onClick={() =>
          currentId && createChat(currentId).catch((e) => reportError("Couldn't start a chat", e))
        }
      >
        <Icon icon="uil:plus" className="h-5 w-5" aria-hidden="true" />
      </button>
      <div aria-hidden="true" className="my-1 h-px w-6 bg-base-300" />
      {workspaces.map((w) => {
        const running = (chats[w.id] ?? []).some((c) => c.status === "running");
        return (
          <button
            key={w.id}
            type="button"
            title={`${w.name} · ${folderCount(w.folders.length)}`}
            aria-label={w.name}
            aria-expanded={flyoutId === w.id}
            aria-current={currentId === w.id ? "true" : undefined}
            onClick={() => toggleFlyout(w.id)}
            className="relative flex h-9 w-9 items-center justify-center rounded-lg bg-base-200 text-[12px] font-semibold hover:bg-base-300"
          >
            {currentId === w.id && (
              <span aria-hidden="true" className="absolute -left-2 h-5 w-1 rounded-r bg-primary" />
            )}
            {monogram(w.name)}
            {running && (
              <span
                aria-hidden="true"
                className="loading loading-spinner absolute -right-1 -top-1 h-3 w-3 text-primary"
              />
            )}
          </button>
        );
      })}
      <button
        type="button"
        className="flex h-9 w-9 items-center justify-center rounded-lg border border-dashed border-base-300 text-muted"
        aria-label="New workspace"
        title="New workspace"
        onClick={() => setNewWorkspaceOpen(true)}
      >
        <Icon icon="uil:plus" className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="flex-1" />
      <button
        type="button"
        className="workspace-toolbar-button"
        aria-label="Expand left panel"
        title="Expand"
        onClick={() => {
          closeFlyout();
          toggleLeft();
        }}
      >
        <Icon icon="uil:angle-double-right" className="h-5 w-5" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="workspace-toolbar-button"
        aria-label="Settings"
        title="Settings (⌘,)"
        onClick={openSettings}
      >
        <Icon icon="uil:setting" className="h-5 w-5" aria-hidden="true" />
      </button>
      {flyout && <RailFlyout workspace={flyout} />}
    </nav>
  );
}
