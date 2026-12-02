/**
 * Check for Updates (Settings › General and the app menu). The check and
 * install logic is Helm's (`lib/check-for-updates.ts`); this store holds the
 * version and the last result for the General tab.
 */
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { create } from "zustand";
import {
  checkAndInstallUpdate,
  compareVersions,
  downloadInstallAndRelaunch,
  type UpdateFlowResult,
} from "../lib/check-for-updates";
import { useUIStore } from "./ui";

interface UpdatesState {
  version: string | null;
  checking: boolean;
  result: UpdateFlowResult | null;
  loadVersion: () => Promise<void>;
  /** Compares with the latest GitHub release and installs a newer signed one. */
  check: () => Promise<void>;
  reset: () => void;
}

/** Download the signed release the updater manifest offers, then relaunch. */
async function installSignedRelease(available: { latest: string }) {
  const update = await check();
  if (!update) throw new Error("the updater did not offer a newer signed release.");
  if (compareVersions(update.version, available.latest) !== 0) {
    const offered = update.version;
    await update.close();
    throw new Error(`the updater offered ${offered}, not v${available.latest}.`);
  }
  // Forge has no unsaved editor state; quitting stops agents and terminals.
  await downloadInstallAndRelaunch(update, async () => {}, relaunch);
}

const initial = { version: null, checking: false, result: null };

export const useUpdatesStore = create<UpdatesState>((set, get) => ({
  ...initial,
  loadVersion: async () => {
    try {
      set({ version: await getVersion() });
    } catch {
      set({ version: null });
    }
  },
  check: async () => {
    if (get().checking) return;
    set({ checking: true, result: null });
    try {
      set({ result: await checkAndInstallUpdate(getVersion, installSignedRelease) });
    } finally {
      set({ checking: false });
    }
  },
  reset: () => set({ ...initial }),
}));

/** App menu › Check for Updates…: open Settings › General and run the check. */
export async function onCheckForUpdatesMenu() {
  useUIStore.getState().openSettings("general");
  await useUpdatesStore.getState().check();
}

export function listenForUpdateChecks() {
  return listen("check-for-updates", () => {
    void onCheckForUpdatesMenu();
  });
}
