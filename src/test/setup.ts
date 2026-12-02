import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";
import { registerBundledIcons } from "../lib/bundled-icons";
import { resetBackend } from "./backend";

// Icons render from the offline bundle, as in the app (main.tsx).
registerBundledIcons();

// Every test talks to the fake backend in ./backend instead of Tauri.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    const { backend } = await import("./backend");
    backend.calls.push({ cmd, args });
    const handler = backend.handlers[cmd];
    if (!handler) throw `unhandled command ${cmd}`;
    return handler(args);
  },
  convertFileSrc: (path: string) => `asset://localhost/${path}`,
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(async () => {}),
  revealItemInDir: vi.fn(async () => {}),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
}));

afterEach(() => {
  resetBackend();
  localStorage.clear();
});
