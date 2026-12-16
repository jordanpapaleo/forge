/**
 * Forge's chats run on Voltron's chat engine (`tauri-plugin-voltron-chat`):
 * one backend and one shared chat store for the app. The left nav's chat list
 * (`useWorkspacesStore.chatsByWorkspace`) is derived from this store; the chat
 * view, the panels and the review flow read and write through it.
 */

import {
  type Chat,
  type ChatBackend,
  type ChatStore,
  createChatStore,
  type StoredEvent,
  useChat,
} from "@jordanpapaleo/voltron-ui/chat";
import { CHAT_EVENT, tauriChatBackend } from "@jordanpapaleo/voltron-ui/chat/tauri";
import type { PrState } from "@jordanpapaleo/voltron-ui/code";
import { listen } from "@tauri-apps/api/event";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { emitRefresh } from "../lib/scoped-query";

function forgeBackend(): ChatBackend {
  return tauriChatBackend({
    pickFolder: async () => {
      const picked = await open({ directory: true, multiple: false, title: "Add folder" });
      return Array.isArray(picked) ? (picked[0] ?? null) : picked;
    },
    openUrl: (url) => openUrl(url),
    confirm: (message) => ask(message, { title: "Delete chat", kind: "warning" }),
  });
}

let backend = forgeBackend();
let store = createChatStore(backend);
const changed = new Set<() => void>();
const notify = () => {
  for (const l of changed) l();
};
let offStore = store.subscribe(notify);

/** The app's chat engine. */
export const chatBackend = (): ChatBackend => backend;
/** The app's shared chat store (every view of a chat reads it). */
export const chatStore = (): ChatStore => store;

/** Runs after any change to the shared store. */
export function onChatsChanged(listener: () => void): () => void {
  changed.add(listener);
  return () => {
    changed.delete(listener);
  };
}

/** Tests: a fresh engine and store. */
export function resetChats() {
  offStore();
  store.dispose();
  offWindow?.();
  offWindow = null;
  listening = null;
  backend = forgeBackend();
  store = createChatStore(backend);
  offStore = store.subscribe(notify);
  notify();
}

/** A chat's record, if the store has it. */
export const findChat = (chatId: string): Chat | undefined => store.getState().chats[chatId]?.chat;

/** Hook: a chat's record. */
export function useChatRecord(chatId: string | null): Chat | undefined {
  return useChat(store, chatId ?? "")?.chat;
}

/** Hook: a chat's conversation state (turns, session…). */
export function useChatState(chatId: string | null) {
  return useChat(store, chatId ?? "");
}

/** The pull request opened from a chat (kept in its `extra`). */
export interface ChatPr {
  number: number;
  url: string | null;
  state: PrState | null;
}

/** Every `PrState`. */
export const PR_STATES = [
  "Open",
  "Draft",
  "Merged",
  "Closed",
] as const satisfies readonly PrState[];
// Compile-time: a `PrState` added upstream but missing above fails here.
type MissingPrStates = Exclude<PrState, (typeof PR_STATES)[number]>;
const prStatesComplete: [MissingPrStates] extends [never] ? true : MissingPrStates = true;
void prStatesComplete;

/** A stored `prState` (persisted, so untrusted) as a `PrState`, if it is one. */
const isPrState = (v: unknown): v is PrState =>
  typeof v === "string" && (PR_STATES as readonly string[]).includes(v);

export function prOf(chat: Chat | undefined): ChatPr | null {
  const number = chat?.extra?.prNumber;
  if (typeof number !== "number") return null;
  const url = chat?.extra?.prUrl;
  const state = chat?.extra?.prState;
  return {
    number,
    url: typeof url === "string" ? url : null,
    state: isPrState(state) ? state : null,
  };
}

/** A chat's `extra` with its pull request set (the write side of `prOf`); other keys are kept. */
export function prToExtra(
  extra: Record<string, unknown> | null | undefined,
  pr: ChatPr,
): Record<string, unknown> {
  return { ...(extra ?? {}), prNumber: pr.number, prUrl: pr.url, prState: pr.state };
}

/** Links a pull request to a chat (`extra` is replaced whole, so other keys are kept). */
export function setChatPr(chat: Chat, pr: ChatPr): Promise<Chat> {
  return store.setExtra(chat.id, prToExtra(chat.extra, pr));
}

/** Steps that use Forge's own tools (the To do list), by step id. */
const forgeToolSteps = new Set<string>();
const isForgeTool = (toolName: string, target: string) =>
  toolName.startsWith("mcp__forge__") || target.startsWith("forge.");

/** The agent may have changed files or the To do list: refresh that workspace's panel. */
function refreshFor(chatId: string, event: StoredEvent["event"]) {
  let refresh = event.type === "turnFinished";
  // An agent changed the To do list: show it now, not at the turn's end.
  if (event.type === "stepStarted" && isForgeTool(event.toolName, event.target)) {
    forgeToolSteps.add(event.stepId);
  }
  if (event.type === "stepFinished" && forgeToolSteps.delete(event.stepId)) refresh = true;
  const scope = findChat(chatId)?.scope;
  if (refresh && scope) emitRefresh(scope);
}

let listening: Promise<() => void> | null = null;
let offWindow: (() => void) | null = null;

/**
 * Follows every chat's record (status, title…) into the shared store, so the
 * left nav stays current, and refreshes a workspace's panel when one of its
 * chats finishes a turn or uses the To do tools. Safe to call repeatedly
 * (React StrictMode runs effects twice): later calls share the first.
 */
export function listenToChats(): Promise<() => void> {
  listening ??= (async () => {
    const offUpdated = backend.onUpdated((chat) => store.upsertChat(chat));
    let offEvent: () => void;
    try {
      offEvent = await listen<{ chatId: string; event: StoredEvent }>(CHAT_EVENT, ({ payload }) =>
        refreshFor(payload.chatId, payload.event.event),
      );
    } catch (e) {
      offUpdated();
      listening = null;
      throw e;
    }
    offWindow = () => {
      offUpdated();
      offEvent();
    };
    return () => {
      offWindow?.();
      offWindow = null;
      listening = null;
    };
  })();
  return listening;
}
