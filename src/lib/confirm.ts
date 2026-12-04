// Forge's yes/no question: a native warning dialog (the Files editor's
// "Discard unsaved changes…?", leaving a workspace, closing or quitting).
import { confirmDiscardUnsaved } from "@jordanpapaleo/voltron-ui/code";
import { ask } from "@tauri-apps/plugin-dialog";
import { reportError } from "../store/toast";

export const confirmDialog = (message: string): Promise<boolean> =>
  ask(message, { title: "Forge", kind: "warning" });

/** One question at a time: a second close or quit while one is open shares its answer. */
let asking: Promise<boolean> | null = null;

/**
 * Before the app goes away (window close, quit, relaunch): true when nothing
 * is unsaved, the user discards it, or asking failed. A broken dialog must
 * never trap the user, so a failure closes anyway (and is reported).
 */
export function okToLeave(): Promise<boolean> {
  asking ??= confirmDiscardUnsaved(confirmDialog)
    .catch((e) => {
      reportError("Couldn't ask about unsaved changes", e);
      return true;
    })
    .finally(() => {
      asking = null;
    });
  return asking;
}
