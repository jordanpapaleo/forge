import { useMemo, useSyncExternalStore } from "react";
import { chatStore, onChatsChanged } from "../store/chats";

// Paths can't hold a NUL, so it joins them without ambiguity.
const SEP = "\0";

/** The chat's edit targets in first-seen order, as one string (a stable snapshot). */
function touchedKey(chatId: string | null): string {
  if (!chatId) return "";
  const paths = new Set<string>();
  for (const t of chatStore().getState().chats[chatId]?.turns ?? []) {
    for (const s of t.steps) {
      if (s.kind === "Edited" || s.kind === "Created") paths.add(s.target);
    }
  }
  return [...paths].join(SEP);
}

/**
 * Absolute paths the chat created or edited (from its steps); empty without a
 * chat. Subscribes to the edit targets only: streamed text doesn't re-render
 * the caller, and the Set is the same object until a new target appears.
 */
export function useChatTouchedPaths(chatId: string | null): Set<string> {
  const key = useSyncExternalStore(onChatsChanged, () => touchedKey(chatId));
  return useMemo(() => new Set(key ? key.split(SEP) : []), [key]);
}
