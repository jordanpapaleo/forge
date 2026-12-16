import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { chat, workspace } from "../../test/fixtures";
import { LeftColumn } from "./LeftColumn";

const ask = vi.fn();
const pick = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: (...a: unknown[]) => ask(...a),
  open: (...a: unknown[]) => pick(...a),
}));

const actions = {
  renameWorkspace: vi.fn(async () => {}),
  deleteWorkspace: vi.fn(async () => {}),
  addFolders: vi.fn(async () => {}),
  removeFolder: vi.fn(async () => {}),
  setFolderReadOnly: vi.fn(async () => {}),
  renameChat: vi.fn(async () => {}),
  deleteChat: vi.fn(async () => {}),
};

beforeEach(() => {
  vi.clearAllMocks();
  useUIStore.getState().reset();
  useWorkspacesStore.setState({
    workspaces: [workspace()],
    chatsByWorkspace: { w1: [chat()] },
    expanded: { w1: true },
    ...actions,
  });
});

const workspaceRow = () => screen.getByRole("button", { name: "reno-fitness-lab" });
/** Shows the workspace's folder chips (they list on hovering the folder count). */
const showFolders = () => fireEvent.mouseEnter(screen.getByRole("button", { name: /\d folders?/ }));

it("right-clicking a workspace shows its menu", () => {
  render(<LeftColumn />);
  fireEvent.contextMenu(workspaceRow());
  const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
  expect(items).toEqual([
    "New chat",
    "Edit workspace…",
    "Open in VS Code",
    "Pin to top",
    "Delete workspace…",
  ]);
  expect(screen.getByRole("menu")).toHaveClass("bg-base-200");
});

it("Delete workspace asks first and only deletes on yes", async () => {
  render(<LeftColumn />);
  ask.mockResolvedValueOnce(false);
  fireEvent.contextMenu(workspaceRow());
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete workspace…" }));
  expect(ask).toHaveBeenCalledWith(
    expect.stringContaining("files are not touched"),
    expect.anything(),
  );
  expect(actions.deleteWorkspace).not.toHaveBeenCalled();
  ask.mockResolvedValueOnce(true);
  fireEvent.contextMenu(workspaceRow());
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete workspace…" }));
  await vi.waitFor(() => expect(actions.deleteWorkspace).toHaveBeenCalledWith("w1"));
});

it("a folder chip's menu toggles read-only, reveals, and removes", async () => {
  render(<LeftColumn />);
  showFolders();
  const chip = screen.getByText("rfl-infra");
  fireEvent.contextMenu(chip);
  expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
    "Reveal in Finder",
    "Make read-only",
    "Remove from workspace",
  ]);
  await userEvent.click(screen.getByRole("menuitem", { name: "Make read-only" }));
  expect(actions.setFolderReadOnly).toHaveBeenCalledWith("f2", true);
  fireEvent.contextMenu(chip);
  await userEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
  expect(revealItemInDir).toHaveBeenCalledWith("/code/rfl-infra");
  fireEvent.contextMenu(chip);
  await userEvent.click(screen.getByRole("menuitem", { name: "Remove from workspace" }));
  expect(actions.removeFolder).toHaveBeenCalledWith("f2");
});

it("the only folder can't be removed", () => {
  useWorkspacesStore.setState({ workspaces: [workspace({ folders: [workspace().folders[0]] })] });
  render(<LeftColumn />);
  showFolders();
  // The folder chip (the workspace has the same name).
  fireEvent.contextMenu(screen.getAllByText("reno-fitness-lab").at(-1) as HTMLElement);
  expect(screen.getByRole("menuitem", { name: "Remove from workspace" })).toBeDisabled();
});

it("read-only folders show a lock and offer Make writable", () => {
  const w = workspace();
  w.folders[1].readOnly = true;
  useWorkspacesStore.setState({ workspaces: [w] });
  render(<LeftColumn />);
  showFolders();
  const chip = screen.getByText("rfl-infra");
  expect(chip.parentElement).toHaveAttribute("title", expect.stringContaining("read-only"));
  fireEvent.contextMenu(chip);
  expect(screen.getByRole("menuitem", { name: "Make writable" })).toBeInTheDocument();
});

it("a chat's menu renames inline and deletes after asking", async () => {
  render(<LeftColumn />);
  const row = screen.getByRole("button", { name: /OAuth consent screen/ });
  fireEvent.contextMenu(row);
  expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
    "Rename",
    "Delete chat…",
  ]);
  await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
  const input = screen.getByRole("textbox", { name: "Chat title" });
  await userEvent.clear(input);
  await userEvent.type(input, "Consent page{Enter}");
  expect(actions.renameChat).toHaveBeenCalledWith("c1", "Consent page");
  ask.mockResolvedValueOnce(true);
  fireEvent.contextMenu(screen.getByRole("button", { name: /OAuth consent screen/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete chat…" }));
  await vi.waitFor(() => expect(actions.deleteChat).toHaveBeenCalledWith("w1", "c1"));
});

it("Edit workspace… opens the workspace dialog for that workspace", async () => {
  render(<LeftColumn />);
  fireEvent.contextMenu(workspaceRow());
  await userEvent.click(screen.getByRole("menuitem", { name: "Edit workspace…" }));
  expect(useUIStore.getState().editingWorkspaceId).toBe("w1");
});

it("Pin to top and Unpin are in the workspace menu", async () => {
  const setPinned = vi.fn(async () => {});
  useWorkspacesStore.setState({ setPinned });
  const { unmount } = render(<LeftColumn />);
  fireEvent.contextMenu(workspaceRow());
  await userEvent.click(screen.getByRole("menuitem", { name: "Pin to top" }));
  expect(setPinned).toHaveBeenCalledWith("w1", true);
  unmount();
  useWorkspacesStore.setState({ workspaces: [workspace({ pinned: true })] });
  render(<LeftColumn />);
  fireEvent.contextMenu(workspaceRow());
  await userEvent.click(screen.getByRole("menuitem", { name: "Unpin" }));
  expect(setPinned).toHaveBeenCalledWith("w1", false);
});

it("Move up and Move down reorder from the menu, hidden at the ends", async () => {
  const moveWorkspace = vi.fn(async () => {});
  useWorkspacesStore.setState({
    workspaces: [workspace(), workspace({ id: "w2", name: "api" })],
    moveWorkspace,
  });
  render(<LeftColumn />);
  fireEvent.contextMenu(workspaceRow());
  expect(screen.queryByRole("menuitem", { name: "Move up" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("menuitem", { name: "Move down" }));
  expect(moveWorkspace).toHaveBeenCalledWith("w1", "w2", "after");
});

it("a workspace with a dev command offers Start dev server in its menu", () => {
  useWorkspacesStore.setState({ workspaces: [workspace({ devCommand: "npm run dev" })] });
  render(<LeftColumn />);
  fireEvent.contextMenu(workspaceRow());
  expect(screen.getByRole("menuitem", { name: "Start dev server" })).toBeInTheDocument();
});
