import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { useUIStore } from "./store/ui";
import { useWorkspacesStore } from "./store/workspaces";
import { handle, handleChat } from "./test/backend";
import { chat, prChat, userMsg, workspace } from "./test/fixtures";

beforeEach(() => {
  useUIStore.getState().reset();
  useWorkspacesStore.setState({ workspaces: [], chatsByWorkspace: {}, expanded: {} });
  handle("theme_get", () => null);
  handle("settings_get", () => null);
  handle("settings_set", () => null);
  handle("workspace_watch", () => null);
  handle("workspace_unwatch", () => null);
  handle("git_changes", () => []);
  handle("git_branch_info", () => ({ branch: "main", base: "main", ahead: 0, behind: 0 }));
  handle("todos_list", () => []);
  handle("term_list", () => []);
  handleChat("chat_events", () => []);
  handleChat("chat_pending_access", () => []);
  handleChat("agents_status", () => ({
    claude: { installed: true, loggedIn: true },
    codex: { installed: true, signedIn: true, models: [] },
  }));
  handleChat("connections_list", () => []);
  handleChat("agents_config", () => ({
    root: "",
    exists: false,
    skills: [],
    agents: [],
    commands: [],
    agentsMd: null,
  }));
  Element.prototype.scrollIntoView = vi.fn();
});

it("renders the Forge shell with a create-workspace prompt when empty", async () => {
  handle("workspaces_list", () => []);
  render(<App />);
  expect(screen.getAllByText("Forge").length).toBeGreaterThan(0);
  expect(await screen.findByRole("button", { name: "Create a workspace" })).toBeInTheDocument();
});

it("opens the most recent chat of the first workspace on launch", async () => {
  handle("workspaces_list", () => [workspace()]);
  handleChat("chat_list", () => [chat()]);
  handleChat("chat_get", () => chat());
  render(<App />);
  await screen.findAllByText("OAuth consent screen");
  expect(useUIStore.getState().current()).toEqual({
    view: "chat",
    workspaceId: "w1",
    chatId: "c1",
  });
});

it("opening a chat from the left nav shows its messages in the shared chat view", async () => {
  const older = chat({ id: "c2", title: "Older chat", updatedAt: "2026-01-01T00:00:00Z" });
  handle("workspaces_list", () => [workspace()]);
  handleChat("chat_list", () => [chat(), older]);
  handleChat("chat_get", ({ id }) => (id === "c2" ? older : chat()));
  handleChat("chat_events", ({ id }) =>
    id === "c2" ? [userMsg("Rename the env vars", 1)] : [userMsg("Fix the consent page", 1)],
  );
  render(<App />);
  expect(await screen.findByText("Fix the consent page")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /Older chat/ }));
  expect(await screen.findByText("Rename the env vars")).toBeInTheDocument();
  expect(screen.queryByText("Fix the consent page")).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Message the agent" })).toBeInTheDocument();
});

it("the chat menu has Forge's items, review and the pull request, through the shared menu", async () => {
  handle("workspaces_list", () => [workspace()]);
  handleChat("chat_list", () => [chat()]);
  handleChat("chat_get", () => chat());
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: "Chat menu" }));
  const menu = screen.getByRole("menu");
  for (const item of [
    "Rename",
    "Skills & MCP servers",
    "Usage & cost",
    "Open in VS Code",
    "Review with OpenAI…",
    "Create pull request…",
    "Delete chat…",
  ]) {
    expect(within(menu).getByRole("menuitem", { name: item })).toBeInTheDocument();
  }
});

it("a chat with a pull request shows it in the header, the menu and a bar above the box", async () => {
  const linked = prChat({
    prNumber: 142,
    prUrl: "https://github.com/me/app/pull/142",
    prState: "Open",
  });
  handle("workspaces_list", () => [workspace()]);
  handleChat("chat_list", () => [linked]);
  handleChat("chat_get", () => linked);
  render(<App />);
  expect(
    await screen.findByRole("button", { name: "Pull request #142, Open" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Pull request" })).toHaveTextContent("#142");
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  expect(screen.getByRole("menuitem", { name: "Pull request #142" })).toBeInTheDocument();
});

it("a failed load is reported, not swallowed", async () => {
  handle("workspaces_list", () => {
    throw "database is locked";
  });
  render(<App />);
  expect(await screen.findByText(/database is locked/)).toBeInTheDocument();
});

it("shows the settings modal when settings are opened", async () => {
  handle("workspaces_list", () => []);
  render(<App />);
  await screen.findByRole("button", { name: "Create a workspace" });
  act(() => useUIStore.getState().openSettings());
  expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
});

it("Settings has the Chat tool's Models and the Terminal tool's Terminal sections", async () => {
  handle("workspaces_list", () => []);
  render(<App />);
  await screen.findByRole("button", { name: "Create a workspace" });
  act(() => useUIStore.getState().openSettings("models"));
  const dialog = within(screen.getByRole("dialog", { name: "Settings" }));
  expect(dialog.getByRole("tab", { name: "Models" })).toBeInTheDocument();
  expect(await dialog.findByRole("region", { name: "Claude Code" })).toBeInTheDocument();
  expect(dialog.getByRole("button", { name: /New chats use/ })).toBeInTheDocument();
  await userEvent.click(dialog.getByRole("tab", { name: "Terminal" }));
  expect(dialog.getByRole("slider", { name: "Text size" })).toBeInTheDocument();
  await userEvent.click(dialog.getByRole("tab", { name: "Typography" }));
  expect(dialog.getByRole("slider", { name: "Chat text size" })).toBeInTheDocument();
  expect(dialog.queryByRole("slider", { name: "Terminal text size" })).not.toBeInTheDocument();
});
