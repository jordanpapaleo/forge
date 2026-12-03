// Open left panel: brand, New chat / Search, the workspace tree, and the footer.
import { Icon } from "@iconify/react";
import { ask } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import type { FolderView } from "../../bindings/FolderView";
import type { WorkspaceView } from "../../bindings/WorkspaceView";
import { api } from "../../lib/api";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { ContextMenu } from "../menu/ContextMenu";
import { ChatRow } from "./ChatRow";
import { AnvilMark } from "./PanelIcons";

export function basename(path: string) {
  return path.split("/").filter(Boolean).pop() ?? path;
}

export function folderCount(n: number) {
  return `${n} ${n === 1 ? "folder" : "folders"}`;
}

/** The workspace the user is in, or the first one. */
export function useCurrentWorkspaceId(): string | null {
  const entry = useUIStore((s) => s.history[s.index]);
  const first = useWorkspacesStore((s) => s.workspaces[0]?.id ?? null);
  return entry.view === "home" ? first : entry.workspaceId;
}

function FolderChip({ folder, onlyFolder }: { folder: FolderView; onlyFolder: boolean }) {
  const setFolderReadOnly = useWorkspacesStore((s) => s.setFolderReadOnly);
  const removeFolder = useWorkspacesStore((s) => s.removeFolder);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const title = !folder.exists
    ? `Folder missing: ${folder.path}`
    : folder.readOnly
      ? `${folder.path} (read-only)`
      : folder.path;
  const onError = (what: string) => (e: unknown) => reportError(what, e);
  return (
    <>
      <button
        type="button"
        title={title}
        aria-haspopup="menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.left, y: r.bottom + 2 });
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        className={`flex cursor-default items-center gap-1 rounded bg-base-200 px-1.5 py-0.5 text-[11px] ${folder.exists ? "text-muted" : "text-warning"}`}
      >
        <Icon
          icon={
            !folder.exists
              ? "uil:exclamation-triangle"
              : folder.readOnly
                ? "uil:lock"
                : "uil:folder"
          }
          className="h-3 w-3"
          aria-hidden="true"
        />
        <span>{basename(folder.path)}</span>
      </button>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            {
              kind: "action",
              label: "Reveal in Finder",
              disabled: !folder.exists,
              onClick: () =>
                revealItemInDir(folder.path).catch(onError("Couldn't reveal the folder")),
            },
            {
              kind: "action",
              label: folder.readOnly ? "Make writable" : "Make read-only",
              onClick: () =>
                setFolderReadOnly(folder.id, !folder.readOnly).catch(
                  onError("Couldn't change the folder"),
                ),
            },
            { kind: "separator" },
            {
              kind: "action",
              label: "Remove from workspace",
              danger: true,
              disabled: onlyFolder,
              onClick: () => removeFolder(folder.id).catch(onError("Couldn't remove the folder")),
            },
          ]}
        />
      )}
    </>
  );
}

function WorkspaceNode({ workspace }: { workspace: WorkspaceView }) {
  const expanded = useWorkspacesStore((s) => !!s.expanded[workspace.id]);
  const chats = useWorkspacesStore((s) => s.chatsByWorkspace[workspace.id] ?? []);
  const toggle = useWorkspacesStore((s) => s.toggleExpanded);
  const deleteWorkspace = useWorkspacesStore((s) => s.deleteWorkspace);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const running = chats.some((c) => c.status === "running");
  const onError = (what: string) => (e: unknown) => reportError(what, e);
  const newChat = () => {
    // Show the new chat under its workspace.
    useWorkspacesStore.setState((s) => ({ expanded: { ...s.expanded, [workspace.id]: true } }));
    useWorkspacesStore.getState().createChat(workspace.id).catch(onError("Couldn't start a chat"));
  };
  return (
    <div>
      <div className="group flex items-center">
        <button
          type="button"
          className="nav-row min-w-0 flex-1 font-medium"
          aria-expanded={expanded}
          onClick={() => toggle(workspace.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu({ x: e.clientX, y: e.clientY });
          }}
        >
          <Icon
            icon={expanded ? "uil:angle-down" : "uil:angle-right"}
            className="h-4 w-4 shrink-0 text-muted"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
          {running && !expanded && (
            <span aria-hidden="true" className="loading loading-spinner h-3 w-3 text-primary" />
          )}
          <span className="shrink-0 text-[11px] font-normal text-muted">
            {folderCount(workspace.folders.length)}
          </span>
        </button>
        <button
          type="button"
          aria-label={`New chat in ${workspace.name}`}
          title={`New chat in ${workspace.name}`}
          className="workspace-toolbar-button ml-0.5 h-6 w-6 shrink-0"
          onClick={newChat}
        >
          <Icon icon="uil:plus" className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { kind: "action", label: "New chat", onClick: newChat },
            {
              kind: "action",
              label: "Edit workspace…",
              onClick: () => useUIStore.getState().editWorkspace(workspace.id),
            },
            {
              kind: "action",
              label: "Open in VS Code",
              onClick: () =>
                api.workspaceOpenInVscode(workspace.id).catch(onError("Couldn't open VS Code")),
            },
            { kind: "separator" },
            {
              kind: "action",
              label: "Delete workspace…",
              danger: true,
              onClick: async () => {
                const ok = await ask(
                  `Delete “${workspace.name}” and its chats from Forge? The files are not touched.`,
                  { title: "Delete workspace", kind: "warning" },
                );
                if (ok)
                  deleteWorkspace(workspace.id).catch(onError("Couldn't delete the workspace"));
              },
            },
          ]}
        />
      )}
      {expanded && (
        <div className="ml-5 flex flex-col gap-0.5 pb-1">
          <div className="flex flex-wrap gap-1 px-2 py-1">
            {workspace.folders.map((f) => (
              <FolderChip key={f.id} folder={f} onlyFolder={workspace.folders.length === 1} />
            ))}
          </div>
          {chats.map((c) => (
            <ChatRow key={c.id} chat={c} />
          ))}
        </div>
      )}
    </div>
  );
}

export function LeftColumn() {
  const workspaces = useWorkspacesStore((s) => s.workspaces);
  const createChat = useWorkspacesStore((s) => s.createChat);
  const currentWorkspaceId = useCurrentWorkspaceId();
  const openSettings = useUIStore((s) => s.openSettings);
  const setNewWorkspaceOpen = useUIStore((s) => s.setNewWorkspaceOpen);
  return (
    <nav aria-label="Workspaces" className="flex h-full flex-col bg-base-200/40">
      <div className="flex flex-col gap-0.5 p-2">
        <div className="flex items-center gap-2 px-2 py-2 font-semibold">
          <AnvilMark />
          Forge
        </div>
        <button
          type="button"
          className="nav-row"
          disabled={!currentWorkspaceId}
          onClick={() =>
            currentWorkspaceId &&
            createChat(currentWorkspaceId).catch((e) => reportError("Couldn't start a chat", e))
          }
        >
          <Icon icon="uil:plus" className="h-4 w-4" aria-hidden="true" />
          <span className="flex-1">New chat</span>
          <kbd className="text-[11px] text-muted">⌘N</kbd>
        </button>
        <button type="button" className="nav-row" disabled title="Search arrives later">
          <Icon icon="uil:search" className="h-4 w-4" aria-hidden="true" />
          <span className="flex-1">Search</span>
          <kbd className="text-[11px] text-muted">⌘K</kbd>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        <div className="flex items-center justify-between px-2 pb-1 pt-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Workspaces</p>
          <button
            type="button"
            className="workspace-toolbar-button h-6 w-6"
            aria-label="New workspace"
            title="New workspace"
            onClick={() => setNewWorkspaceOpen(true)}
          >
            <Icon icon="uil:plus" className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {workspaces.map((w) => (
          <WorkspaceNode key={w.id} workspace={w} />
        ))}
      </div>
      <div className="flex items-center justify-end border-t border-subtle p-2">
        <button
          type="button"
          className="workspace-toolbar-button"
          aria-label="Settings"
          title="Settings (⌘,)"
          onClick={openSettings}
        >
          <Icon icon="uil:setting" className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
