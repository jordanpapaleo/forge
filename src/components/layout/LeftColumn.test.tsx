import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { chat, prChat, workspace } from "../../test/fixtures";
import { LeftColumn } from "./LeftColumn";

beforeEach(() => {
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

it("a workspace row expands to show folder chips and chats", async () => {
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [chat()] } });
  render(<LeftColumn />);
  const row = screen.getByRole("button", { name: /reno-fitness-lab.*2 folders/ });
  expect(row).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(row);
  expect(row).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("rfl-infra")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /OAuth consent screen/ })).toBeInTheDocument();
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
