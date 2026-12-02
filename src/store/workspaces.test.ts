import { backend, handle } from "../test/backend";
import { chat, workspace } from "../test/fixtures";
import { useSettingsStore } from "./settings";
import { useUIStore } from "./ui";
import { useWorkspacesStore } from "./workspaces";

beforeEach(() => {
  useUIStore.getState().reset();
  useWorkspacesStore.setState({ workspaces: [], chatsByWorkspace: {}, expanded: {} });
});

it("load fetches workspaces and each workspace's chats", async () => {
  handle("workspaces_list", () => [workspace()]);
  handle("chats_list", () => [chat()]);
  await useWorkspacesStore.getState().load();
  const s = useWorkspacesStore.getState();
  expect(s.workspaces.map((w) => w.id)).toEqual(["w1"]);
  expect(s.chatsByWorkspace.w1.map((c) => c.id)).toEqual(["c1"]);
});

it("createWorkspace adds it, expands it, and opens a new chat in it", async () => {
  handle("workspace_create", () => workspace({ id: "w9", name: "new" }));
  handle("chat_create", () => chat({ id: "c9", workspaceId: "w9", title: "New chat" }));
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
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [chat()] } });
  handle("chat_create", () => chat({ id: "c2", title: "New chat" }));
  await useWorkspacesStore.getState().createChat("w1");
  expect(useWorkspacesStore.getState().chatsByWorkspace.w1.map((c) => c.id)).toEqual(["c2", "c1"]);
  expect(backend.calls.at(-1)).toEqual({
    cmd: "chat_create",
    args: { workspaceId: "w1", title: "New chat" },
  });
  expect(useUIStore.getState().current()).toEqual({
    view: "chat",
    workspaceId: "w1",
    chatId: "c2",
  });
});

describe("editing", () => {
  beforeEach(() => {
    useWorkspacesStore.setState({
      workspaces: [workspace()],
      chatsByWorkspace: { w1: [chat(), chat({ id: "c2", title: "Second" })] },
    });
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
    handle("chat_rename", () => null);
    handle("chat_delete", () => null);
    await useWorkspacesStore.getState().renameChat("c2", " Better name ");
    expect(useWorkspacesStore.getState().chatsByWorkspace.w1[1].title).toBe("Better name");
    useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
    await useWorkspacesStore.getState().deleteChat("w1", "c1");
    expect(useWorkspacesStore.getState().chatsByWorkspace.w1.map((c) => c.id)).toEqual(["c2"]);
    expect(useUIStore.getState().current()).toEqual({ view: "workspace", workspaceId: "w1" });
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
  handle("chat_create", () => chat({ id: "c5", title: "New chat" }));
  handle("chat_set_runtime", () => chat({ id: "c5", title: "New chat", runtime: "codex" }));
  await useWorkspacesStore.getState().createChat("w1");
  expect(backend.calls.at(-1)).toEqual({
    cmd: "chat_set_runtime",
    args: { chatId: "c5", runtime: "codex" },
  });
  expect(useWorkspacesStore.getState().chatsByWorkspace.w1[0].runtime).toBe("codex");
  useSettingsStore.setState({ defaultModel: "claude-code||" });
});

it("a workspace's default model wins over the app's for new chats", async () => {
  useSettingsStore.setState({ defaultModel: "claude-code||" });
  useWorkspacesStore.setState({
    workspaces: [workspace({ modelOverride: "codex||xai" })],
    chatsByWorkspace: { w1: [] },
  });
  handle("chat_create", () => chat({ id: "c6", title: "New chat" }));
  handle("chat_set_runtime", () => chat({ id: "c6", title: "New chat", runtime: "codex" }));
  await useWorkspacesStore.getState().createChat("w1");
  expect(useWorkspacesStore.getState().chatsByWorkspace.w1[0].runtime).toBe("codex");
});
