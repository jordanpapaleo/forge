/**
 * App settings, saved in the SQLite settings table: the model new chats start
 * on, and the chat text size (applied as a CSS variable on :root). The
 * terminal's font and size are the Terminal tool's own settings now
 * (Settings › Terminal); Forge's saved values are copied there once.
 */
import { CLAUDE_DEFAULT, choiceKey, parseChoice } from "@jordanpapaleo/voltron-ui/chat";
import {
  setTerminalSettings,
  TERMINAL_FONTS,
  TERMINAL_SETTINGS_KEY,
  TERMINAL_TEXT_SIZE,
} from "@jordanpapaleo/voltron-ui/terminal";
import { create } from "zustand";
import { api } from "../lib/api";

export const CHAT_SIZE = { min: 12, max: 18, initial: 14 };

const clamp = (v: number, b: { min: number; max: number }) => Math.max(b.min, Math.min(b.max, v));

function apply(s: { chatTextSize: number }) {
  document.documentElement.style.setProperty("--chat-font-size", `${s.chatTextSize}px`);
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
  chatTextSize: number;
  load: () => Promise<void>;
  setChatTextSize: (px: number) => Promise<void>;
}

function parseSize(raw: string | null, b: typeof CHAT_SIZE) {
  const n = Number(raw);
  return raw !== null && Number.isFinite(n) ? clamp(n, b) : b.initial;
}

export const useSettingsStore = create<SettingsStore>((set, get) => {
  const save = async (patch: Partial<SettingsStore>, key: string, value: string) => {
    set(patch);
    apply(get());
    await api.settingsSet(key, value);
  };
  return {
    defaultModel: choiceKey(CLAUDE_DEFAULT),
    setDefaultModel: (key) => save({ defaultModel: key }, "defaultModel", key),
    chatTextSize: CHAT_SIZE.initial,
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
      set({ defaultModel: choiceKey(choice), chatTextSize: parseSize(chat, CHAT_SIZE) });
      apply(get());
      copyTerminalSettingsOnce(mono, terminal);
    },
    setChatTextSize: (px) => {
      const v = clamp(px, CHAT_SIZE);
      return save({ chatTextSize: v }, "chatTextSize", String(v));
    },
  };
});
