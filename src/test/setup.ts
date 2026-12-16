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
  // As Tauri does on macOS and Linux: the scheme, then the encoded path.
  convertFileSrc: (path: string, protocol = "asset") =>
    `${protocol}://localhost/${encodeURIComponent(path)}`,
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(async () => {}),
  revealItemInDir: vi.fn(async () => {}),
}));

vi.mock("@tauri-apps/api/window", async () => {
  const { fakeWindow } = await import("./window");
  return { getCurrentWindow: () => fakeWindow };
});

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

// jsdom has no layout: CodeMirror (Files' editor) measures text ranges.
if (typeof Range !== "undefined" && !Range.prototype.getClientRects) {
  const empty = () => new DOMRect(0, 0, 0, 0);
  Range.prototype.getBoundingClientRect = empty;
  Range.prototype.getClientRects = () =>
    Object.assign([], { item: () => null }) as unknown as DOMRectList;
}

// jsdom has no matchMedia; the real xterm (in Voltron's dependencies) needs it.
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
