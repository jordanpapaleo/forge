// App keyboard shortcuts: ⌘N new chat, ⌘, settings, Esc closes settings and
// the rail flyout. Back/forward keys live in useHistoryShortcuts (voltron-ui).
import { useHistoryShortcuts } from "@jordanpapaleo/voltron-ui";
import { useEffect } from "react";
import { reportError } from "../store/toast";
import { nav, useUIStore } from "../store/ui";
import { useWorkspacesStore } from "../store/workspaces";

export function useShortcuts() {
  useHistoryShortcuts(nav);
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const ui = useUIStore.getState();
      if (e.key === "Escape") {
        if (ui.settingsOpen) ui.closeSettings();
        if (ui.flyoutWorkspaceId) ui.closeFlyout();
        return;
      }
      if (!e.metaKey) return;
      if (e.key === ",") {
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
