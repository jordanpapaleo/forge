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
  checkForUpdates,
  compareVersions,
  downloadInstallAndRelaunch,
  type UpdateCheckResult,
  type UpdateFlowResult,
} from "../lib/check-for-updates";
import { okToLeave } from "../lib/confirm";
import { useUIStore } from "./ui";

/** The last check or install. "update-available" waits for Install and Relaunch. */
export type UpdatesResult = UpdateCheckResult | UpdateFlowResult;

interface UpdatesState {
  version: string | null;
  checking: boolean;
  installing: boolean;
  result: UpdatesResult | null;
  loadVersion: () => Promise<void>;
  /** Compares with the latest GitHub release. Never installs. */
  check: () => Promise<void>;
  /** Installs the newer signed release and relaunches (quits agents and terminals). */
  install: () => Promise<void>;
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
  // Quitting stops agents and terminals; the user confirmed with Install and Relaunch.
  await downloadInstallAndRelaunch(update, async () => {}, relaunch);
}

const initial = { version: null, checking: false, installing: false, result: null };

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
    if (get().checking || get().installing) return;
    set({ checking: true, result: null });
    try {
      set({ result: await checkForUpdates(getVersion) });
    } finally {
      set({ checking: false });
    }
  },
  install: async () => {
    if (get().checking || get().installing) return;
    // Relaunching ends the app without a window close: ask about unsaved edits first.
    if (!(await okToLeave())) return;
    set({ installing: true });
    try {
      set({ result: await checkAndInstallUpdate(getVersion, installSignedRelease) });
    } finally {
      set({ installing: false });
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
