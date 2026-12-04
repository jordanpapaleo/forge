// Closing the window or quitting Forge (⌘Q, the menu, a programmatic exit)
// with unsaved edits in a Files editor asks first. If asking fails, Forge
// closes anyway (and says why): a broken dialog must never trap the user.
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect } from "react";
import { api } from "../lib/api";
import { okToLeave } from "../lib/confirm";
import { reportError } from "../store/toast";

/**
 * Rust asks this before quitting (with a request number): acknowledge it with
 * `quit_ack`, then answer with `app_quit` (or nothing). Unacknowledged, Rust
 * quits after a moment (the window wasn't listening yet).
 */
export const QUIT_REQUESTED = "forge://quit-requested";

export function useConfirmClose() {
  useEffect(() => {
    let live = true;
    const offs: (() => void)[] = [];
    const keep = (off: () => void) => (live ? offs.push(off) : off());
    getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (!(await okToLeave())) event.preventDefault();
      })
      .then(keep)
      .catch(() => {
        /* Not in a Tauri window (e.g. the browser dev build): nothing to guard. */
      });
    listen<number>(QUIT_REQUESTED, async ({ payload }) => {
      // Heard: Rust waits for the answer instead of quitting by itself.
      await api.quitAck(payload).catch(() => {});
      if (await okToLeave()) await api.appQuit().catch((e) => reportError("Couldn't quit", e));
    })
      .then(keep)
      .catch(() => {});
    return () => {
      live = false;
      for (const off of offs) off();
    };
  }, []);
}
