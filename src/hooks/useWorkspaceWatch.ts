// Watches the current workspace's folders while it's open, and refreshes the
// panel when its files change.
import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { api } from "../lib/api";
import { emitRefresh } from "../lib/scoped-query";
import { useUIStore } from "../store/ui";

export function useWorkspaceWatch() {
  const workspaceId = useUIStore((s) => {
    const e = s.history[s.index];
    return e.view === "home" ? null : e.workspaceId;
  });

  useEffect(() => {
    if (!workspaceId) return;
    api.workspaceWatch(workspaceId).catch(() => {
      /* Changes still refresh after each agent turn. */
    });
    return () => {
      api.workspaceUnwatch(workspaceId).catch(() => {});
    };
  }, [workspaceId]);

  useEffect(() => {
    let off: (() => void) | undefined;
    listen<{ workspaceId: string }>("workspace-files-changed", ({ payload }) =>
      emitRefresh(payload.workspaceId),
    ).then((u) => {
      off = u;
    });
    return () => off?.();
  }, []);
}
