import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCodexStore } from "../../store/codex";
import { useConnectionsStore } from "../../store/connections";
import { maybeOpenSetup } from "../../store/setup";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { backend, handle } from "../../test/backend";
import { chat, workspace } from "../../test/fixtures";
import { SetupView } from "./SetupView";

const pick = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: (...args: unknown[]) => pick(...args) }));

const claudeIn = {
  installed: true,
  path: "/bin/claude",
  version: "2",
  loggedIn: true,
  authMethod: "claude.ai",
  email: null,
  plan: "max",
};
const codexOut = { installed: true, version: "1", signedIn: false, plan: null, models: [] };

beforeEach(() => {
  pick.mockReset();
  useUIStore.getState().reset();
  useUIStore.getState().openSetup();
  useCodexStore.setState({ status: null, signingIn: false });
  useConnectionsStore.setState({ views: [], checks: {}, loaded: false });
  useWorkspacesStore.setState({ workspaces: [], chatsByWorkspace: {} });
  handle("claude_status", () => claudeIn);
  handle("codex_status", () => codexOut);
  handle("connections_list", () => []);
  handle("settings_set", () => null);
  handle("workspace_create", ({ input }) =>
    workspace({ id: "w9", name: (input as { name: string }).name }),
  );
  handle("chat_create", () => chat({ id: "c9", workspaceId: "w9" }));
  handle("gh_status", () => ({
    installed: true,
    host: "github.com",
    loggedIn: true,
    repo: "me/app",
    reason: null,
    knownHost: true,
  }));
});

describe("when setup opens", () => {
  it("opens at startup with no workspaces and setup not done", async () => {
    useUIStore.getState().reset();
    handle("settings_get", () => null);
    await maybeOpenSetup();
    expect(useUIStore.getState().setupOpen).toBe(true);
  });

  it("stays closed once done, or when workspaces exist", async () => {
    useUIStore.getState().reset();
    handle("settings_get", ({ key }) => (key === "setup.done" ? "1" : null));
    await maybeOpenSetup();
    expect(useUIStore.getState().setupOpen).toBe(false);
    handle("settings_get", () => null);
    useWorkspacesStore.setState({ workspaces: [workspace()] });
    await maybeOpenSetup();
    expect(useUIStore.getState().setupOpen).toBe(false);
  });
});

it("Continue waits for a ready model; a signed-in Claude counts", async () => {
  handle("claude_status", () => ({ ...claudeIn, loggedIn: false }));
  render(<SetupView />);
  expect(screen.getByRole("heading", { name: "Welcome to Forge" })).toBeInTheDocument();
  const claude = screen.getByRole("region", { name: "Claude" });
  expect(await within(claude).findByText("Not signed in")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  handle("claude_status", () => claudeIn);
  await userEvent.click(screen.getByRole("button", { name: "Recheck Claude" }));
  expect(await within(claude).findByText("Signed in")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
});

it("a saved connection also counts as a ready model", async () => {
  handle("claude_status", () => ({ ...claudeIn, loggedIn: false }));
  handle("connections_list", () => [
    {
      connection: {
        id: "gw",
        name: "Work gateway",
        style: "anthropic",
        baseUrl: "https://gw/anthropic",
        signIn: "none",
        models: [],
        preset: "gateway",
      },
      hasKey: false,
    },
  ]);
  handle("connection_test", () => ({ reachable: true, models: [], error: null }));
  render(<SetupView />);
  expect(await screen.findByText("Work gateway")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
});

it("walks through creating a workspace and opens it", async () => {
  render(<SetupView />);
  await userEvent.click(await screen.findByRole("button", { name: "Continue" }));
  expect(screen.getByRole("heading", { name: "Create a workspace" })).toBeInTheDocument();
  const next = screen.getByRole("button", { name: "Continue" });
  expect(next).toBeDisabled();
  await userEvent.type(screen.getByRole("textbox", { name: "Workspace name" }), "app");
  expect(next).toBeDisabled();
  pick.mockResolvedValueOnce(["/code/app"]);
  await userEvent.click(screen.getByRole("button", { name: "Add folder…" }));
  expect(await screen.findByText("/code/app")).toBeInTheDocument();
  await userEvent.click(next);
  expect(backend.calls.find((c) => c.cmd === "workspace_create")?.args.input).toMatchObject({
    name: "app",
    folders: [{ path: "/code/app", readOnly: false }],
  });
  expect(await screen.findByRole("heading", { name: "Connect your tools" })).toBeInTheDocument();
  const gh = await screen.findByRole("region", { name: "GitHub" });
  expect(await within(gh).findByText("Signed in · me/app")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Open workspace" }));
  expect(backend.calls).toContainEqual({
    cmd: "settings_set",
    args: { key: "setup.done", value: "1" },
  });
  expect(useUIStore.getState().setupOpen).toBe(false);
  expect(useUIStore.getState().current()).toEqual({
    view: "chat",
    workspaceId: "w9",
    chatId: "c9",
  });
});

it("Skip setup marks it done and closes", async () => {
  render(<SetupView />);
  await userEvent.click(screen.getByRole("button", { name: "Skip setup" }));
  expect(backend.calls).toContainEqual({
    cmd: "settings_set",
    args: { key: "setup.done", value: "1" },
  });
  expect(useUIStore.getState().setupOpen).toBe(false);
});

it("Back returns to the previous step", async () => {
  render(<SetupView />);
  await userEvent.click(await screen.findByRole("button", { name: "Continue" }));
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByRole("heading", { name: "Connect a model" })).toBeInTheDocument();
});
