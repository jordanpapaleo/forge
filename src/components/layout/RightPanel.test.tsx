import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { activeTool, dockFor, forgeDocks } from "../../store/dock";
import { openPanel, usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { backend, handle } from "../../test/backend";
import { chat, workspace } from "../../test/fixtures";
import { RightPanel } from "./RightPanel";

// The shared terminal runs the real xterm (it lives in Voltron's dependencies).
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
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

function terminalBackend() {
  handle("plugin:voltron-terminal|open", (args) => ({ id: "t1", title: args.command ?? "zsh" }));
  handle("plugin:voltron-terminal|list", () => []);
  handle("plugin:voltron-terminal|buffer", () => "");
  handle("plugin:voltron-terminal|resize", () => null);
}

beforeEach(() => {
  localStorage.clear();
  forgeDocks.clear();
  useUIStore.getState().reset();
  usePanelStore.setState({ byWorkspace: {} });
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [chat()] } });
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
});

it("lists its tools under + in the configured order", async () => {
  terminalBackend();
  render(<RightPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  // Each item's name is its first text span (a greyed item also shows why).
  const names = screen.getAllByRole("menuitem").map((m) => m.querySelector("span")?.textContent);
  expect(names).toEqual([
    "Chat",
    "To do",
    "Terminal",
    "Dev server",
    "Agent",
    "Files",
    "Browser",
    "Usage",
    "Changes",
    "PR",
  ]);
});

it("opens a new chat in the workspace from + › Chat", async () => {
  terminalBackend();
  let created: unknown;
  handle("plugin:voltron-chat|chat_create", (args) => {
    created = args;
    return { ...chat(), id: "c2", title: "" };
  });
  render(<RightPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Chat" }));
  await waitFor(() => expect(created).toBeTruthy());
  expect(JSON.stringify(created)).toContain('"scope":"w1"');
  expect(activeTool(dockFor("w1"))).toBe("chat");
});

it("starts on a shared Terminal in the workspace's main folder", async () => {
  terminalBackend();
  render(<RightPanel />);
  await waitFor(() =>
    expect(backend.calls.filter((c) => c.cmd === "plugin:voltron-terminal|open")).toEqual([
      {
        cmd: "plugin:voltron-terminal|open",
        args: { scope: "w1", cwd: "/code/reno-fitness-lab", command: null },
      },
    ]),
  );
});

it("Dev server runs the workspace's dev command, and is greyed without one", async () => {
  terminalBackend();
  render(<RightPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  expect(screen.getByRole("menuitem", { name: /Dev server/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await userEvent.keyboard("{Escape}");
  act(() =>
    useWorkspacesStore.setState({ workspaces: [workspace({ devCommand: "npm run dev" })] }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  await userEvent.click(screen.getByRole("menuitem", { name: /Dev server/ }));
  await waitFor(() =>
    expect(
      backend.calls.filter((c) => c.cmd === "plugin:voltron-terminal|open").map((c) => c.args),
    ).toContainEqual({
      scope: "w1",
      cwd: "/code/reno-fitness-lab",
      command: "npm run dev",
    }),
  );
});

it("Agent shows the chat's agent commands", async () => {
  terminalBackend();
  render(<RightPanel />);
  act(() => openPanel("agent"));
  expect(
    await screen.findByText("The agent hasn't run any commands in this chat."),
  ).toBeInTheDocument();
});

it("opening a tool is remembered for the current workspace", async () => {
  render(<RightPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Files" }));
  expect(activeTool(dockFor("w1"))).toBe("files");
});

it("says which workspace and chat it shows", () => {
  render(<RightPanel />);
  expect(screen.getByRole("complementary", { name: "Side panel" })).toHaveAttribute(
    "title",
    "reno-fitness-lab · OAuth consent screen",
  );
});

it("the Changes tab shows how many files changed", async () => {
  handle("git_changes", () => [
    {
      folderId: "f1",
      name: "app",
      path: "/a",
      signing: {
        enabled: false,
        format: "Gpg",
        program: null,
        keyConfigured: false,
        onePassword: false,
      },
      changes: {
        isRepo: true,
        branch: "main",
        ahead: 0,
        files: [
          { path: "a", status: "Modified", oldPath: null, added: 1, removed: 0, binary: false },
          { path: "b", status: "Modified", oldPath: null, added: 1, removed: 0, binary: false },
        ],
      },
    },
  ]);
  render(<RightPanel />);
  act(() => openPanel("changes"));
  expect(await screen.findByRole("tab", { name: "Changes+2" })).toBeInTheDocument();
});

it("switching workspaces clears the Files preview (no cross-workspace leakage)", async () => {
  handle("git_changes", () => []);
  handle("files_list", () => [{ name: "a.txt", relPath: "a.txt", isDir: false }]);
  handle("file_preview", () => ({ text: "secret from w1", binary: false, truncated: false }));
  useWorkspacesStore.setState({
    workspaces: [workspace(), workspace({ id: "w2", name: "other" })],
    chatsByWorkspace: { w1: [chat()], w2: [] },
  });
  dockFor("w1").openTool({ id: "files" });
  dockFor("w2").openTool({ id: "files" });
  render(<RightPanel />);
  await userEvent.click((await screen.findAllByRole("treeitem", { name: /a\.txt/ }))[0]);
  expect(await screen.findByText("secret from w1")).toBeInTheDocument();
  act(() => useUIStore.getState().navigate({ view: "workspace", workspaceId: "w2" }));
  expect(screen.queryByText("secret from w1")).not.toBeInTheDocument();
});

it("the To do tab counts open items", async () => {
  const { handle } = await import("../../test/backend");
  const { useUIStore } = await import("../../store/ui");
  handle("todos_list", () => [
    {
      id: "t1",
      workspaceId: "w1",
      chatId: null,
      kind: "task",
      title: "A",
      detail: "",
      file: null,
      line: null,
      severity: null,
      status: "open",
      note: null,
      createdAt: "",
      updatedAt: "",
    },
    {
      id: "t2",
      workspaceId: "w1",
      chatId: null,
      kind: "task",
      title: "B",
      detail: "",
      file: null,
      line: null,
      severity: null,
      status: "open",
      note: null,
      createdAt: "",
      updatedAt: "",
    },
  ]);
  useUIStore.getState().navigate({ view: "workspace", workspaceId: "w1" });
  dockFor("w1").openTool({ id: "todo" });
  render(<RightPanel />);
  expect(await screen.findByRole("tab", { name: "To do, 2 open" })).toBeInTheDocument();
});
