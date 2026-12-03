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

it("chat events are listened to once however often they're registered", async () => {
  await Promise.all([listenToChats(), listenToChats()]);
  expect(registered.count["chat-event"]).toBe(1);
  expect(registered.count["chat-updated"]).toBe(1);
});
