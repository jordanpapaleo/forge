// Forge's shells run on Voltron's shared terminal (tauri-plugin-voltron-terminal).
import type { TerminalData } from "@jordanpapaleo/voltron-ui/terminal";
import { tauriTerminalBackend } from "@jordanpapaleo/voltron-ui/terminal/tauri";
import { dockFor } from "../store/dock";
import { usePanelStore } from "../store/panel";

/** One engine connection for the app. */
export const forgeTerminalBackend = tauriTerminalBackend();

/**
 * Shows a session in a Terminal tab of the workspace's right panel: an
 * existing session (e.g. `gh auth login` started by Rust) or a fresh shell.
 * It takes no command, so nothing reaches a shell without the user typing it.
 */
export function openTerminalTab(workspaceId: string, data: Omit<TerminalData, "command">) {
  usePanelStore.getState().setOpen(workspaceId, true);
  dockFor(workspaceId).openTool({ id: "terminal", multiple: true }, { data });
}
