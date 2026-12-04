/**
 * Navigation and transient UI state: history (back/forward), settings modal,
 * rail flyout and the new-workspace dialog. Same model as Helm/Judgement.
 */
import { createHistory, type HistoryState, useHistory } from "@jordanpapaleo/voltron-ui";
import { confirmDiscardUnsaved, unsavedFiles } from "@jordanpapaleo/voltron-ui/code";
import { create } from "zustand";
import { confirmDialog } from "../lib/confirm";
import { showCurrentView } from "./center";

export type NavEntry =
  | { view: "home" }
  | { view: "workspace"; workspaceId: string }
  | { view: "chat"; workspaceId: string; chatId: string };

const HOME: NavEntry = { view: "home" };

const workspaceOf = (entry: NavEntry) => (entry.view === "home" ? null : entry.workspaceId);

/**
 * Leaving a workspace unmounts its Files editor, so with unsaved edits there
 * it asks first (back/forward and every navigate).
 */
export function canLeave(from: NavEntry, to: NavEntry): boolean | Promise<boolean> {
  const workspaceId = workspaceOf(from);
  if (!workspaceId || workspaceId === workspaceOf(to)) return true;
  if (unsavedFiles(workspaceId).length === 0) return true;
  return confirmDiscardUnsaved(confirmDialog, workspaceId);
}

/** The back/forward history: the library component, one per app. */
export const nav = createHistory<NavEntry>({ initial: HOME, canLeave });

/** Hook: a value derived from the current place. */
export function useNavEntry<S>(select: (entry: NavEntry) => S): S {
  return useHistory(nav, (s: HistoryState<NavEntry>) => select(s.current));
}

interface UIStore {
  current: () => NavEntry;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  navigate: (entry: NavEntry) => void;
  goBack: () => void;
  goForward: () => void;

  settingsOpen: boolean;
  /** The tab Settings opens on, when something asked for one. */
  settingsTab: string | null;
  /** Opens Settings, optionally on a tab (event arguments are ignored). */
  openSettings: (tab?: unknown) => void;
  closeSettings: () => void;

  flyoutWorkspaceId: string | null;
  toggleFlyout: (workspaceId: string) => void;
  closeFlyout: () => void;

  newWorkspaceOpen: boolean;
  setNewWorkspaceOpen: (open: boolean) => void;
  /** The workspace being edited in the workspace dialog, if any. */
  editingWorkspaceId: string | null;
  editWorkspace: (workspaceId: string) => void;
  closeWorkspaceDialog: () => void;

  /** The first-run setup (W2) covers the window. */
  setupOpen: boolean;
  openSetup: () => void;
  closeSetup: () => void;

  reset: () => void;
}

const initial = {
  settingsOpen: false,
  settingsTab: null as string | null,
  flyoutWorkspaceId: null,
  newWorkspaceOpen: false,
  editingWorkspaceId: null,
  setupOpen: false,
};

export const useUIStore = create<UIStore>((set, get) => ({
  ...initial,
  current: () => nav.getState().current,
  canGoBack: () => nav.getState().canBack,
  canGoForward: () => nav.getState().canForward,
  // Going somewhere (or re-selecting where you are) shows it in the center,
  // in front of any terminal there.
  navigate: (entry) => {
    const moved = nav.push(entry);
    if (moved || JSON.stringify(nav.getState().current) === JSON.stringify(entry)) {
      showCurrentView();
    }
  },
  goBack: () => {
    nav.back();
  },
  goForward: () => {
    nav.forward();
  },

  openSettings: (tab?: unknown) =>
    set({ settingsOpen: true, settingsTab: typeof tab === "string" ? tab : null }),
  closeSettings: () => set({ settingsOpen: false }),

  toggleFlyout: (workspaceId) =>
    set({ flyoutWorkspaceId: get().flyoutWorkspaceId === workspaceId ? null : workspaceId }),
  closeFlyout: () => set({ flyoutWorkspaceId: null }),

  setNewWorkspaceOpen: (newWorkspaceOpen) => set({ newWorkspaceOpen, editingWorkspaceId: null }),
  editWorkspace: (editingWorkspaceId) => set({ editingWorkspaceId, newWorkspaceOpen: false }),
  closeWorkspaceDialog: () => set({ newWorkspaceOpen: false, editingWorkspaceId: null }),

  openSetup: () => set({ setupOpen: true, settingsOpen: false }),
  closeSetup: () => set({ setupOpen: false }),

  reset: () => {
    nav.reset(HOME);
    set({ ...initial });
  },
}));
