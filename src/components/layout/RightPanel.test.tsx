import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { activeTool, dockFor, forgeDocks } from "../../store/dock";
import { openPanel, usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { handle } from "../../test/backend";
import { chat, workspace } from "../../test/fixtures";
import { RightPanel } from "./RightPanel";

beforeEach(() => {
  localStorage.clear();
  forgeDocks.clear();
  useUIStore.getState().reset();
  usePanelStore.setState({ byWorkspace: {} });
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [chat()] } });
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
});

it("is a dock that starts on Terminal and lists the seven tools under +", async () => {
  render(<RightPanel />);
  expect(screen.getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "true");
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual([
    "To do",
    "Terminal",
    "Files",
    "Browser",
    "Usage",
    "Changes",
    "PR",
  ]);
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
