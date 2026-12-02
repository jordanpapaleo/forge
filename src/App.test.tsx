import { act, render, screen } from "@testing-library/react";
import App from "./App";
import { useUIStore } from "./store/ui";
import { useWorkspacesStore } from "./store/workspaces";
import { handle } from "./test/backend";
import { chat, workspace } from "./test/fixtures";

beforeEach(() => {
  useUIStore.getState().reset();
  useWorkspacesStore.setState({ workspaces: [], chatsByWorkspace: {}, expanded: {} });
  handle("theme_get", () => null);
  handle("settings_get", () => null);
  handle("chat_events", () => []);
  handle("workspace_watch", () => null);
  handle("workspace_unwatch", () => null);
  handle("git_changes", () => []);
  handle("term_list", () => []);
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
  handle("chats_list", () => [chat()]);
  render(<App />);
  await screen.findAllByText("OAuth consent screen");
  expect(useUIStore.getState().current()).toEqual({
    view: "chat",
    workspaceId: "w1",
    chatId: "c1",
  });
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
