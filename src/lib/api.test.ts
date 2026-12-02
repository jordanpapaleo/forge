import { backend, handle } from "../test/backend";
import { api } from "./api";

const input = {
  name: "RFL",
  folders: [{ path: "/tmp/app", readOnly: false }],
  modelOverride: null,
  devCommand: null,
  requireSigned: false,
  notes: null,
};

it("workspaceCreate sends the input to workspace_create", async () => {
  handle("workspace_create", () => ({ id: "w1", name: "RFL", folders: [] }));
  const w = await api.workspaceCreate(input);
  expect(backend.calls).toEqual([{ cmd: "workspace_create", args: { input } }]);
  expect(w.id).toBe("w1");
});

it("a Rust error string surfaces as an Error with the same message", async () => {
  handle("workspace_create", () => {
    throw "Give the workspace a name.";
  });
  await expect(api.workspaceCreate(input)).rejects.toThrow("Give the workspace a name.");
  await expect(api.workspaceCreate(input)).rejects.toBeInstanceOf(Error);
});

it("chatsList passes the workspace id", async () => {
  handle("chats_list", () => []);
  await api.chatsList("w1");
  expect(backend.calls).toEqual([{ cmd: "chats_list", args: { workspaceId: "w1" } }]);
});

it("settingsSet passes key and value", async () => {
  handle("settings_set", () => null);
  await api.settingsSet("chatTextSize", "16");
  expect(backend.calls).toEqual([
    { cmd: "settings_set", args: { key: "chatTextSize", value: "16" } },
  ]);
});
