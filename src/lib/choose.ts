// The model a chat runs on: its own last choice, else its workspace's default,
// else the app's (see `resolveChoice`).
import {
  type AgentMode,
  type Chat,
  type Choice,
  resolveChoice,
  type SendOptions,
  toSendOptions,
} from "@jordanpapaleo/voltron-ui/chat";
import { findChat } from "../store/chats";
import { useSettingsStore } from "../store/settings";
import { useWorkspacesStore } from "../store/workspaces";

type ChatLike = Pick<Chat, "runtime" | "model" | "connection">;

export function choiceFor(chat: ChatLike | undefined, workspaceId: string): Choice {
  const ws = useWorkspacesStore.getState().workspaces.find((w) => w.id === workspaceId);
  return resolveChoice(chat, ws?.modelOverride ?? null, useSettingsStore.getState().defaultModel);
}

/** Send options for a message Forge sends to a chat (To do, PR, Compact). */
export function sendOptionsFor(chatId: string, mode: AgentMode): SendOptions {
  const chat = findChat(chatId);
  return toSendOptions(choiceFor(chat, chat?.scope ?? ""), mode);
}
