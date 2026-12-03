import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { handle } from "../../test/backend";
import { chat, workspace } from "../../test/fixtures";
import { RightPanel } from "./RightPanel";

beforeEach(() => {
  useUIStore.getState().reset();
  usePanelStore.setState({ byWorkspace: {} });
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [chat()] } });
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
});

it("has the seven tabs in order", () => {
  render(<RightPanel />);
  const bar = screen.getByRole("tablist", { name: "Side panel tabs" });
  expect(
    within(bar)
      .getAllByRole("tab")
      .map((t) => t.textContent),
  ).toEqual(["To do", "Terminal", "Files", "Browser", "Usage", "Changes", "PR"]);
});

it("selecting a tab is remembered for the current workspace", async () => {
  render(<RightPanel />);
  await userEvent.click(screen.getByRole("tab", { name: "Files" }));
  expect(usePanelStore.getState().forWorkspace("w1").tab).toBe("files");
});

it("the tab bar says which workspace and chat it shows", () => {
  render(<RightPanel />);
  expect(screen.getByRole("tablist", { name: "Side panel tabs" })).toHaveAttribute(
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
  expect(await screen.findByText("+2")).toBeInTheDocument();
});

it("switching workspaces clears the Files preview (no cross-workspace leakage)", async () => {
  handle("git_changes", () => []);
  handle("files_list", () => [{ name: "a.txt", relPath: "a.txt", isDir: false }]);
  handle("file_preview", () => ({ text: "secret from w1", binary: false, truncated: false }));
  useWorkspacesStore.setState({
    workspaces: [workspace(), workspace({ id: "w2", name: "other" })],
    chatsByWorkspace: { w1: [chat()], w2: [] },
  });
  usePanelStore.getState().setTab("w1", "files");
  usePanelStore.getState().setTab("w2", "files");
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
  render(<RightPanel />);
  expect(await screen.findByRole("tab", { name: "To do, 2 open" })).toBeInTheDocument();
});
