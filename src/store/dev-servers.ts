/**
 * Dev servers: each workspace's dev command, started and stopped from the
 * workspace list. A server is a terminal session (Voltron's terminal plugin)
 * running the command in the primary folder, shown in a Terminal tab. Which
 * workspace runs which session is kept across reloads; a session that is gone
 * (exited, or the app restarted) is forgotten.
 */
import { create } from "zustand";
import { forgeTerminalBackend, openTerminalTab } from "../lib/terminal";
import { useToastStore } from "./toast";
import { useWorkspacesStore } from "./workspaces";

export const DEV_SERVERS_KEY = "forge.devServers";

interface DevServersState {
  /** Workspace id → its dev server's terminal session id. */
  running: Record<string, string>;
}

export const useDevServers = create<DevServersState>(() => ({ running: {} }));

function save(running: Record<string, string>) {
  useDevServers.setState({ running });
  localStorage.setItem(DEV_SERVERS_KEY, JSON.stringify(running));
}

function without(workspaceId: string) {
  const { [workspaceId]: _gone, ...rest } = useDevServers.getState().running;
  return rest;
}

// A server that exits (or is closed from its tab) is no longer running.
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  forgeTerminalBackend.onExit((sessionId, code) => {
    const running = useDevServers.getState().running;
    const workspaceId = Object.keys(running).find((w) => running[w] === sessionId);
    if (!workspaceId) return; // not a dev server, or stopped with Stop
    save(without(workspaceId));
    const name = nameOf(workspaceId);
    const toasts = useToastStore.getState();
    if (code === 0) toasts.showToast(`Dev server for ${name} exited.`, "info");
    else
      toasts.showToast(
        `Dev server for ${name} stopped${code === null ? "" : ` (exit ${code})`}. Its Terminal tab shows why.`,
        "error",
      );
  });
}

const nameOf = (workspaceId: string) =>
  useWorkspacesStore.getState().workspaces.find((w) => w.id === workspaceId)?.name ?? "workspace";

/** Starts the workspace's dev command, unless it has none or it is already running. */
export async function startDevServer(workspaceId: string) {
  listen();
  if (useDevServers.getState().running[workspaceId]) return;
  const workspace = useWorkspacesStore.getState().workspaces.find((w) => w.id === workspaceId);
  const command = workspace?.devCommand?.trim();
  if (!workspace || !command) return;
  const { id } = await forgeTerminalBackend.open({
    scope: workspaceId,
    cwd: workspace.folders[0]?.path,
    command,
  });
  save({ ...useDevServers.getState().running, [workspaceId]: id });
  openTerminalTab(workspaceId, { sessionId: id, title: "Dev server" });
  useToastStore.getState().showToast(`Dev server started: ${workspace.name} · ${command}`, "info");
}

/** Stops the workspace's dev server (its whole process group). */
export async function stopDevServer(workspaceId: string) {
  const id = useDevServers.getState().running[workspaceId];
  if (!id) return;
  save(without(workspaceId));
  await forgeTerminalBackend.close(id);
}

/** After a reload: keeps the saved servers whose sessions are still alive. */
export async function restoreDevServers() {
  listen();
  let saved: Record<string, string> = {};
  try {
    saved = JSON.parse(localStorage.getItem(DEV_SERVERS_KEY) ?? "{}") ?? {};
  } catch {
    /* unreadable: start empty */
  }
  const alive = await Promise.all(
    Object.entries(saved).map(async ([workspaceId, id]) =>
      (await forgeTerminalBackend.exists(id, workspaceId).catch(() => false))
        ? ([workspaceId, id] as const)
        : null,
    ),
  );
  save(Object.fromEntries(alive.filter((e) => e !== null)));
}
