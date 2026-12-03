/**
 * Panel layout. The left panel (open/width) is shared Voltron state saved in
 * localStorage; the right panel is per workspace (see ./panel.ts).
 */
import { clampWidth, createPanelLayout, DEFAULT_BOUNDS } from "@jordanpapaleo/voltron-ui";

export type RightTab = "todo" | "changes" | "terminal" | "browser" | "pr" | "files" | "usage";

export const LEFT_BOUNDS = DEFAULT_BOUNDS.left;
export const RIGHT_BOUNDS = DEFAULT_BOUNDS.right;

/** Clamps a right-panel width (per-workspace state lives in ./panel.ts). */
export const clampRight = (width: unknown) => clampWidth(width, RIGHT_BOUNDS);

/** Reads the pre-Voltron `forge.layout` save so the left panel keeps its size. */
function migrateOldLayout() {
  const old = JSON.parse(localStorage.getItem("forge.layout") ?? "null");
  if (!old || typeof old !== "object") return null;
  return { left: { open: old.leftOpen, width: old.leftWidth } };
}

export function createForgeLayout() {
  return createPanelLayout({
    storageKey: "forge.panels",
    left: { bounds: LEFT_BOUNDS },
    migrate: migrateOldLayout,
  });
}

export const forgeLayout = createForgeLayout();
