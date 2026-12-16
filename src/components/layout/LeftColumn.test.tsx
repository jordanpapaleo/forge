import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useDevServers } from "../../store/dev-servers";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { chat, prChat, workspace } from "../../test/fixtures";
import { LeftColumn } from "./LeftColumn";

const term = vi.hoisted(() => {
  let next = 0;
  return {
    open: vi.fn(async () => ({ id: `s${++next}` })),
    close: vi.fn(async () => {}),
    exists: vi.fn(async () => true),
    onExit: () => () => {},
  };
});
vi.mock("../../lib/terminal", () => ({
  forgeTerminalBackend: term,
  openTerminalTab: vi.fn(),
}));

beforeEach(() => {
  useDevServers.setState({ running: {} });
  useUIStore.getState().reset();
  useWorkspacesStore.setState({ workspaces: [], chatsByWorkspace: {}, expanded: {} });
});

it("empty state shows the brand, actions and only the New workspace action", async () => {
  render(<LeftColumn />);
  expect(screen.getByText("Forge")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /New chat/ })).toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "New workspace" }));
  expect(useUIStore.getState().newWorkspaceOpen).toBe(true);
});

it("a workspace row expands to show its chats; its folders show on hovering the count", async () => {
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [chat()] } });
  render(<LeftColumn />);
  const row = screen.getByRole("button", { name: "reno-fitness-lab" });
  expect(row).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(row);
  expect(row).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: /OAuth consent screen/ })).toBeInTheDocument();
  // Only the count shows, not each folder.
  expect(screen.queryByText("rfl-infra")).not.toBeInTheDocument();
  const count = screen.getByRole("button", { name: "2 folders" });
  await userEvent.hover(count);
  const list = screen.getByRole("group", { name: "Folders in reno-fitness-lab" });
  expect(within(list).getByText("rfl-infra")).toBeInTheDocument();
  expect(within(list).getByText("reno-fitness-lab")).toBeInTheDocument();
  await userEvent.unhover(count);
  expect(screen.queryByRole("group", { name: /Folders in/ })).not.toBeInTheDocument();
});

it("clicking the folder count keeps the list open until clicked again", async () => {
  useWorkspacesStore.setState({ workspaces: [workspace()] });
  render(<LeftColumn />);
  const count = screen.getByRole("button", { name: "2 folders" });
  await userEvent.click(count);
  await userEvent.unhover(count);
  expect(screen.getByRole("group", { name: "Folders in reno-fitness-lab" })).toBeInTheDocument();
  await userEvent.click(count);
  expect(screen.queryByRole("group", { name: /Folders in/ })).not.toBeInTheDocument();
});

it("the active chat is marked current and clicking a chat navigates", async () => {
  useWorkspacesStore.setState({
    workspaces: [workspace()],
    chatsByWorkspace: { w1: [chat(), chat({ id: "c2", title: "Second" })] },
    expanded: { w1: true },
  });
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  render(<LeftColumn />);
  expect(screen.getByRole("button", { name: /OAuth consent screen/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await userEvent.click(screen.getByRole("button", { name: /Second/ }));
  expect(useUIStore.getState().current()).toEqual({
    view: "chat",
    workspaceId: "w1",
    chatId: "c2",
  });
});

it("a running chat shows a spinner and a missing folder shows a warning", () => {
  const w = workspace();
  w.folders[1].exists = false;
  useWorkspacesStore.setState({
    workspaces: [w],
    chatsByWorkspace: { w1: [chat({ status: "running" })] },
    expanded: { w1: true },
  });
  render(<LeftColumn />);
  const row = screen.getByRole("button", { name: /OAuth consent screen/ });
  expect(within(row).getByLabelText("Working")).toBeInTheDocument();
  fireEvent.mouseEnter(screen.getByRole("button", { name: "2 folders" }));
  expect(screen.getByTitle("Folder missing: /code/rfl-infra")).toBeInTheDocument();
});

it.each([
  ["idle", "Idle", "neutral"],
  ["running", "Working", "busy"],
  ["needsInput", "Needs attention: waiting for you", "warning"],
  ["error", "Needs attention: the agent hit an error", "error"],
] as const)("a %s chat shows %s at the far right of its row", (status, label, tone) => {
  useWorkspacesStore.setState({
    workspaces: [workspace()],
    chatsByWorkspace: { w1: [chat({ status })] },
    expanded: { w1: true },
  });
  render(<LeftColumn />);
  const row = screen.getByRole("button", { name: /OAuth consent screen/ });
  const badge = within(row).getByRole("img", { name: label });
  expect(row.lastElementChild).toBe(badge);
  expect(badge).toHaveClass("vt-status-dot", `vt-status-${tone}`);
});

it("the Workspaces window no longer holds the Settings gear", () => {
  render(<LeftColumn />);
  expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
  expect(screen.queryByText("Claude Code")).not.toBeInTheDocument();
});

it("a chat with a PR shows its number colored by state", () => {
  useWorkspacesStore.setState({
    workspaces: [workspace()],
    chatsByWorkspace: {
      w1: [
        prChat({ prNumber: 142, prUrl: "u", prState: "Open" }),
        prChat({ prNumber: 139, prUrl: "u", prState: "Merged" }, { id: "c2", title: "Merged one" }),
        prChat({ prNumber: 137, prUrl: "u", prState: "Draft" }, { id: "c3", title: "Draft one" }),
      ],
    },
    expanded: { w1: true },
  });
  render(<LeftColumn />);
  expect(screen.getByText("#142")).toHaveClass("text-success");
  expect(screen.getByText("#139")).toHaveClass("text-primary");
  expect(screen.getByText("#137")).toHaveClass("text-muted");
});

it("an OpenAI chat is labeled with its model family", () => {
  useWorkspacesStore.setState({
    workspaces: [workspace()],
    chatsByWorkspace: { w1: [chat({ runtime: "codex" }), chat({ id: "c2", title: "Claude one" })] },
    expanded: { w1: true },
  });
  render(<LeftColumn />);
  expect(screen.getAllByLabelText("Runtime: OpenAI")).toHaveLength(1);
});

it("each workspace row has its own New chat button", async () => {
  const createChat = vi.fn(async () => chat());
  const w2 = workspace({ id: "w2", name: "helm" });
  useWorkspacesStore.setState({
    workspaces: [workspace(), w2],
    chatsByWorkspace: { w1: [], w2: [] },
    expanded: {},
    createChat,
  });
  render(<LeftColumn />);
  await userEvent.click(screen.getByRole("button", { name: "New chat in helm" }));
  expect(createChat).toHaveBeenCalledWith("w2");
  expect(useWorkspacesStore.getState().expanded.w2).toBe(true);
});

it("a workspace's right-click menu also offers New chat", async () => {
  const createChat = vi.fn(async () => chat());
  useWorkspacesStore.setState({
    workspaces: [workspace()],
    chatsByWorkspace: { w1: [] },
    createChat,
  });
  render(<LeftColumn />);
  fireEvent.contextMenu(screen.getByRole("button", { name: /^reno-fitness-lab/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: "New chat" }));
  expect(createChat).toHaveBeenCalledWith("w1");
});

it("a workspace whose chats haven't loaded yet renders without looping", () => {
  // No entry in chatsByWorkspace for w1: the selector must fall back to a
  // stable empty list, or the row re-renders forever.
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: {} });
  render(<LeftColumn />);
  expect(screen.getByText(workspace().name)).toBeInTheDocument();
});

describe("dev server", () => {
  it("a workspace without a dev command shows no play button", () => {
    useWorkspacesStore.setState({ workspaces: [workspace()] });
    render(<LeftColumn />);
    expect(screen.queryByRole("button", { name: /dev server/ })).not.toBeInTheDocument();
  });

  it("play starts the server; the row then shows stop, which stops it", async () => {
    useWorkspacesStore.setState({ workspaces: [workspace({ devCommand: "npm run dev" })] });
    render(<LeftColumn />);
    await userEvent.click(
      screen.getByRole("button", { name: "Start dev server for reno-fitness-lab" }),
    );
    expect(term.open).toHaveBeenCalledWith(expect.objectContaining({ command: "npm run dev" }));
    const stop = await screen.findByRole("button", {
      name: "Stop dev server for reno-fitness-lab",
    });
    await userEvent.click(stop);
    expect(term.close).toHaveBeenCalled();
    expect(
      await screen.findByRole("button", { name: "Start dev server for reno-fitness-lab" }),
    ).toBeInTheDocument();
  });
});

describe("order", () => {
  it("pinned workspaces show a pin", () => {
    useWorkspacesStore.setState({
      workspaces: [workspace({ pinned: true }), workspace({ id: "w2", name: "api" })],
    });
    render(<LeftColumn />);
    expect(screen.getAllByLabelText("Pinned")).toHaveLength(1);
  });

  it("dragging a workspace onto another moves it there", () => {
    const moveWorkspace = vi.fn(async () => {});
    useWorkspacesStore.setState({
      workspaces: [workspace(), workspace({ id: "w2", name: "api" })],
      moveWorkspace,
    });
    render(<LeftColumn />);
    const api = screen.getByRole("button", { name: "api" }).closest("[draggable]") as HTMLElement;
    const rfl = screen
      .getByRole("button", { name: "reno-fitness-lab" })
      .closest("[draggable]") as HTMLElement;
    fireEvent.dragStart(api);
    fireEvent.dragOver(rfl, { clientY: -1 });
    fireEvent.drop(rfl, { clientY: -1 });
    expect(moveWorkspace).toHaveBeenCalledWith("w2", "w1", "before");
  });
});
