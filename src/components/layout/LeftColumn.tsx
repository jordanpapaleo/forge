// Open left panel: a Voltron Dock of windows stacked top to bottom. The locked
// header (brand, New chat, Search) sits above Workspaces (the workspace tree
// with its chats). Settings lives in the panel footer (AppShell) and the rail.
import { Icon } from "@iconify/react";
import { Dock, IconButton, Nav, toolsFor } from "@jordanpapaleo/voltron-ui";
import { ask } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import type { FolderView } from "../../bindings/FolderView";
import type { WorkspaceView } from "../../bindings/WorkspaceView";
import { api } from "../../lib/api";
import { FORGE_LEFT_TOOLS, FORGE_TOOL_CONFIG, leftDock } from "../../store/dock";
import { reportError } from "../../store/toast";
import { useNavEntry, useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { ContextMenu } from "../menu/ContextMenu";
import { ChatRow } from "./ChatRow";

/** Stable empty list, so a workspace with no chats loaded doesn't re-render forever. */
const NO_CHATS: never[] = [];

export function basename(path: string) {
  return path.split("/").filter(Boolean).pop() ?? path;
}

export function folderCount(n: number) {
  return `${n} ${n === 1 ? "folder" : "folders"}`;
}

/** The workspace the user is in, or the first one. */
export function useCurrentWorkspaceId(): string | null {
  const entry = useNavEntry((e) => e);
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
  const chats = useWorkspacesStore((s) => s.chatsByWorkspace[workspace.id] ?? NO_CHATS);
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
          className="vt-nav-row min-w-0 flex-1 font-medium"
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
        <IconButton
          label={`New chat in ${workspace.name}`}
          size="sm"
          className="ml-0.5"
          onClick={newChat}
        >
          <Icon icon="uil:plus" className="h-4 w-4" aria-hidden="true" />
        </IconButton>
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

/** The locked header window: the app name, New chat and Search. */
export function LeftHeader() {
  const createChat = useWorkspacesStore((s) => s.createChat);
  const currentWorkspaceId = useCurrentWorkspaceId();
  return (
    <Nav label="Forge">
      <Nav.Header>
        <Nav.Title
          icon={
            <img
              src="/app-icon.png"
              alt=""
              width={24}
              height={24}
              className="h-6 w-6 shrink-0 rounded-md"
            />
          }
        >
          Forge
        </Nav.Title>
        <Nav.Row
          icon={<Icon icon="uil:plus" className="h-4 w-4" aria-hidden="true" />}
          trailing={<kbd className="text-[11px] text-muted">⌘N</kbd>}
          disabled={!currentWorkspaceId}
          onClick={() =>
            currentWorkspaceId &&
            createChat(currentWorkspaceId).catch((e) => reportError("Couldn't start a chat", e))
          }
        >
          New chat
        </Nav.Row>
        <Nav.Row
          icon={<Icon icon="uil:search" className="h-4 w-4" aria-hidden="true" />}
          trailing={<kbd className="text-[11px] text-muted">⌘K</kbd>}
          disabled
          title="Search arrives later"
        >
          Search
        </Nav.Row>
      </Nav.Header>
    </Nav>
  );
}

/** The Workspaces window: each workspace with its folders and chats. The window label names it. */
export function WorkspacesTool() {
  const workspaces = useWorkspacesStore((s) => s.workspaces);
  return (
    <Nav label="Workspaces">
      <Nav.Body>
        {workspaces.map((w) => (
          <WorkspaceNode key={w.id} workspace={w} />
        ))}
      </Nav.Body>
    </Nav>
  );
}

/** Window-header action: opens the New Workspace dialog. Folder-plus, not "+" (that adds a tool). */
function NewWorkspaceAction() {
  const setNewWorkspaceOpen = useUIStore((s) => s.setNewWorkspaceOpen);
  return (
    <IconButton label="New workspace" size="sm" onClick={() => setNewWorkspaceOpen(true)}>
      <Icon icon="uil:folder-plus" className="h-4 w-4" aria-hidden="true" />
    </IconButton>
  );
}

const LEFT_TOOLS = toolsFor("left", FORGE_LEFT_TOOLS, FORGE_TOOL_CONFIG);
const label = (id: string) => LEFT_TOOLS.find((t) => t.id === id)?.label ?? id;

export function LeftColumn() {
  return (
    <div className="flex h-full min-w-0 flex-col p-1">
      <Dock dock={leftDock} tools={LEFT_TOOLS} compact>
        {(tab) => (
          <Dock.Tab
            title={label(tab.tool)}
            actions={tab.tool === "header" ? undefined : <NewWorkspaceAction />}
          >
            {tab.tool === "header" ? <LeftHeader /> : <WorkspacesTool />}
          </Dock.Tab>
        )}
      </Dock>
    </div>
  );
}
