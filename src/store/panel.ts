/**
 * Right panel state per workspace (W6.4): selected tab, open/closed, width.
 * Saved in localStorage under `forge.panel.<workspaceId>`.
 */
import { create } from "zustand";
import { RIGHT_BOUNDS, type RightTab } from "./layout";
import { useUIStore } from "./ui";

export interface PanelState {
  tab: RightTab;
  open: boolean;
  width: number;
  /** Selected terminal session id, or "agent". */
  terminal?: string;
}

const TABS: RightTab[] = ["todo", "changes", "terminal", "browser", "pr", "files", "usage"];
const DEFAULT: PanelState = { tab: "terminal", open: true, width: RIGHT_BOUNDS.initial };
/** Key used when no workspace is selected. */
export const NO_WORKSPACE = "_";
const key = (id: string) => `forge.panel.${id}`;
const clamp = (w: number) => Math.max(RIGHT_BOUNDS.min, Math.min(RIGHT_BOUNDS.max, w));

function load(id: string): PanelState {
  try {
    const saved = JSON.parse(localStorage.getItem(key(id)) ?? "null");
    if (!saved || typeof saved !== "object") return DEFAULT;
    return {
      tab: TABS.includes(saved.tab) ? saved.tab : DEFAULT.tab,
      open: typeof saved.open === "boolean" ? saved.open : DEFAULT.open,
      width: Number.isFinite(saved.width) ? clamp(saved.width) : DEFAULT.width,
      ...(typeof saved.terminal === "string" ? { terminal: saved.terminal } : {}),
    };
  } catch {
    return DEFAULT;
  }
}

interface PanelStore {
  byWorkspace: Record<string, PanelState>;
  forWorkspace: (id: string) => PanelState;
  setTab: (id: string, tab: RightTab) => void;
  setOpen: (id: string, open: boolean) => void;
  setWidth: (id: string, width: number) => void;
  setTerminal: (id: string, terminal: string) => void;
}

export const usePanelStore = create<PanelStore>((set, get) => {
  const update = (id: string, patch: Partial<PanelState>) => {
    const next = { ...get().forWorkspace(id), ...patch };
    set({ byWorkspace: { ...get().byWorkspace, [id]: next } });
    try {
      localStorage.setItem(key(id), JSON.stringify(next));
    } catch {
      /* Panel stays usable when storage is unavailable. */
    }
  };
  return {
    byWorkspace: {},
    forWorkspace: (id) => get().byWorkspace[id] ?? load(id),
    setTab: (id, tab) => update(id, { tab }),
    setOpen: (id, open) => update(id, { open }),
    setWidth: (id, width) => update(id, { width: clamp(width) }),
    setTerminal: (id, terminal) => update(id, { terminal }),
  };
});

/** The workspace the panel is showing (or NO_WORKSPACE). */
export function currentWorkspaceKey(): string {
  const entry = useUIStore.getState().current();
  return entry.view === "home" ? NO_WORKSPACE : entry.workspaceId;
}

/** Hook: the current workspace's panel state. */
export function useCurrentPanel(): PanelState & { workspaceKey: string } {
  const workspaceKey = useUIStore((s) => {
    const e = s.history[s.index];
    return e.view === "home" ? NO_WORKSPACE : e.workspaceId;
  });
  const state = usePanelStore((s) => s.byWorkspace[workspaceKey]) ?? load(workspaceKey);
  return { ...state, workspaceKey };
}

/** Selects a tab for the current workspace and opens the panel (deep links). */
export function openPanel(tab: RightTab) {
  const id = currentWorkspaceKey();
  usePanelStore.getState().setTab(id, tab);
  usePanelStore.getState().setOpen(id, true);
}
