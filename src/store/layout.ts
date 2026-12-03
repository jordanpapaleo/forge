/**
 * Panel layout, remembered per window in localStorage (Helm's layout pattern).
 */
import { create } from "zustand";

export type RightTab = "todo" | "changes" | "terminal" | "browser" | "pr" | "files" | "usage";

export const LEFT_BOUNDS = { min: 200, max: 420, initial: 264 };
export const RIGHT_BOUNDS = { min: 360, max: 820, initial: 500 };
const KEY = "forge.layout";

interface Layout {
  leftOpen: boolean;
  leftWidth: number;
  rightOpen: boolean;
  rightWidth: number;
  rightTab: RightTab;
}

interface LayoutStore extends Layout {
  toggleLeft: () => void;
  toggleRight: () => void;
  resizeLeft: (width: number) => void;
  resizeRight: (width: number) => void;
  setRightTab: (tab: RightTab) => void;
}

const DEFAULTS: Layout = {
  leftOpen: true,
  leftWidth: LEFT_BOUNDS.initial,
  rightOpen: true,
  rightWidth: RIGHT_BOUNDS.initial,
  rightTab: "terminal",
};

const clamp = (v: number, b: { min: number; max: number }) => Math.max(b.min, Math.min(b.max, v));

function load(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!saved || typeof saved !== "object") return DEFAULTS;
    return {
      leftOpen: typeof saved.leftOpen === "boolean" ? saved.leftOpen : DEFAULTS.leftOpen,
      leftWidth: Number.isFinite(saved.leftWidth)
        ? clamp(saved.leftWidth, LEFT_BOUNDS)
        : DEFAULTS.leftWidth,
      rightOpen: typeof saved.rightOpen === "boolean" ? saved.rightOpen : DEFAULTS.rightOpen,
      rightWidth: Number.isFinite(saved.rightWidth)
        ? clamp(saved.rightWidth, RIGHT_BOUNDS)
        : DEFAULTS.rightWidth,
      rightTab: ["todo", "changes", "terminal", "browser", "pr", "files", "usage"].includes(
        saved.rightTab,
      )
        ? saved.rightTab
        : DEFAULTS.rightTab,
    };
  } catch {
    return DEFAULTS;
  }
}

export function createLayoutStore() {
  return create<LayoutStore>((set, get) => {
    const update = (patch: Partial<Layout>) => {
      set(patch);
      const { leftOpen, leftWidth, rightOpen, rightWidth, rightTab } = get();
      try {
        localStorage.setItem(
          KEY,
          JSON.stringify({ leftOpen, leftWidth, rightOpen, rightWidth, rightTab }),
        );
      } catch {
        /* Layout stays usable when storage is unavailable. */
      }
    };
    return {
      ...load(),
      toggleLeft: () => update({ leftOpen: !get().leftOpen }),
      toggleRight: () => update({ rightOpen: !get().rightOpen }),
      resizeLeft: (w) => update({ leftWidth: clamp(w, LEFT_BOUNDS) }),
      resizeRight: (w) => update({ rightWidth: clamp(w, RIGHT_BOUNDS) }),
      setRightTab: (rightTab) => update({ rightTab }),
    };
  });
}

export const useLayoutStore = createLayoutStore();
