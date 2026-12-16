import { setUnsavedFile } from "@jordanpapaleo/voltron-ui/code";
import { backend, callsOf, chatCmd, handle, handleChat } from "../test/backend";
import { chat, seedChats, workspace } from "../test/fixtures";
import { findChat } from "./chats";
import { useSettingsStore } from "./settings";
import { useUIStore } from "./ui";
import { useWorkspacesStore } from "./workspaces";

// Files with unsaved edits live in the library's registry; editors fill it,
// so the tests do through setUnsavedFile.
type Dirty = { scopeId: string; folderId: string; path: string };
let marked: string[] = [];
function setDirty(files: Dirty[]) {
  for (const id of marked) setUnsavedFile(id, null);
  marked = files.map((_, i) => `dirty-${i}`);
  for (const [i, file] of files.entries()) setUnsavedFile(marked[i], file);
}
const ask = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask, open: vi.fn() }));

beforeEach(() => {
  setDirty([]);
  ask.mockReset();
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
    notes: [],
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
    notes: [],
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

describe("removing folders with unsaved edits", () => {
  const folderInput = (paths: string[]) => ({
    name: "reno-fitness-lab",
    folders: paths.map((path) => ({ path, readOnly: false })),
    modelOverride: null,
    devCommand: null,
    requireSigned: false,
    notes: [],
  });

  beforeEach(() => {
    useWorkspacesStore.setState({ workspaces: [workspace()] });
    handle("folder_remove", () => workspace({ folders: workspace().folders.slice(0, 1) }));
    handle("workspace_update", () => workspace({ folders: workspace().folders.slice(0, 1) }));
  });

  it("removeFolder with a dirty file in it asks first and keeps the folder on cancel", async () => {
    setDirty([{ scopeId: "w1", folderId: "f2", path: "main.tf" }]);
    ask.mockResolvedValue(false);
    await useWorkspacesStore.getState().removeFolder("f2");
    expect(ask).toHaveBeenCalledWith(
      "Discard unsaved changes to main.tf?",
      expect.objectContaining({ kind: "warning" }),
    );
    expect(callsOf("folder_remove")).toEqual([]);
    expect(useWorkspacesStore.getState().workspaces[0].folders.map((f) => f.id)).toEqual([
      "f1",
      "f2",
    ]);
    // Yes discards and removes it.
    ask.mockResolvedValue(true);
    await useWorkspacesStore.getState().removeFolder("f2");
    expect(callsOf("folder_remove")).toHaveLength(1);
    expect(useWorkspacesStore.getState().workspaces[0].folders.map((f) => f.id)).toEqual(["f1"]);
  });

  it("removeFolder doesn't ask about dirty files in the other folders", async () => {
    setDirty([
      { scopeId: "w1", folderId: "f1", path: "app.ts" },
      { scopeId: "w2", folderId: "f2", path: "elsewhere.ts" },
    ]);
    await useWorkspacesStore.getState().removeFolder("f2");
    expect(ask).not.toHaveBeenCalled();
    expect(callsOf("folder_remove")).toHaveLength(1);
  });

  it("updateWorkspace dropping a folder with dirty files asks first", async () => {
    setDirty([
      { scopeId: "w1", folderId: "f2", path: "main.tf" },
      { scopeId: "w1", folderId: "f2", path: "vars.tf" },
    ]);
    ask.mockResolvedValue(false);
    const saved = await useWorkspacesStore
      .getState()
      .updateWorkspace("w1", folderInput(["/code/reno-fitness-lab"]));
    expect(saved).toBe(false);
    expect(ask).toHaveBeenCalledWith(
      "Discard unsaved changes to 2 files (main.tf, vars.tf)?",
      expect.anything(),
    );
    expect(callsOf("workspace_update")).toEqual([]);
    ask.mockResolvedValue(true);
    expect(
      await useWorkspacesStore
        .getState()
        .updateWorkspace("w1", folderInput(["/code/reno-fitness-lab"])),
    ).toBe(true);
    expect(callsOf("workspace_update")).toHaveLength(1);
  });

  it("updateWorkspace keeping every folder doesn't ask", async () => {
    setDirty([{ scopeId: "w1", folderId: "f2", path: "main.tf" }]);
    handle("workspace_update", () => workspace({ name: "renamed" }));
    const saved = await useWorkspacesStore
      .getState()
      .updateWorkspace("w1", folderInput(["/code/reno-fitness-lab", "/code/rfl-infra"]));
    expect(saved).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("order and pinning", () => {
  const names = () => useWorkspacesStore.getState().workspaces.map((w) => w.name);
  beforeEach(() => {
    useWorkspacesStore.setState({
      workspaces: [
        workspace({ id: "a", name: "A" }),
        workspace({ id: "b", name: "B" }),
        workspace({ id: "c", name: "C" }),
      ],
    });
  });

  it("moveWorkspace puts one before another and saves the order", async () => {
    let saved: unknown;
    handle("workspace_reorder", ({ ids }) => {
      saved = ids;
      return null;
    });
    await useWorkspacesStore.getState().moveWorkspace("c", "a", "before");
    expect(names()).toEqual(["C", "A", "B"]);
    expect(saved).toEqual(["c", "a", "b"]);
    await useWorkspacesStore.getState().moveWorkspace("c", "b", "after");
    expect(names()).toEqual(["A", "B", "C"]);
  });

  it("pinning moves a workspace to the top; unpinning puts it back where it was", async () => {
    // The backend lists pinned first, then the saved order (a, b, c).
    const pinned = new Set<string>();
    handle("workspace_set_pinned", ({ id, pinned: on }) => {
      if (on) pinned.add(id as string);
      else pinned.delete(id as string);
      return null;
    });
    handle("workspaces_list", () => {
      const all = ["a", "b", "c"].map((id) =>
        workspace({ id, name: id.toUpperCase(), pinned: pinned.has(id) }),
      );
      return [...all.filter((w) => w.pinned), ...all.filter((w) => !w.pinned)];
    });
    await useWorkspacesStore.getState().setPinned("c", true);
    expect(names()).toEqual(["C", "A", "B"]);
    expect(useWorkspacesStore.getState().workspaces[0].pinned).toBe(true);
    expect(callsOf("workspace_set_pinned").at(-1)?.args).toEqual({ id: "c", pinned: true });
    await useWorkspacesStore.getState().setPinned("c", false);
    expect(names()).toEqual(["A", "B", "C"]);
    expect(callsOf("workspace_reorder")).toHaveLength(0);
  });

  it("dropping a workspace among the pinned ones pins it", async () => {
    handle("workspace_set_pinned", () => null);
    handle("workspace_reorder", () => null);
    useWorkspacesStore.setState({
      workspaces: [
        workspace({ id: "a", name: "A", pinned: true }),
        workspace({ id: "b", name: "B" }),
        workspace({ id: "c", name: "C" }),
      ],
    });
    await useWorkspacesStore.getState().moveWorkspace("c", "a", "after");
    expect(names()).toEqual(["A", "C", "B"]);
    expect(useWorkspacesStore.getState().workspaces[1].pinned).toBe(true);
    expect(callsOf("workspace_set_pinned").at(-1)?.args).toEqual({ id: "c", pinned: true });
  });
});
