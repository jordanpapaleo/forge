// Create or edit a workspace: a name and one or more folders (W4.1). The full
// first-run stepper (W2) reuses these fields later.
import { Icon } from "@iconify/react";
import { useModelOptions } from "@jordanpapaleo/voltron-ui/chat";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { api } from "../../lib/api";
import { chatBackend } from "../../store/chats";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { basename } from "../layout/LeftColumn";
import { MenuButton } from "../menu/MenuButton";

interface DraftFolder {
  path: string;
  readOnly: boolean;
}

interface DraftNotes {
  path: string;
  helm: boolean;
  /** The Helm project's name, when the folder has one. */
  helmName: string | null;
}

export function NewWorkspaceDialog() {
  const close = () => useUIStore.getState().closeWorkspaceDialog();
  const editingId = useUIStore((s) => s.editingWorkspaceId);
  const editing = useWorkspacesStore((s) => s.workspaces.find((w) => w.id === editingId));
  const createWorkspace = useWorkspacesStore((s) => s.createWorkspace);
  const updateWorkspace = useWorkspacesStore((s) => s.updateWorkspace);
  const [name, setName] = useState(editing?.name ?? "");
  const [folders, setFolders] = useState<DraftFolder[]>(
    editing?.folders.map((f) => ({ path: f.path, readOnly: f.readOnly })) ?? [],
  );
  const [requireSigned, setRequireSigned] = useState(editing?.requireSigned ?? false);
  const [modelOverride, setModelOverride] = useState(editing?.modelOverride ?? "");
  const [devCommand, setDevCommand] = useState(editing?.devCommand ?? "");
  const [notes, setNotes] = useState<DraftNotes[]>(
    editing?.notes.map((n) => ({ path: n.path, helm: n.helm, helmName: n.helm ? n.name : null })) ??
      [],
  );
  const modelOptions = useModelOptions(chatBackend(), { onError: reportError }).filter(
    (o) => !o.onSelect,
  );
  const [busy, setBusy] = useState(false);

  async function addFolders() {
    try {
      const picked = await open({ directory: true, multiple: true, title: "Add folders" });
      if (!picked) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      setFolders((current) => [
        ...current,
        ...paths
          .filter((p, i) => !current.some((f) => f.path === p) && paths.indexOf(p) === i)
          .map((path) => ({ path, readOnly: false })),
      ]);
    } catch (e) {
      reportError("Couldn't open the folder picker", e);
    }
  }

  async function addNotes() {
    try {
      const picked = await open({ directory: true, multiple: true, title: "Project notes" });
      if (!picked) return;
      const paths = (Array.isArray(picked) ? picked : [picked]).filter(
        (p, i, all) => all.indexOf(p) === i,
      );
      const found = await Promise.all(
        paths.map(async (path) => {
          const { helmName } = await api.notesInspect(path);
          return { path, helmName, helm: helmName !== null };
        }),
      );
      setNotes((cur) => [...cur, ...found.filter((n) => !cur.some((c) => c.path === n.path))]);
    } catch (e) {
      reportError("Couldn't add the notes folder", e);
    }
  }

  async function create() {
    setBusy(true);
    try {
      const input = {
        name: name.trim(),
        folders: folders.map((f) => ({ path: f.path, readOnly: f.readOnly })),
        modelOverride: modelOverride || null,
        devCommand: devCommand.trim() || null,
        requireSigned,
        notes: notes.map((n) => ({ path: n.path, helm: n.helm })),
      };
      if (editing) {
        // Kept open when the user keeps unsaved edits in a dropped folder.
        if (!(await updateWorkspace(editing.id, input))) return;
      } else await createWorkspace(input);
      close();
    } catch (e) {
      reportError(editing ? "Couldn't save the workspace" : "Couldn't create the workspace", e);
    } finally {
      setBusy(false);
    }
  }

  const canCreate = name.trim().length > 0 && folders.length > 0 && !busy;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-workspace-title"
        className="flex w-[560px] max-w-full flex-col gap-4 rounded-xl border border-subtle bg-base-100 p-6 shadow-2xl"
      >
        <h2 id="new-workspace-title" className="text-base font-semibold">
          {editing ? "Edit workspace" : "New workspace"}
        </h2>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Name</span>
          <input
            className="input input-sm w-full"
            value={name}
            placeholder="reno-fitness-lab"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="flex flex-col gap-2 text-sm">
          <span className="font-medium">Folders</span>
          {folders.length > 0 && (
            <ul className="flex flex-col divide-y divide-base-300 rounded-lg border border-subtle">
              {folders.map((f, i) => {
                const label = basename(f.path);
                return (
                  <li key={f.path} className="flex items-center gap-3 px-3 py-2">
                    <Icon
                      icon="uil:folder"
                      className="h-4 w-4 shrink-0 text-muted"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium">{label}</span>
                        {i === 0 && <span className="badge badge-primary badge-xs">Primary</span>}
                      </div>
                      <div className="truncate text-[11px] text-muted">{f.path}</div>
                    </div>
                    <label className="flex items-center gap-1 text-[12px]">
                      <input
                        type="checkbox"
                        className="checkbox checkbox-xs"
                        aria-label={`Read-only: ${label}`}
                        checked={f.readOnly}
                        onChange={(e) =>
                          setFolders((cur) =>
                            cur.map((x) =>
                              x.path === f.path ? { ...x, readOnly: e.target.checked } : x,
                            ),
                          )
                        }
                      />
                      Read-only
                    </label>
                    <button
                      type="button"
                      className="vt-icon-button h-6 w-6"
                      aria-label={`Remove ${label}`}
                      onClick={() => setFolders((cur) => cur.filter((x) => x.path !== f.path))}
                    >
                      <Icon icon="uil:times" className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <button type="button" className="btn btn-sm self-start" onClick={addFolders}>
            <Icon icon="uil:folder-plus" className="h-4 w-4" aria-hidden="true" />
            Add folder…
          </button>
          <p className="text-[12px] text-muted">
            Agents can only read and write inside these folders.
          </p>
        </div>
        <div className="flex flex-col gap-2 text-sm">
          <span className="font-medium">Project notes</span>
          {notes.length > 0 && (
            <div className="flex flex-col divide-y divide-base-300 rounded-lg border border-subtle">
              {notes.map((n) => {
                const folder = basename(n.path);
                return (
                  <div key={n.path} className="flex flex-col gap-1 px-3 py-2">
                    <div className="flex items-center gap-2">
                      <Icon
                        icon="uil:book-open"
                        className="h-4 w-4 text-muted"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {n.helm ? `Helm · ${n.helmName ?? folder}` : folder}
                      </span>
                      <label className="flex items-center gap-1 text-[12px]">
                        <input
                          type="checkbox"
                          className="checkbox checkbox-xs"
                          aria-label={`Helm project: ${folder}`}
                          checked={n.helm}
                          onChange={(e) =>
                            setNotes((cur) =>
                              cur.map((x) =>
                                x.path === n.path ? { ...x, helm: e.target.checked } : x,
                              ),
                            )
                          }
                        />
                        Helm project
                      </label>
                      <button
                        type="button"
                        className="vt-icon-button h-6 w-6"
                        aria-label={`Remove notes folder ${folder}`}
                        onClick={() => setNotes((cur) => cur.filter((x) => x.path !== n.path))}
                      >
                        <Icon icon="uil:times" className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <span className="truncate text-[11px] text-muted">{n.path}</span>
                  </div>
                );
              })}
            </div>
          )}
          <button type="button" className="btn btn-sm self-start" onClick={addNotes}>
            <Icon icon="uil:book-open" className="h-4 w-4" aria-hidden="true" />
            Add notes folder…
          </button>
          <p className="text-[12px] text-muted">
            Optional. Folders of notes for this project: Helm projects or any folder. Chats can read
            them and update them as you work.
          </p>
        </div>
        <div className="flex flex-col gap-1 text-sm">
          <label className="flex flex-col gap-1">
            <span className="font-medium">Dev server command</span>
            <input
              className="input input-sm w-full font-mono"
              value={devCommand}
              placeholder="npm run dev"
              onChange={(e) => setDevCommand(e.target.value)}
            />
          </label>
          <span className="text-[12px] text-muted">
            Optional. Runs in the primary folder; start and stop it from the workspace list.
          </span>
        </div>
        <div className="flex flex-col gap-1 text-sm">
          <div className="flex items-center gap-2">
            <span className="font-medium">Model</span>
            <MenuButton<string>
              label="Default model"
              value={modelOverride}
              options={[{ value: "", label: "App default" }, ...modelOptions]}
              onChange={setModelOverride}
            />
          </div>
          <span className="text-[12px] text-muted">New chats in this workspace start on it.</span>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={requireSigned}
            onChange={(e) => setRequireSigned(e.target.checked)}
          />
          Require signed commits
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-sm btn-ghost" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!canCreate}
            onClick={create}
          >
            {editing ? "Save" : "Create"}
          </button>
        </div>
      </div>
    </div>
  );
}
