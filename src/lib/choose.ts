// The model a chat runs on, from the stores: its own last choice, else its
// workspace's default, else the app's (see `resolveChoice`).
import type { Chat } from "../bindings/Chat";
import { useSettingsStore } from "../store/settings";
import { useWorkspacesStore } from "../store/workspaces";
import { type Choice, resolveChoice } from "./models";

type ChatLike = Pick<Chat, "runtime" | "model" | "connection">;

export function choiceFor(chat: ChatLike | undefined, workspaceId: string): Choice {
  const ws = useWorkspacesStore.getState().workspaces.find((w) => w.id === workspaceId);
  return resolveChoice(chat, ws?.modelOverride ?? null, useSettingsStore.getState().defaultModel);
}

export function useChoiceFor(chat: ChatLike | undefined, workspaceId: string | undefined): Choice {
  const override = useWorkspacesStore(
    (s) => s.workspaces.find((w) => w.id === workspaceId)?.modelOverride ?? null,
  );
  const appDefault = useSettingsStore((s) => s.defaultModel);
  return resolveChoice(chat, override, appDefault);
}
