// Voltron's Files, Changes, PR and To do tools run on Forge's Rust commands (git, gh,
// files, To do) through these backends.
import {
  type CodeBackend,
  type CodeScope,
  FileChangedError,
  type TodoBackend,
} from "@jordanpapaleo/voltron-ui/code";
import { convertFileSrc } from "@tauri-apps/api/core";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import type { WorkspaceView } from "../bindings/WorkspaceView";
import { api } from "./api";
import { confirmDialog } from "./confirm";
import { forgeTerminalBackend } from "./terminal";

/** Rust's error when a save finds a newer file (KEEP IN SYNC with `files::CHANGED_ON_DISK`). */
export const CHANGED_ON_DISK = "The file changed on disk since it was opened.";

export const forgeCodeBackend: CodeBackend = {
  filesList: api.filesList,
  filePreview: api.filePreview,
  fileWrite: (workspaceId, folderId, path, contents, expectedVersion) =>
    api.fileWrite(workspaceId, folderId, path, contents, expectedVersion).catch((e) => {
      throw e instanceof Error && e.message === CHANGED_ON_DISK ? new FileChangedError() : e;
    }),
  fileOpenInVscode: async (folderId, path) => {
    await api.fileOpenInVscode(folderId, path);
  },
  revealItemInDir: (path) => revealItemInDir(path),
  // Markdown preview images, served by Rust's `forge-file` scheme from the
  // workspace folders only (KEEP IN SYNC with `workspace_files::SCHEME`).
  fileAssetUrl: (path) => convertFileSrc(path, "forge-file"),
  gitChanges: api.gitChanges,
  gitFileDiff: api.gitFileDiff,
  gitCommitPush: api.gitCommitPush,
  gitPush: api.gitPush,
  gitBranchInfo: api.gitBranchInfo,
  gitCommitsSince: api.gitCommitsSince,
  ghStatus: api.ghStatus,
  ghSignIn: api.ghSignIn,
  ghPr: api.ghPr,
  ghRecentPrs: api.ghRecentPrs,
  ghReviewComments: api.ghReviewComments,
  ghCreatePr: api.ghCreatePr,
  openUrl: (url) => openUrl(url),
  confirm: confirmDialog,
  onTerminalExit: (listener) => forgeTerminalBackend.onExit((id) => listener(id)),
};

const basename = (path: string) => path.split("/").filter(Boolean).pop() ?? path;

/** A workspace as the code tools' scope: its folders, named by their last path segment. */
export function codeScope(workspace: WorkspaceView | undefined): CodeScope | null {
  if (!workspace) return null;
  return {
    id: workspace.id,
    folders: workspace.folders.map((f) => ({
      id: f.id,
      path: f.path,
      name: basename(f.path),
      exists: f.exists,
      readOnly: f.readOnly,
    })),
  };
}

/** Voltron's To do tool on Forge's To do commands (its agents' tool server writes the same list). */
export const forgeTodoBackend: TodoBackend = {
  todosList: api.todosList,
  todoAdd: api.todoAdd,
  todoSetStatus: api.todoSetStatus,
};
