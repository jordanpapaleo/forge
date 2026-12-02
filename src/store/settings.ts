/**
 * App settings (Typography for now), saved in the SQLite settings table and
 * applied as CSS variables on :root.
 */
import { create } from "zustand";
import { api } from "../lib/api";

export const CHAT_SIZE = { min: 12, max: 18, initial: 14 };
export const TERMINAL_SIZE = { min: 10, max: 18, initial: 13 };
export const MONO_FONTS = ["JetBrains Mono", "SF Mono", "Menlo"] as const;

const clamp = (v: number, b: { min: number; max: number }) => Math.max(b.min, Math.min(b.max, v));

function apply(s: { chatTextSize: number; monoFont: string; terminalTextSize: number }) {
  const root = document.documentElement.style;
  root.setProperty("--chat-font-size", `${s.chatTextSize}px`);
  root.setProperty("--terminal-font-size", `${s.terminalTextSize}px`);
  root.setProperty("--mono-font", `"${s.monoFont}", ui-monospace, monospace`);
}

interface SettingsStore {
  chatTextSize: number;
  monoFont: string;
  terminalTextSize: number;
  load: () => Promise<void>;
  setChatTextSize: (px: number) => Promise<void>;
  setMonoFont: (font: string) => Promise<void>;
  setTerminalTextSize: (px: number) => Promise<void>;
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
    chatTextSize: CHAT_SIZE.initial,
    monoFont: MONO_FONTS[0],
    terminalTextSize: TERMINAL_SIZE.initial,
    load: async () => {
      const [chat, mono, terminal] = await Promise.all([
        api.settingsGet("chatTextSize"),
        api.settingsGet("monoFont"),
        api.settingsGet("terminalTextSize"),
      ]);
      set({
        chatTextSize: parseSize(chat, CHAT_SIZE),
        monoFont: mono && (MONO_FONTS as readonly string[]).includes(mono) ? mono : MONO_FONTS[0],
        terminalTextSize: parseSize(terminal, TERMINAL_SIZE),
      });
      apply(get());
    },
    setChatTextSize: (px) => {
      const v = clamp(px, CHAT_SIZE);
      return save({ chatTextSize: v }, "chatTextSize", String(v));
    },
    setMonoFont: (font) => save({ monoFont: font }, "monoFont", font),
    setTerminalTextSize: (px) => {
      const v = clamp(px, TERMINAL_SIZE);
      return save({ terminalTextSize: v }, "terminalTextSize", String(v));
    },
  };
});
