// Files (W11): every workspace folder as one tree, loaded a level at a time,
// with A/M markers, "this chat" dots, a read-only preview and a context menu.
import { Icon } from "@iconify/react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import type { ChangeStatus } from "../../bindings/ChangeStatus";
import type { Entry } from "../../bindings/Entry";
import type { FolderChangesView } from "../../bindings/FolderChangesView";
import type { FolderView } from "../../bindings/FolderView";
import type { Preview } from "../../bindings/Preview";
import type { WorkspaceView } from "../../bindings/WorkspaceView";
import { api } from "../../lib/api";
import { onRefresh } from "../../lib/scoped-query";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { basename } from "../layout/LeftColumn";
import { ContextMenu } from "../menu/ContextMenu";
import { useChatTouchedPaths } from "./ChangesTab";

const LETTER: Record<ChangeStatus, string> = {
  Added: "A",
  Untracked: "A",
  Modified: "M",
  Deleted: "D",
  Renamed: "R",
};

interface Selected {
  folderId: string;
  path: string;
}

interface TreeContext {
  folder: FolderView;
  /** Bumped when the workspace's files change; loaded folders re-list. */
  version: number;
  status: Map<string, ChangeStatus>;
  touched: Set<string>;
  selected: Selected | null;
  onSelect: (s: Selected) => void;
  onMenu: (e: React.MouseEvent, entry: Entry) => void;
}

function Node({ entry, depth, ctx }: { entry: Entry; depth: number; ctx: TreeContext }) {
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<Entry[] | null>(null);
  const status = ctx.status.get(entry.relPath);
  const touched = ctx.touched.has(`${ctx.folder.path}/${entry.relPath}`);
  const isSelected =
    ctx.selected?.folderId === ctx.folder.id && ctx.selected.path === entry.relPath;

  // Re-list an open folder when files change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run on refresh only
  useEffect(() => {
    if (!entry.isDir || !open) return;
    api
      .filesList(ctx.folder.id, entry.relPath)
      .then(setChildren)
      .catch(() => {});
  }, [ctx.version]);

  function toggle() {
    if (!entry.isDir) {
      ctx.onSelect({ folderId: ctx.folder.id, path: entry.relPath });
      return;
    }
    if (!open && children === null) {
      api
        .filesList(ctx.folder.id, entry.relPath)
        .then(setChildren)
        .catch((e) => reportError("Couldn't list the folder", e));
    }
    setOpen(!open);
  }

  return (
    <div>
      <button
        type="button"
        role="treeitem"
        aria-expanded={entry.isDir ? open : undefined}
        aria-selected={isSelected}
        onClick={toggle}
        onContextMenu={(e) => ctx.onMenu(e, entry)}
        style={{ paddingLeft: 8 + depth * 14 }}
        className={`flex w-full items-center gap-1.5 py-0.5 pr-2 text-left text-[12px] hover:bg-base-200 ${isSelected ? "bg-primary/15" : ""}`}
      >
        <Icon
          icon={entry.isDir ? (open ? "uil:angle-down" : "uil:angle-right") : "uil:file-alt"}
          className="h-3.5 w-3.5 shrink-0 text-muted"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">{entry.name}</span>
        {touched && (
          <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">this chat</span>
        )}
        {status && <span className="font-mono font-semibold text-warning">{LETTER[status]}</span>}
      </button>
      {open && children && (
        // biome-ignore lint/a11y/useSemanticElements: a tree's nested items are a role=group, not a form fieldset
        <div role="group">
          {children.map((c) => (
            <Node key={c.relPath} entry={c} depth={depth + 1} ctx={ctx} />
          ))}
        </div>
      )}
    </div>
  );
}

function Root({ folder, ctx }: { folder: FolderView; ctx: Omit<TreeContext, "folder"> }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: ctx.version re-lists on refresh
  useEffect(() => {
    api
      .filesList(folder.id, null)
      .then(setEntries)
      .catch((e) => reportError("Couldn't list the folder", e));
  }, [folder.id, ctx.version]);
  const parent = folder.path.slice(0, folder.path.length - basename(folder.path).length - 1);
  return (
    <div className="pb-2">
      <div className="flex items-baseline gap-2 px-2 py-1 text-[12px]">
        <span className="font-semibold">{basename(folder.path)}</span>
        <span className="truncate text-[11px] text-muted">{parent}</span>
      </div>
      {!folder.exists ? (
        <p className="px-3 text-[12px] text-warning">Folder missing</p>
      ) : (
        <div role="tree" aria-label={basename(folder.path)}>
          {(entries ?? []).map((e) => (
            <Node key={e.relPath} entry={e} depth={0} ctx={{ ...ctx, folder }} />
          ))}
        </div>
      )}
    </div>
  );
}

function PreviewPane({ selected }: { selected: Selected }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  useEffect(() => {
    let live = true;
    setPreview(null);
    api
      .filePreview(selected.folderId, selected.path)
      .then((p) => live && setPreview(p))
      .catch((e) => reportError("Couldn't preview the file", e));
    return () => {
      live = false;
    };
  }, [selected.folderId, selected.path]);
  return (
    <div className="max-h-[50%] min-h-[8rem] overflow-auto border-t border-subtle">
      <div className="sticky top-0 bg-base-100 px-3 py-1 font-mono text-[11px] text-muted">
        {selected.path}
      </div>
      {!preview ? (
        <p className="p-3 text-[12px] text-muted">Loading…</p>
      ) : preview.binary ? (
        <p className="p-3 text-[12px] text-muted">Binary file</p>
      ) : (
        <pre className="whitespace-pre p-3 font-mono text-[11.5px]">{preview.text}</pre>
      )}
      {preview?.truncated && (
        <p className="px-3 pb-3 text-[11px] text-muted">Showing the first 256 KB.</p>
      )}
    </div>
  );
}

export function FilesTab({
  workspace,
  changes,
}: {
  workspace: WorkspaceView;
  changes: FolderChangesView[] | null;
}) {
  const touched = useChatTouchedPaths();
  const [selected, setSelected] = useState<Selected | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(
    () =>
      onRefresh((id) => {
        if (id === workspace.id) setVersion((v) => v + 1);
      }),
    [workspace.id],
  );
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    folder: FolderView;
    entry: Entry;
  } | null>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {workspace.folders.map((folder) => {
          const status = new Map(
            (changes?.find((c) => c.folderId === folder.id)?.changes.files ?? []).map((f) => [
              f.path,
              f.status,
            ]),
          );
          return (
            <Root
              key={folder.id}
              folder={folder}
              ctx={{
                version,
                status,
                touched,
                selected,
                onSelect: setSelected,
                onMenu: (e, entry) => {
                  e.preventDefault();
                  setMenu({ x: e.clientX, y: e.clientY, folder, entry });
                },
              }}
            />
          );
        })}
        <button
          type="button"
          className="mx-2 mt-1 flex items-center gap-1 text-[12px] text-primary hover:underline"
          onClick={() => useUIStore.getState().editWorkspace(workspace.id)}
        >
          <Icon icon="uil:folder-plus" className="h-4 w-4" aria-hidden="true" />
          Add folder to workspace
        </button>
      </div>
      {selected && <PreviewPane selected={selected} />}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            {
              kind: "action",
              label: "Open in VS Code",
              onClick: () =>
                api
                  .fileOpenInVscode(menu.folder.id, menu.entry.relPath)
                  .catch((e) => reportError("Couldn't open VS Code", e)),
            },
            {
              kind: "action",
              label: "Reveal in Finder",
              onClick: () =>
                revealItemInDir(`${menu.folder.path}/${menu.entry.relPath}`).catch((e) =>
                  reportError("Couldn't reveal the file", e),
                ),
            },
            {
              kind: "action",
              label: "Copy path",
              onClick: () =>
                navigator.clipboard
                  .writeText(`${menu.folder.path}/${menu.entry.relPath}`)
                  .catch((e) => reportError("Couldn't copy the path", e)),
            },
          ]}
        />
      )}
    </div>
  );
}
