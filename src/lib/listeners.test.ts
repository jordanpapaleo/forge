// Registering the app's event listeners twice (React StrictMode runs effects
// twice in dev) must not deliver each event twice.
const registered = vi.hoisted(() => ({ count: {} as Record<string, number> }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string) => {
    registered.count[name] = (registered.count[name] ?? 0) + 1;
    return () => {};
  },
}));

import { listenToChats } from "../store/chat";
import { listenToTerminals } from "./terminal-events";

it("terminal output is listened to once however often it's registered", async () => {
  await Promise.all([listenToTerminals(), listenToTerminals()]);
  await listenToTerminals();
  expect(registered.count["term-output"]).toBe(1);
  expect(registered.count["term-exit"]).toBe(1);
});

it("chat events are listened to once however often they're registered", async () => {
  await Promise.all([listenToChats(), listenToChats()]);
  expect(registered.count["chat-event"]).toBe(1);
  expect(registered.count["chat-updated"]).toBe(1);
});
