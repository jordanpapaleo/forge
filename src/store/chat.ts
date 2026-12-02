/**
 * Per-chat conversation state built from ForgeEvents: stored history on open,
 * then live `chat-event`s from the supervisor.
 */
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import type { Attachment } from "../bindings/Attachment";
import type { Chat } from "../bindings/Chat";
import type { SendOptions } from "../bindings/SendOptions";
import type { StoredEvent } from "../bindings/StoredEvent";
import { api } from "../lib/api";
import { applyEvent, type Turn } from "../lib/turns";
import { useWorkspacesStore } from "./workspaces";

export interface SessionInfo {
  model: string;
  skills: string[];
  mcpServers: { name: string; status: string }[];
  runtimeVersion: string;
}

interface ChatState {
  turns: Turn[];
  lastSeq: number;
  session?: SessionInfo;
  /** False until stored history is loaded; live events wait in `buffer`. */
  loaded: boolean;
  buffer: StoredEvent[];
}

const EMPTY_STATE: ChatState = { turns: [], lastSeq: 0, loaded: false, buffer: [] };

function apply(state: ChatState, stored: StoredEvent): ChatState {
  if (stored.seq > 0 && stored.seq <= state.lastSeq) return state;
  return withSession(
    {
      ...state,
      turns: applyEvent(state.turns, stored.event, stored.at || new Date().toISOString()),
      lastSeq: stored.seq > 0 ? stored.seq : state.lastSeq,
    },
    stored,
  );
}

interface ChatStore {
  chats: Record<string, ChatState>;
  open: (chatId: string) => Promise<void>;
  receive: (chatId: string, stored: StoredEvent) => void;
  send: (
    chatId: string,
    text: string,
    attachments: Attachment[],
    options: SendOptions,
  ) => Promise<void>;
  stop: (chatId: string) => Promise<void>;
}

function withSession(state: ChatState, stored: StoredEvent): ChatState {
  const e = stored.event;
  if (e.type !== "sessionStarted") return state;
  return {
    ...state,
    session: {
      model: e.model,
      skills: e.skills,
      mcpServers: e.mcpServers,
      runtimeVersion: e.runtimeVersion,
    },
  };
}

export const useChatStore = create<ChatStore>((set, get) => ({
  chats: {},
  open: async (chatId) => {
    const existing = get().chats[chatId];
    if (existing?.loaded) return;
    if (!existing) set({ chats: { ...get().chats, [chatId]: { ...EMPTY_STATE } } });
    const stored = await api.chatEvents(chatId);
    let state: ChatState = { ...EMPTY_STATE, loaded: true };
    for (const s of stored) state = apply(state, s);
    // Live events that arrived before or during the load, minus duplicates.
    for (const s of get().chats[chatId]?.buffer ?? []) state = apply(state, s);
    set({ chats: { ...get().chats, [chatId]: state } });
  },
  receive: (chatId, stored) => {
    const current = get().chats[chatId] ?? { ...EMPTY_STATE };
    const next = current.loaded
      ? apply(current, stored)
      : { ...current, buffer: [...current.buffer, stored] };
    set({ chats: { ...get().chats, [chatId]: next } });
  },
  send: async (chatId, text, attachments, options) => {
    await api.chatSend(chatId, text, attachments, options);
  },
  stop: async (chatId) => {
    await api.chatStop(chatId);
  },
}));

/** Subscribes once to supervisor events. Returns an unsubscribe function. */
export async function listenToChats(): Promise<() => void> {
  const offEvent = await listen<StoredEvent & { chatId: string }>("chat-event", ({ payload }) => {
    const { chatId, ...stored } = payload;
    useChatStore.getState().receive(chatId, stored);
  });
  const offChat = await listen<Chat>("chat-updated", ({ payload }) => {
    useWorkspacesStore.getState().upsertChat(payload);
  });
  return () => {
    offEvent();
    offChat();
  };
}
