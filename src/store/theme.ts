/**
 * Theme store. The theme lives in the file shared with Helm and Judgement
 * (read/written by Rust), so all three apps match.
 */
import { create } from "zustand";
import { api } from "../lib/api";
import { applyTheme, injectThemeStyles, THEMES, type Theme } from "../lib/themes";

const DEFAULT_THEME_ID = "dark";

function findTheme(id: string | null): Theme {
  return (
    THEMES.find((t) => t.id === id) ?? (THEMES.find((t) => t.id === DEFAULT_THEME_ID) as Theme)
  );
}

interface ThemeStore {
  themeId: string;
  /** Reads the shared theme file and applies it (dark when missing/unknown). */
  load: () => Promise<void>;
  /** Applies a theme now (live preview) and writes it to the shared file. */
  setTheme: (id: string) => Promise<void>;
}

export const useThemeStore = create<ThemeStore>((set) => ({
  themeId: DEFAULT_THEME_ID,
  load: async () => {
    injectThemeStyles();
    const theme = findTheme(await api.themeGet());
    applyTheme(theme);
    set({ themeId: theme.id });
  },
  setTheme: async (id) => {
    injectThemeStyles();
    const theme = findTheme(id);
    applyTheme(theme);
    set({ themeId: theme.id });
    await api.themeSet(theme.id);
  },
}));
