// Typed wrappers around Tauri commands — the UI's only path to Rust.
// Command errors arrive from Rust as plain strings; they are rethrown as Error.

import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { AgentsConfig } from "../bindings/AgentsConfig";
import type { Attachment } from "../bindings/Attachment";
import type { BranchInfo } from "../bindings/BranchInfo";
import type { Chat } from "../bindings/Chat";
import type { ClaudeStatus } from "../bindings/ClaudeStatus";
import type { CodexStatus } from "../bindings/CodexStatus";
import type { CommitResult } from "../bindings/CommitResult";
import type { Connection } from "../bindings/Connection";
import type { ConnectionCheck } from "../bindings/ConnectionCheck";
import type { ConnectionDraft } from "../bindings/ConnectionDraft";
import type { ConnectionView } from "../bindings/ConnectionView";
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
import type { SendOptions } from "../bindings/SendOptions";
import type { SessionInfo } from "../bindings/SessionInfo";
import type { StoredEvent } from "../bindings/StoredEvent";
import type { TermKind } from "../bindings/TermKind";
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
  workspaceOpenInVscode: (workspaceId: string) =>
    invoke<null>("workspace_open_in_vscode", { workspaceId }),
  folderAdd: (workspaceId: string, folder: NewFolder) =>
    invoke<WorkspaceView>("folder_add", { workspaceId, folder }),
  folderRemove: (folderId: string) => invoke<WorkspaceView>("folder_remove", { folderId }),
  folderSetReadOnly: (folderId: string, readOnly: boolean) =>
    invoke<WorkspaceView>("folder_set_read_only", { folderId, readOnly }),

  chatsList: (workspaceId: string) => invoke<Chat[]>("chats_list", { workspaceId }),
  chatCreate: (workspaceId: string, title: string) =>
    invoke<Chat>("chat_create", { workspaceId, title }),
  chatRename: (id: string, title: string) => invoke<null>("chat_rename", { id, title }),
  chatDelete: (id: string) => invoke<null>("chat_delete", { id }),

  chatSend: (chatId: string, text: string, attachments: Attachment[], options: SendOptions) =>
    invoke<null>("chat_send", { chatId, text, attachments, options }),
  chatStop: (chatId: string) => invoke<null>("chat_stop", { chatId }),
  chatEvents: (chatId: string, afterSeq?: number) =>
    invoke<StoredEvent[]>(
      "chat_events",
      afterSeq === undefined ? { chatId } : { chatId, afterSeq },
    ),
  attachmentSave: (chatId: string, mediaType: string, bytes: number[]) =>
    invoke<Attachment>("attachment_save", { chatId, mediaType, bytes }),

  chatSetRuntime: (chatId: string, runtime: string) =>
    invoke<Chat>("chat_set_runtime", { chatId, runtime }),
  codexStatus: () => invoke<CodexStatus>("codex_status"),
  codexSignIn: () => invoke<CodexStatus>("codex_sign_in"),
  codexSignInCancel: () => invoke<null>("codex_sign_in_cancel"),
  codexSignInUrl: () => invoke<string | null>("codex_sign_in_url"),
  claudeStatus: () => invoke<ClaudeStatus>("claude_status"),
  todosList: (workspaceId: string, includeClosed: boolean) =>
    invoke<Todo[]>("todos_list", { workspaceId, includeClosed }),
  todoAdd: (workspaceId: string, item: NewTodo) => invoke<Todo>("todo_add", { workspaceId, item }),
  todoSetStatus: (id: string, status: TodoStatus, note: string | null) =>
    invoke<Todo>("todo_set_status", { id, status, note }),
  /** A folder picked as project notes: does it exist, and is it a Helm project? */
  notesInspect: (path: string) => invoke<NotesInspect>("notes_inspect", { path }),
  connectionsList: () => invoke<ConnectionView[]>("connections_list"),
  /** Lists an endpoint's models; never rejects for an unreachable endpoint. */
  connectionTest: (draft: ConnectionDraft) => invoke<ConnectionCheck>("connection_test", { draft }),
  /** A non-empty key goes to the Keychain; null keeps the saved one. */
  connectionSave: (connection: Connection, key: string | null) =>
    invoke<ConnectionView>("connection_save", { connection, key }),
  connectionDelete: (id: string) => invoke<null>("connection_delete", { id }),
  /** A GitHub release document for Check for Updates (status + body; the backend follows redirects). */
  fetchUpdateDocument: (url: string) =>
    invoke<{ status: number; body: string }>("fetch_update_document", { url }),
  agentsConfig: () => invoke<AgentsConfig>("agents_config"),
  agentsReload: () => invoke<AgentsConfig>("agents_reload"),

  termOpen: (workspaceId: string, kind: TermKind) =>
    invoke<SessionInfo>("term_open", { workspaceId, kind }),
  termWrite: (id: string, data: string) => invoke<null>("term_write", { id, data }),
  termResize: (id: string, cols: number, rows: number) =>
    invoke<null>("term_resize", { id, cols, rows }),
  termClose: (id: string) => invoke<null>("term_close", { id }),
  termList: (workspaceId: string) => invoke<SessionInfo[]>("term_list", { workspaceId }),
  termBuffer: (id: string) => invoke<string>("term_buffer", { id }),

  filesList: (folderId: string, dir: string | null) =>
    invoke<Entry[]>("files_list", { folderId, dir }),
  filePreview: (folderId: string, path: string) =>
    invoke<Preview>("file_preview", { folderId, path }),
  fileOpenInVscode: (folderId: string, path: string) =>
    invoke<null>("file_open_in_vscode", { folderId, path }),
  workspaceWatch: (workspaceId: string) => invoke<null>("workspace_watch", { workspaceId }),
  workspaceUnwatch: (workspaceId: string) => invoke<null>("workspace_unwatch", { workspaceId }),

  ghStatus: (folderId: string) => invoke<GhStatus>("gh_status", { folderId }),
  ghPr: (folderId: string) => invoke<PullRequest | null>("gh_pr", { folderId }),
  ghRecentPrs: (folderId: string) => invoke<PrSummary[]>("gh_recent_prs", { folderId }),
  ghReviewComments: (folderId: string, prUrl: string) =>
    invoke<ReviewComment[]>("gh_review_comments", { folderId, prUrl }),
  chatSetPr: (chatId: string, number: number, url: string, prState: string) =>
    invoke<null>("chat_set_pr", { chatId, number, url, prState }),
  ghCreatePr: (
    folderId: string,
    title: string,
    body: string,
    draft: boolean,
    base: string | null,
    chatId: string | null,
  ) => invoke<PullRequest | null>("gh_create_pr", { folderId, title, body, draft, base, chatId }),
  ghSignIn: (workspaceId: string, host: string) =>
    invoke<SessionInfo>("gh_sign_in", { workspaceId, host }),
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
