import { useMemo } from "react";
import { useChatState } from "../store/chats";

/** Absolute paths the chat created or edited (from its steps); empty without a chat. */
export function useChatTouchedPaths(chatId: string | null): Set<string> {
  const turns = useChatState(chatId)?.turns;
  return useMemo(() => {
    const paths = new Set<string>();
    for (const t of turns ?? []) {
      for (const s of t.steps) {
        if (s.kind === "Edited" || s.kind === "Created") paths.add(s.target);
      }
    }
    return paths;
  }, [turns]);
}
