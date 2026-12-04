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

vi.mock("@tauri-apps/api/event", async () => {
  const { listenFor } = await import("./backend");
  return {
    listen: async (name: string, listener: (event: { payload: unknown }) => void) =>
      listenFor(name, listener),
  };
});

afterEach(async () => {
  resetBackend();
  // A fresh chat engine and store per test (they listen again on the new
  // backend). Imported here, not at the top, so a test file's own mocks apply.
  const { resetChats } = await import("../store/chats");
  resetChats();
  localStorage.clear();
});
