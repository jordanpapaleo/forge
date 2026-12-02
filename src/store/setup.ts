// The first-run setup (W2): shown once on a fresh install — no workspaces
// and `setup.done` unset — and again from Settings › General.
import { api } from "../lib/api";
import { useUIStore } from "./ui";
import { useWorkspacesStore } from "./workspaces";

export const SETUP_DONE_KEY = "setup.done";

export async function maybeOpenSetup() {
  if (useWorkspacesStore.getState().workspaces.length > 0) return;
  if ((await api.settingsGet(SETUP_DONE_KEY)) === "1") return;
  useUIStore.getState().openSetup();
}

export async function finishSetup() {
  useUIStore.getState().closeSetup();
  await api.settingsSet(SETUP_DONE_KEY, "1");
}
