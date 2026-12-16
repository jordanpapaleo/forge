// Typed wrappers around Forge's Tauri commands — the UI's only path to Rust.
// Command errors arrive from Rust as plain strings; they are rethrown as Error.
// Chats, agents, models and connections are Voltron's chat plugin's commands,
// reached through its backend (`store/chats.ts`).

import type { TerminalSession } from "@jordanpapaleo/voltron-ui/code";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { BranchInfo } from "../bindings/BranchInfo";
import type { CommitResult } from "../bindings/CommitResult";
import type { Entry } from "../bindings/Entry";
import type { FileDiff } from "../bindings/FileDiff";
import type { FolderChangesView } from "../bindings/FolderChangesView";
import type { GhStatus } from "../bindings/GhStatus";
import type { NewFolder } from "../bindings/NewFolder";
import type { NewTodo } from "../bindings/NewTodo";
import type { NewWorkspace } from "../bindings/NewWorkspace";
import type { NotesInspect } from "../bindings/NotesInspect";
import type { Preview } from "../bindings/Preview";
import type { PrSummary } from "../bindings/PrSummary";
import type { PullRequest } from "../bindings/PullRequest";
import type { ReviewComment } from "../bindings/ReviewComment";
import type { Todo } from "../bindings/Todo";
import type { TodoStatus } from "../bindings/TodoStatus";
import type { WorkspaceView } from "../bindings/WorkspaceView";

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await tauriInvoke<T>(cmd, args);
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  }
}

export const api = {
  themeGet: () => invoke<string | null>("theme_get"),
  themeSet: (themeId: string) => invoke<null>("theme_set", { themeId }),

  workspacesList: () => invoke<WorkspaceView[]>("workspaces_list"),
  workspaceCreate: (input: NewWorkspace) => invoke<WorkspaceView>("workspace_create", { input }),
  workspaceUpdate: (id: string, input: NewWorkspace) =>
    invoke<WorkspaceView>("workspace_update", { id, input }),
  workspaceRename: (id: string, name: string) => invoke<null>("workspace_rename", { id, name }),
  workspaceDelete: (id: string) => invoke<null>("workspace_delete", { id }),
  /** Sets the workspace list order (ids, top first). */
  workspaceReorder: (ids: string[]) => invoke<null>("workspace_reorder", { ids }),
  /** Pins a workspace to the top of the list, or unpins it. */
  workspaceSetPinned: (id: string, pinned: boolean) =>
    invoke<null>("workspace_set_pinned", { id, pinned }),
  workspaceOpenInVscode: (workspaceId: string) =>
    invoke<null>("workspace_open_in_vscode", { workspaceId }),
  folderAdd: (workspaceId: string, folder: NewFolder) =>
    invoke<WorkspaceView>("folder_add", { workspaceId, folder }),
  folderRemove: (folderId: string) => invoke<WorkspaceView>("folder_remove", { folderId }),
  folderSetReadOnly: (folderId: string, readOnly: boolean) =>
    invoke<WorkspaceView>("folder_set_read_only", { folderId, readOnly }),

  todosList: (workspaceId: string, includeClosed: boolean) =>
    invoke<Todo[]>("todos_list", { workspaceId, includeClosed }),
  todoAdd: (workspaceId: string, item: NewTodo) => invoke<Todo>("todo_add", { workspaceId, item }),
  todoSetStatus: (id: string, status: TodoStatus, note: string | null) =>
    invoke<Todo>("todo_set_status", { id, status, note }),
  /** A folder picked as project notes: does it exist, and is it a Helm project? */
  notesInspect: (path: string) => invoke<NotesInspect>("notes_inspect", { path }),
  /** A GitHub release document for Check for Updates (status + body; the backend follows redirects). */
  fetchUpdateDocument: (url: string) =>
    invoke<{ status: number; body: string }>("fetch_update_document", { url }),

  /** Quits Forge (after the window agreed: nothing unsaved, or discarded). */
  appQuit: () => invoke<null>("app_quit"),
  /** Tells Rust the window heard quit request `request` (else it quits after a moment). */
  quitAck: (request: number) => invoke<null>("quit_ack", { request }),
  filesList: (folderId: string, dir: string | null) =>
    invoke<Entry[]>("files_list", { folderId, dir }),
  filePreview: (folderId: string, path: string) =>
    invoke<Preview>("file_preview", { folderId, path }),
  /**
   * Saves an existing file of a writable folder of the workspace; Rust keeps it
   * inside the folder, refuses when it isn't `expectedVersion` any more (null
   * overwrites), and returns the new version.
   */
  fileWrite: (
    workspaceId: string,
    folderId: string,
    path: string,
    contents: string,
    expectedVersion: string | null,
  ) => invoke<string>("file_write", { workspaceId, folderId, path, contents, expectedVersion }),
  fileOpenInVscode: (folderId: string, path: string) =>
    invoke<null>("file_open_in_vscode", { folderId, path }),
  workspaceWatch: (workspaceId: string) => invoke<null>("workspace_watch", { workspaceId }),
  workspaceUnwatch: (workspaceId: string) => invoke<null>("workspace_unwatch", { workspaceId }),

  ghStatus: (folderId: string) => invoke<GhStatus>("gh_status", { folderId }),
  ghPr: (folderId: string) => invoke<PullRequest | null>("gh_pr", { folderId }),
  ghRecentPrs: (folderId: string) => invoke<PrSummary[]>("gh_recent_prs", { folderId }),
  ghReviewComments: (folderId: string, prUrl: string) =>
    invoke<ReviewComment[]>("gh_review_comments", { folderId, prUrl }),
  ghCreatePr: (
    folderId: string,
    title: string,
    body: string,
    draft: boolean,
    base: string | null,
    chatId: string | null,
  ) => invoke<PullRequest | null>("gh_create_pr", { folderId, title, body, draft, base, chatId }),
  ghSignIn: (workspaceId: string, host: string) =>
    /** Starts `gh auth login` in a shared-terminal session; the UI shows it in a Terminal tab. */
    invoke<TerminalSession>("gh_sign_in", { workspaceId, host }),
  gitPush: (folderId: string) => invoke<boolean>("git_push", { folderId }),
  gitBranchInfo: (folderId: string) => invoke<BranchInfo>("git_branch_info", { folderId }),
  gitCommitsSince: (folderId: string, base: string) =>
    invoke<string[]>("git_commits_since", { folderId, base }),

  gitChanges: (workspaceId: string) => invoke<FolderChangesView[]>("git_changes", { workspaceId }),
  gitFileDiff: (folderId: string, path: string) =>
    invoke<FileDiff>("git_file_diff", { folderId, path }),
  gitCommitPush: (folderId: string, paths: string[], message: string) =>
    invoke<CommitResult>("git_commit_push", { folderId, paths, message }),

  settingsGet: (key: string) => invoke<string | null>("settings_get", { key }),
  settingsSet: (key: string, value: string) => invoke<null>("settings_set", { key, value }),
};
