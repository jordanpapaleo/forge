/**
 * Workspaces and their chats, as shown in the left panel and rail. A chat's
 * scope is its workspace id. The chat lists are derived from the shared chat
 * store (`./chats`): every write goes there and the lists follow.
 */
import { type Chat, resolveChoice } from "@jordanpapaleo/voltron-ui/chat";
import { confirmDiscardUnsaved } from "@jordanpapaleo/voltron-ui/code";
import { create } from "zustand";
import type { NewWorkspace } from "../bindings/NewWorkspace";
import type { WorkspaceView } from "../bindings/WorkspaceView";
import { api } from "../lib/api";
import { confirmDialog } from "../lib/confirm";
import { chatBackend, chatStore, onChatsChanged } from "./chats";
import { useSettingsStore } from "./settings";
import { nav, useUIStore } from "./ui";

export const NEW_CHAT_TITLE = "New chat";

/** The shared store's chats by workspace, most recently updated first. */
function chatsByScope(): Record<string, Chat[]> {
  const out: Record<string, Chat[]> = {};
  for (const s of Object.values(chatStore().getState().chats)) {
    if (!s.chat) continue;
    const list = out[s.chat.scope] ?? [];
    list.push(s.chat);
    out[s.chat.scope] = list;
  }
  for (const list of Object.values(out)) {
    list.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  }
  return out;
}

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
  /** Saves the workspace; false when the user kept unsaved edits in a dropped folder. */
  updateWorkspace: (id: string, input: NewWorkspace) => Promise<boolean>;
  deleteWorkspace: (id: string) => Promise<void>;
  addFolders: (workspaceId: string, paths: string[]) => Promise<void>;
  removeFolder: (folderId: string) => Promise<void>;
  setFolderReadOnly: (folderId: string, readOnly: boolean) => Promise<void>;
  renameChat: (chatId: string, title: string) => Promise<void>;
  /**
   * Moves a workspace before or after another one and saves the order. Dropped
   * among the pinned workspaces it is pinned; among the others, unpinned.
   */
  moveWorkspace: (id: string, targetId: string, where: "before" | "after") => Promise<void>;
  /** Pins a workspace to the top of the list, or unpins it. */
  setPinned: (id: string, pinned: boolean) => Promise<void>;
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
    const lists = await Promise.all(workspaces.map((w) => chatBackend().chatList(w.id)));
    set({ workspaces });
    for (const chat of lists.flat()) chatStore().upsertChat(chat);
    set({
      chatsByWorkspace: {
        ...Object.fromEntries(workspaces.map((w) => [w.id, []])),
        ...chatsByScope(),
      },
    });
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
    const override = get().workspaces.find((w) => w.id === workspaceId)?.modelOverride ?? null;
    // New chats start on the workspace's default model family, else the app's.
    const { runtime } = resolveChoice(
      undefined,
      override,
      useSettingsStore.getState().defaultModel,
    );
    // The engine names it "New chat"; its folders come from the workspace (Forge's hook).
    const chat = await chatBackend().chatCreate({ scope: workspaceId, runtime });
    chatStore().upsertChat(chat);
    useUIStore.getState().navigate({ view: "chat", workspaceId, chatId: chat.id });
    return chat;
  },
  renameWorkspace: async (id, name) => {
    const trimmed = name.trim();
    await api.workspaceRename(id, trimmed);
    set({ workspaces: get().workspaces.map((w) => (w.id === id ? { ...w, name: trimmed } : w)) });
  },
  updateWorkspace: async (id, input) => {
    const kept = new Set(input.folders.map((f) => f.path));
    const dropped = (get().workspaces.find((w) => w.id === id)?.folders ?? [])
      .filter((f) => !kept.has(f.path))
      .map((f) => f.id);
    if (!(await confirmDropFolders(id, dropped))) return false;
    replaceWorkspace(await api.workspaceUpdate(id, input));
    return true;
  },
  deleteWorkspace: async (id) => {
    // Its Files editor goes with it: ask about unsaved edits before deleting.
    if (!(await confirmDiscardUnsaved(confirmDialog, id))) return;
    // Forge deletes the workspace's chats in the engine too.
    await api.workspaceDelete(id);
    const { [id]: _gone, ...chats } = get().chatsByWorkspace;
    set({ workspaces: get().workspaces.filter((w) => w.id !== id), chatsByWorkspace: chats });
    const entry = useUIStore.getState().current();
    if (entry.view !== "home" && entry.workspaceId === id) {
      // Already asked (and the workspace is gone): leave without asking again.
      nav.replace({ view: "home" });
    }
  },
  addFolders: async (workspaceId, paths) => {
    for (const path of paths) {
      replaceWorkspace(await api.folderAdd(workspaceId, { path, readOnly: false }));
    }
  },
  removeFolder: async (folderId) => {
    const workspaceId = get().workspaces.find((w) => w.folders.some((f) => f.id === folderId))?.id;
    if (workspaceId && !(await confirmDropFolders(workspaceId, [folderId]))) return;
    replaceWorkspace(await api.folderRemove(folderId));
  },
  setFolderReadOnly: async (folderId, readOnly) =>
    replaceWorkspace(await api.folderSetReadOnly(folderId, readOnly)),
  renameChat: async (chatId, title) => {
    await chatStore().rename(chatId, title.trim());
  },
  deleteChat: async (workspaceId, chatId) => {
    await chatStore().remove(chatId);
    leaveDeletedChat(workspaceId, chatId);
  },
  upsertChat: (chat) => chatStore().upsertChat(chat),
  moveWorkspace: async (id, targetId, where) => {
    if (id === targetId) return;
    const list = get().workspaces;
    const moving = list.find((w) => w.id === id);
    const target = list.find((w) => w.id === targetId);
    if (!moving || !target) return;
    const rest = list.filter((w) => w.id !== id);
    const at = rest.indexOf(target) + (where === "after" ? 1 : 0);
    const moved = { ...moving, pinned: target.pinned };
    set({ workspaces: pinnedFirst([...rest.slice(0, at), moved, ...rest.slice(at)]) });
    if (moved.pinned !== moving.pinned) await api.workspaceSetPinned(id, moved.pinned);
    await api.workspaceReorder(get().workspaces.map((w) => w.id));
  },
  setPinned: async (id, pinned) => {
    await api.workspaceSetPinned(id, pinned);
    // Pinning leaves the saved order alone, so an unpinned workspace goes
    // back to its place: the backend's list has the order to show.
    set({ workspaces: await api.workspacesList() });
  },
}));

/** Pinned workspaces first; otherwise the order is kept. */
function pinnedFirst(list: WorkspaceView[]): WorkspaceView[] {
  return [...list.filter((w) => w.pinned), ...list.filter((w) => !w.pinned)];
}

/**
 * Removing a folder unmounts its Files editors, dropping their edits: true
 * when none of `folderIds` has unsaved edits, or the user discards them.
 */
const confirmDropFolders = (workspaceId: string, folderIds: string[]) =>
  confirmDiscardUnsaved(confirmDialog, workspaceId, { folderIds });

/** After a chat is deleted: if it was open, show its workspace. */
export function leaveDeletedChat(workspaceId: string, chatId: string) {
  const entry = useUIStore.getState().current();
  if (entry.view === "chat" && entry.chatId === chatId) {
    useUIStore.getState().navigate({ view: "workspace", workspaceId });
  }
}

// The lists follow the shared chat store. Only a change to a chat record
// (not every streamed word) rebuilds them.
let lastRecords: (Chat | undefined)[] = [];
onChatsChanged(() => {
  const records = Object.values(chatStore().getState().chats).map((s) => s.chat);
  if (records.length === lastRecords.length && records.every((c, i) => c === lastRecords[i])) {
    return;
  }
  lastRecords = records;
  const byScope = chatsByScope();
  const current = useWorkspacesStore.getState().chatsByWorkspace;
  const next: Record<string, Chat[]> = {};
  for (const id of new Set([...Object.keys(current), ...Object.keys(byScope)])) {
    next[id] = byScope[id] ?? [];
  }
  useWorkspacesStore.setState({ chatsByWorkspace: next });
});

/**
 * Back/forward can land on a workspace or chat deleted since. Show what is
 * left of it (the workspace, else Home) instead of a dead page, in place so
 * no extra step is added.
 */
let lastEntries = nav.getState().entries;
let lastIndex = nav.getState().index;
function leaveDeadPlace() {
  const state = nav.getState();
  // Only a step through history (same entries, new index) can land somewhere
  // dead; a fresh push or replace is somewhere the app just chose to go.
  const stepped = state.entries === lastEntries && state.index !== lastIndex;
  lastEntries = state.entries;
  lastIndex = state.index;
  if (!stepped) return;
  const entry = state.current;
  if (entry.view === "home") return;
  const { workspaces, chatsByWorkspace } = useWorkspacesStore.getState();
  if (!workspaces.some((w) => w.id === entry.workspaceId)) {
    nav.replace({ view: "home" });
    return;
  }
  if (entry.view !== "chat") return;
  const chats = chatsByWorkspace[entry.workspaceId];
  if (chats && !chats.some((c) => c.id === entry.chatId)) {
    nav.replace({ view: "workspace", workspaceId: entry.workspaceId });
  }
}
nav.subscribe(leaveDeadPlace);
