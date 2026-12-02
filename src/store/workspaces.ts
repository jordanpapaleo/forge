/**
 * Workspaces and their chats, as shown in the left panel and rail.
 */
import { create } from "zustand";
import type { Chat } from "../bindings/Chat";
import type { NewWorkspace } from "../bindings/NewWorkspace";
import type { WorkspaceView } from "../bindings/WorkspaceView";
import { api } from "../lib/api";
import { resolveChoice } from "../lib/models";
import { useSettingsStore } from "./settings";
import { useUIStore } from "./ui";

export const NEW_CHAT_TITLE = "New chat";

interface WorkspacesStore {
  workspaces: WorkspaceView[];
  chatsByWorkspace: Record<string, Chat[]>;
  expanded: Record<string, boolean>;
  load: () => Promise<void>;
  toggleExpanded: (workspaceId: string) => void;
  createWorkspace: (input: NewWorkspace) => Promise<WorkspaceView>;
  createChat: (workspaceId: string) => Promise<Chat>;
  /** Replaces one chat row (status/title changes from the runtime). */
  upsertChat: (chat: Chat) => void;
  renameWorkspace: (id: string, name: string) => Promise<void>;
  updateWorkspace: (id: string, input: NewWorkspace) => Promise<void>;
  deleteWorkspace: (id: string) => Promise<void>;
  addFolders: (workspaceId: string, paths: string[]) => Promise<void>;
  removeFolder: (folderId: string) => Promise<void>;
  setFolderReadOnly: (folderId: string, readOnly: boolean) => Promise<void>;
  renameChat: (chatId: string, title: string) => Promise<void>;
  deleteChat: (workspaceId: string, chatId: string) => Promise<void>;
}

function replaceWorkspace(w: WorkspaceView) {
  useWorkspacesStore.setState({
    workspaces: useWorkspacesStore.getState().workspaces.map((x) => (x.id === w.id ? w : x)),
  });
}

export const useWorkspacesStore = create<WorkspacesStore>((set, get) => ({
  workspaces: [],
  chatsByWorkspace: {},
  expanded: {},
  load: async () => {
    const workspaces = await api.workspacesList();
    const lists = await Promise.all(workspaces.map((w) => api.chatsList(w.id)));
    const chatsByWorkspace = Object.fromEntries(workspaces.map((w, i) => [w.id, lists[i]]));
    set({ workspaces, chatsByWorkspace });
  },
  toggleExpanded: (id) => set({ expanded: { ...get().expanded, [id]: !get().expanded[id] } }),
  createWorkspace: async (input) => {
    const w = await api.workspaceCreate(input);
    set({
      workspaces: [...get().workspaces, w],
      chatsByWorkspace: { ...get().chatsByWorkspace, [w.id]: [] },
      expanded: { ...get().expanded, [w.id]: true },
    });
    await get().createChat(w.id);
    return w;
  },
  createChat: async (workspaceId) => {
    let chat = await api.chatCreate(workspaceId, NEW_CHAT_TITLE);
    const override = get().workspaces.find((w) => w.id === workspaceId)?.modelOverride ?? null;
    const { runtime } = resolveChoice(
      undefined,
      override,
      useSettingsStore.getState().defaultModel,
    );
    if (runtime !== chat.runtime) chat = await api.chatSetRuntime(chat.id, runtime);
    const existing = get().chatsByWorkspace[workspaceId] ?? [];
    set({ chatsByWorkspace: { ...get().chatsByWorkspace, [workspaceId]: [chat, ...existing] } });
    useUIStore.getState().navigate({ view: "chat", workspaceId, chatId: chat.id });
    return chat;
  },
  renameWorkspace: async (id, name) => {
    const trimmed = name.trim();
    await api.workspaceRename(id, trimmed);
    set({ workspaces: get().workspaces.map((w) => (w.id === id ? { ...w, name: trimmed } : w)) });
  },
  updateWorkspace: async (id, input) => replaceWorkspace(await api.workspaceUpdate(id, input)),
  deleteWorkspace: async (id) => {
    await api.workspaceDelete(id);
    const { [id]: _gone, ...chats } = get().chatsByWorkspace;
    set({ workspaces: get().workspaces.filter((w) => w.id !== id), chatsByWorkspace: chats });
    const entry = useUIStore.getState().current();
    if (entry.view !== "home" && entry.workspaceId === id) {
      useUIStore.getState().navigate({ view: "home" });
    }
  },
  addFolders: async (workspaceId, paths) => {
    for (const path of paths) {
      replaceWorkspace(await api.folderAdd(workspaceId, { path, readOnly: false }));
    }
  },
  removeFolder: async (folderId) => replaceWorkspace(await api.folderRemove(folderId)),
  setFolderReadOnly: async (folderId, readOnly) =>
    replaceWorkspace(await api.folderSetReadOnly(folderId, readOnly)),
  renameChat: async (chatId, title) => {
    const trimmed = title.trim();
    await api.chatRename(chatId, trimmed);
    const next = Object.fromEntries(
      Object.entries(get().chatsByWorkspace).map(([w, list]) => [
        w,
        list.map((c) => (c.id === chatId ? { ...c, title: trimmed } : c)),
      ]),
    );
    set({ chatsByWorkspace: next });
  },
  deleteChat: async (workspaceId, chatId) => {
    await api.chatDelete(chatId);
    const list = (get().chatsByWorkspace[workspaceId] ?? []).filter((c) => c.id !== chatId);
    set({ chatsByWorkspace: { ...get().chatsByWorkspace, [workspaceId]: list } });
    const entry = useUIStore.getState().current();
    if (entry.view === "chat" && entry.chatId === chatId) {
      useUIStore.getState().navigate({ view: "workspace", workspaceId });
    }
  },
  upsertChat: (chat) => {
    const list = get().chatsByWorkspace[chat.workspaceId] ?? [];
    const rest = list.filter((c) => c.id !== chat.id);
    set({
      chatsByWorkspace: { ...get().chatsByWorkspace, [chat.workspaceId]: [chat, ...rest] },
    });
  },
}));
