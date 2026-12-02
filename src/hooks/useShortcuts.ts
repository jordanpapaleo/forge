// App keyboard shortcuts: ⌘←/⌘→ history (not while typing), ⌘N new chat,
// ⌘, settings, Esc closes settings and the rail flyout.
import { useEffect } from "react";
import { reportError } from "../store/toast";
import { useUIStore } from "../store/ui";
import { useWorkspacesStore } from "../store/workspaces";

const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  return (
    el.isContentEditable ||
    TYPING_TAGS.has(el.tagName) ||
    !!el.closest('[contenteditable=""], [contenteditable="true"]')
  );
}

export function useShortcuts() {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const ui = useUIStore.getState();
      if (e.key === "Escape") {
        if (ui.settingsOpen) ui.closeSettings();
        if (ui.flyoutWorkspaceId) ui.closeFlyout();
        return;
      }
      if (!e.metaKey) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        if (isTyping(e.target)) return;
        e.preventDefault();
        if (e.key === "ArrowLeft") ui.goBack();
        else ui.goForward();
      } else if (e.key === ",") {
        e.preventDefault();
        ui.openSettings();
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        const entry = ui.current();
        const workspaceId =
          entry.view === "home"
            ? useWorkspacesStore.getState().workspaces[0]?.id
            : entry.workspaceId;
        if (workspaceId) {
          useWorkspacesStore
            .getState()
            .createChat(workspaceId)
            .catch((err) => reportError("Couldn't start a chat", err));
        }
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
}
