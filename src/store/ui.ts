/**
 * Navigation and transient UI state: history (back/forward), settings modal,
 * rail flyout and the new-workspace dialog. Same model as Helm/Judgement.
 */
import { create } from "zustand";

export type NavEntry =
  | { view: "home" }
  | { view: "workspace"; workspaceId: string }
  | { view: "chat"; workspaceId: string; chatId: string };

const HOME: NavEntry = { view: "home" };
const MAX_HISTORY = 100;

function same(a: NavEntry, b: NavEntry) {
  return JSON.stringify(a) === JSON.stringify(b);
}

interface UIStore {
  history: NavEntry[];
  index: number;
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
  history: [HOME],
  index: 0,
  settingsOpen: false,
  settingsTab: null as string | null,
  flyoutWorkspaceId: null,
  newWorkspaceOpen: false,
  editingWorkspaceId: null,
  setupOpen: false,
};

export const useUIStore = create<UIStore>((set, get) => ({
  ...initial,
  current: () => get().history[get().index],
  canGoBack: () => get().index > 0,
  canGoForward: () => get().index < get().history.length - 1,
  navigate: (entry) => {
    const { history, index } = get();
    if (same(history[index], entry)) return;
    const next = [...history.slice(0, index + 1), entry].slice(-MAX_HISTORY);
    set({ history: next, index: next.length - 1 });
  },
  goBack: () => {
    if (get().canGoBack()) set({ index: get().index - 1 });
  },
  goForward: () => {
    if (get().canGoForward()) set({ index: get().index + 1 });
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

  reset: () => set({ ...initial }),
}));
