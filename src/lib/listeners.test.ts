// Registering the app's event listeners twice (React StrictMode runs effects
// twice in dev) must not deliver each event twice.
const registered = vi.hoisted(() => ({ count: {} as Record<string, number> }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string) => {
    registered.count[name] = (registered.count[name] ?? 0) + 1;
    return () => {};
  },
}));

import { listenToChats, resetChats } from "../store/chats";

it("chat events are listened to once however often they're registered", async () => {
  resetChats();
  registered.count = {};
  await Promise.all([listenToChats(), listenToChats()]);
  // The engine's backend already listens (once, when it is made); Forge's
  // panel refresh adds one listener for chat events, and only one.
  expect(registered.count).toEqual({ "voltron-chat://event": 1 });
});
