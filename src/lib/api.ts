// Typed wrappers around Tauri commands — the UI's only path to Rust.
// Command errors arrive from Rust as plain strings; they are rethrown as Error.

import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { Attachment } from "../bindings/Attachment";
import type { Chat } from "../bindings/Chat";
import type { ClaudeStatus } from "../bindings/ClaudeStatus";
import type { NewFolder } from "../bindings/NewFolder";
import type { NewWorkspace } from "../bindings/NewWorkspace";
import type { SendOptions } from "../bindings/SendOptions";
import type { StoredEvent } from "../bindings/StoredEvent";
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

  claudeStatus: () => invoke<ClaudeStatus>("claude_status"),

  settingsGet: (key: string) => invoke<string | null>("settings_get", { key }),
  settingsSet: (key: string, value: string) => invoke<null>("settings_set", { key, value }),
};
