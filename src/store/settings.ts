/**
 * App settings, saved in the SQLite settings table: the model new chats start
 * on. The chat text size is the shared Typography font size now (Settings ›
 * Typography); Forge's old saved value is copied there once. The
 * terminal's font and size are the Terminal tool's own settings now
 * (Settings › Terminal); Forge's saved values are copied there once.
 */

import { setTypography, TYPOGRAPHY_FONT_SIZE, TYPOGRAPHY_KEY } from "@jordanpapaleo/voltron-ui";
import { CLAUDE_DEFAULT, choiceKey, parseChoice } from "@jordanpapaleo/voltron-ui/chat";
import {
  setTerminalSettings,
  TERMINAL_FONTS,
  TERMINAL_SETTINGS_KEY,
  TERMINAL_TEXT_SIZE,
} from "@jordanpapaleo/voltron-ui/terminal";
import { create } from "zustand";
import { api } from "../lib/api";

const CHAT_SIZE = { min: 12, max: 18, initial: 14 };

const clamp = (v: number, b: { min: number; max: number }) => Math.max(b.min, Math.min(b.max, v));

/**
 * Forge's old "Chat text size" becomes the shared Typography font size, once:
 * only when Typography has nothing saved yet. (The library's own `migrateFrom`
 * is synchronous; this value lives in the async settings store.)
 */
function copyChatTextSizeOnce(raw: string | null) {
  if (localStorage.getItem(TYPOGRAPHY_KEY) !== null) return;
  const n = Number(raw);
  if (raw === null || raw === "" || !Number.isFinite(n)) return;
  setTypography({ fontSize: clamp(n, TYPOGRAPHY_FONT_SIZE) });
}

/**
 * Before the Terminal tool had its own settings, Forge kept "Code & terminal
 * font" and "Terminal text size". Copies them into the Terminal tool's
 * settings once (when it has none yet), so the terminal looks the same.
 */
function copyTerminalSettingsOnce(monoFont: string | null, terminalTextSize: string | null) {
  if (localStorage.getItem(TERMINAL_SETTINGS_KEY) !== null) return;
  const font =
    monoFont && (TERMINAL_FONTS as readonly string[]).includes(monoFont)
      ? monoFont
      : TERMINAL_FONTS[0];
  setTerminalSettings({ font, fontSize: parseSize(terminalTextSize, TERMINAL_TEXT_SIZE) });
}

interface SettingsStore {
  /** The model new chats start on, as a choice key (`runtime|model|connection`). */
  defaultModel: string;
  setDefaultModel: (key: string) => Promise<void>;
  load: () => Promise<void>;
}

function parseSize(raw: string | null, b: typeof CHAT_SIZE) {
  const n = Number(raw);
  return raw !== null && Number.isFinite(n) ? clamp(n, b) : b.initial;
}

export const useSettingsStore = create<SettingsStore>((set) => {
  const save = async (patch: Partial<SettingsStore>, key: string, value: string) => {
    set(patch);
    await api.settingsSet(key, value);
  };
  return {
    defaultModel: choiceKey(CLAUDE_DEFAULT),
    setDefaultModel: (key) => save({ defaultModel: key }, "defaultModel", key),
    load: async () => {
      const [chat, mono, terminal, model, runtime] = await Promise.all([
        api.settingsGet("chatTextSize"),
        api.settingsGet("monoFont"),
        api.settingsGet("terminalTextSize"),
        api.settingsGet("defaultModel"),
        api.settingsGet("defaultRuntime"),
      ]);
      // Before v0.3, only the agent was saved (`defaultRuntime`).
      const choice = parseChoice(model) ?? parseChoice(runtime) ?? CLAUDE_DEFAULT;
      set({ defaultModel: choiceKey(choice) });
      copyChatTextSizeOnce(chat);
      copyTerminalSettingsOnce(mono, terminal);
    },
  };
});
