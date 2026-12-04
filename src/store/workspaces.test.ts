import { backend, callsOf, chatCmd, handle, handleChat } from "../test/backend";
import { chat, seedChats, workspace } from "../test/fixtures";
import { findChat } from "./chats";
import { useSettingsStore } from "./settings";
import { useUIStore } from "./ui";
import { useWorkspacesStore } from "./workspaces";

beforeEach(() => {
  useUIStore.getState().reset();
  useWorkspacesStore.setState({ workspaces: [], chatsByWorkspace: {}, expanded: {} });
});

it("load fetches workspaces and each workspace's chats into the shared chat store", async () => {
  handle("workspaces_list", () => [workspace(), workspace({ id: "w2", name: "empty" })]);
  handleChat("chat_list", ({ scope }) =>
    scope === "w1"
      ? [
          chat({ id: "old", updatedAt: "2026-01-01T00:00:00Z" }),
          chat({ id: "new", updatedAt: "2026-02-01T00:00:00Z" }),
        ]
      : [],
  );
  await useWorkspacesStore.getState().load();
  const s = useWorkspacesStore.getState();
  expect(s.workspaces.map((w) => w.id)).toEqual(["w1", "w2"]);
  // Most recently updated first.
  expect(s.chatsByWorkspace.w1.map((c) => c.id)).toEqual(["new", "old"]);
  expect(s.chatsByWorkspace.w2).toEqual([]);
  expect(findChat("old")?.scope).toBe("w1");
});

it("the chat lists follow the shared store: an engine update moves the chat to the top", async () => {
  const { emit } = await import("../test/backend");
  const { listenToChats } = await import("./chats");
  await listenToChats();
  useWorkspacesStore.setState({ workspaces: [workspace()] });
  seedChats(
    chat({ id: "a", updatedAt: "2026-01-02T00:00:00Z" }),
    chat({ id: "b", updatedAt: "2026-01-01T00:00:00Z" }),
  );
  expect(useWorkspacesStore.getState().chatsByWorkspace.w1.map((c) => c.id)).toEqual(["a", "b"]);
  emit("voltron-chat://updated", {
    chat: chat({ id: "b", status: "running", updatedAt: "2026-01-03T00:00:00Z" }),
  });
  const list = useWorkspacesStore.getState().chatsByWorkspace.w1;
  expect(list.map((c) => c.id)).toEqual(["b", "a"]);
  expect(list[0].status).toBe("running");
});

it("createWorkspace adds it, expands it, and opens a new chat in it", async () => {
  handle("workspace_create", () => workspace({ id: "w9", name: "new" }));
  handleChat("chat_create", () => chat({ id: "c9", scope: "w9", title: "New chat" }));
  await useWorkspacesStore.getState().createWorkspace({
    name: "new",
    folders: [{ path: "/x", readOnly: false }],
    modelOverride: null,
    devCommand: null,
    requireSigned: false,
    notes: null,
  });
  expect(useWorkspacesStore.getState().expanded.w9).toBe(true);
  expect(useUIStore.getState().current()).toEqual({
    view: "chat",
    workspaceId: "w9",
    chatId: "c9",
  });
});

it("createChat puts the chat first in its workspace and navigates to it", async () => {
  useWorkspacesStore.setState({ workspaces: [workspace()] });
  seedChats(chat({ updatedAt: "2026-01-01T00:00:00Z" }));
  handleChat("chat_create", () => chat({ id: "c2", title: "New chat" }));
  await useWorkspacesStore.getState().createChat("w1");
  expect(useWorkspacesStore.getState().chatsByWorkspace.w1.map((c) => c.id)).toEqual(["c2", "c1"]);
  // The engine titles it "New chat"; Forge's hook gives it the workspace's folders.
  expect(backend.calls.at(-1)).toEqual({
    cmd: chatCmd("chat_create"),
    args: { scope: "w1", runtime: "claude-code", primary: null, folders: [] },
  });
  expect(useUIStore.getState().current()).toEqual({
    view: "chat",
    workspaceId: "w1",
    chatId: "c2",
  });
});

describe("editing", () => {
  beforeEach(() => {
    useWorkspacesStore.setState({ workspaces: [workspace()] });
    seedChats(
      chat({ updatedAt: "2026-01-02T00:00:00Z" }),
      chat({ id: "c2", title: "Second", updatedAt: "2026-01-01T00:00:00Z" }),
    );
  });

  it("renameWorkspace saves the trimmed name", async () => {
    handle("workspace_rename", () => null);
    await useWorkspacesStore.getState().renameWorkspace("w1", "  RFL  ");
    expect(backend.calls.at(-1)).toEqual({
      cmd: "workspace_rename",
      args: { id: "w1", name: "RFL" },
    });
    expect(useWorkspacesStore.getState().workspaces[0].name).toBe("RFL");
  });

  it("deleteWorkspace removes it and leaves it if it was open", async () => {
    handle("workspace_delete", () => null);
    useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
    await useWorkspacesStore.getState().deleteWorkspace("w1");
    expect(useWorkspacesStore.getState().workspaces).toEqual([]);
    expect(useUIStore.getState().current()).toEqual({ view: "home" });
  });

  it("setFolderReadOnly and removeFolder replace the workspace with the server's", async () => {
    const updated = workspace();
    updated.folders[1].readOnly = true;
    handle("folder_set_read_only", () => updated);
    await useWorkspacesStore.getState().setFolderReadOnly("f2", true);
    expect(backend.calls.at(-1)).toEqual({
      cmd: "folder_set_read_only",
      args: { folderId: "f2", readOnly: true },
    });
    expect(useWorkspacesStore.getState().workspaces[0].folders[1].readOnly).toBe(true);
    handle("folder_remove", () => workspace({ folders: [workspace().folders[0]] }));
    await useWorkspacesStore.getState().removeFolder("f2");
    expect(useWorkspacesStore.getState().workspaces[0].folders).toHaveLength(1);
  });

  it("addFolders adds each picked folder", async () => {
    handle("folder_add", ({ folder }) => {
      const w = workspace();
      w.folders.push({
        id: "f3",
        path: (folder as { path: string }).path,
        readOnly: false,
        isPrimary: false,
        exists: true,
        gitBranch: null,
      });
      return w;
    });
    await useWorkspacesStore.getState().addFolders("w1", ["/code/docs"]);
    expect(useWorkspacesStore.getState().workspaces[0].folders.map((f) => f.path)).toContain(
      "/code/docs",
    );
  });

  it("renameChat and deleteChat update the list; deleting the open chat goes to its workspace", async () => {
    handleChat("chat_rename", () => null);
    handleChat("chat_delete", () => null);
    await useWorkspacesStore.getState().renameChat("c2", " Better name ");
    expect(useWorkspacesStore.getState().chatsByWorkspace.w1[1].title).toBe("Better name");
    useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
    await useWorkspacesStore.getState().deleteChat("w1", "c1");
    expect(useWorkspacesStore.getState().chatsByWorkspace.w1.map((c) => c.id)).toEqual(["c2"]);
    expect(useUIStore.getState().current()).toEqual({ view: "workspace", workspaceId: "w1" });
    expect(callsOf(chatCmd("chat_rename"))[0]?.args).toEqual({ id: "c2", title: "Better name" });
    expect(callsOf(chatCmd("chat_delete"))[0]?.args).toEqual({ id: "c1" });
  });
});

it("updateWorkspace replaces the workspace with the saved one", async () => {
  useWorkspacesStore.setState({ workspaces: [workspace()] });
  handle("workspace_update", () => workspace({ name: "RFL" }));
  const input = {
    name: "RFL",
    folders: [{ path: "/x", readOnly: false }],
    modelOverride: null,
    devCommand: null,
    requireSigned: false,
    notes: null,
  };
  await useWorkspacesStore.getState().updateWorkspace("w1", input);
  expect(backend.calls.at(-1)).toEqual({ cmd: "workspace_update", args: { id: "w1", input } });
  expect(useWorkspacesStore.getState().workspaces[0].name).toBe("RFL");
});

it("createChat uses the default model's family for new chats", async () => {
  useSettingsStore.setState({ defaultModel: "codex|gpt-x|" });
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [] } });
  handleChat("chat_create", ({ runtime }) =>
    chat({ id: "c5", title: "New chat", runtime: runtime as string }),
  );
  await useWorkspacesStore.getState().createChat("w1");
  expect(callsOf(chatCmd("chat_create"))[0]?.args.runtime).toBe("codex");
  expect(useWorkspacesStore.getState().chatsByWorkspace.w1[0].runtime).toBe("codex");
  useSettingsStore.setState({ defaultModel: "claude-code||" });
});

it("a workspace's default model wins over the app's for new chats", async () => {
  useSettingsStore.setState({ defaultModel: "claude-code||" });
  useWorkspacesStore.setState({
    workspaces: [workspace({ modelOverride: "codex||xai" })],
    chatsByWorkspace: { w1: [] },
  });
  handleChat("chat_create", ({ runtime }) =>
    chat({ id: "c6", title: "New chat", runtime: runtime as string }),
  );
  await useWorkspacesStore.getState().createChat("w1");
  expect(useWorkspacesStore.getState().chatsByWorkspace.w1[0].runtime).toBe("codex");
});
