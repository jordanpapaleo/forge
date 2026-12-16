import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forgeLayout } from "../../store/layout";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { chat, workspace } from "../../test/fixtures";
import { AppToolbar } from "./AppToolbar";

const opener = vi.hoisted(() => ({
  openUrl: vi.fn(async () => {}),
  revealItemInDir: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/plugin-opener", () => opener);

beforeEach(() => {
  opener.openUrl.mockClear();
  useUIStore.getState().reset();
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [chat()] } });
});

it("panel toggles reflect and change layout state", async () => {
  render(<AppToolbar />);
  const left = screen.getByRole("button", { name: "Toggle left panel" });
  expect(left).toHaveAttribute("aria-pressed", String(forgeLayout.getState().left?.open));
  await userEvent.click(left);
  expect(left).toHaveAttribute("aria-pressed", String(forgeLayout.getState().left?.open));
  expect(screen.getByRole("button", { name: "Toggle right panel" })).toHaveAttribute(
    "aria-pressed",
  );
});

it("Back and Forward are disabled at the ends of history", () => {
  render(<AppToolbar />);
  expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
});

it("shows workspace / chat title with the chat title emphasized", () => {
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  render(<AppToolbar />);
  expect(screen.getByText("reno-fitness-lab")).toBeInTheDocument();
  const title = screen.getByText("OAuth consent screen");
  expect(title).toHaveClass("font-semibold");
  expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
});

it("Open in VS Code opens the current workspace", async () => {
  const { handle, backend } = await import("../../test/backend");
  handle("workspace_open_in_vscode", () => null);
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  render(<AppToolbar />);
  await userEvent.click(screen.getByRole("button", { name: "Open in VS Code" }));
  expect(backend.calls).toContainEqual({
    cmd: "workspace_open_in_vscode",
    args: { workspaceId: "w1" },
  });
});

it("Open in VS Code is hidden with no workspace", () => {
  render(<AppToolbar />);
  expect(screen.queryByRole("button", { name: "Open in VS Code" })).not.toBeInTheDocument();
});

it("the GitHub pill opens this workspace's repository on GitHub and explains its dot", async () => {
  const { handle } = await import("../../test/backend");
  handle("gh_status", () => ({
    installed: true,
    host: "github.com",
    loggedIn: true,
    repo: "o/r",
    reason: null,
    knownHost: true,
  }));
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  render(<AppToolbar />);
  const pill = await screen.findByRole("button", { name: "Open o/r on GitHub" });
  expect(pill).toHaveAttribute(
    "title",
    "Open o/r on github.com. Green dot: the GitHub CLI is signed in, so pull requests and checks work.",
  );
  expect(pill).toHaveClass("vt-status-pill");
  expect(pill.querySelector(".vt-status-ok")).toBeInTheDocument();
  await userEvent.click(pill);
  expect(opener.openUrl).toHaveBeenCalledWith("https://github.com/o/r");
});

it("signed out, the GitHub pill explains the grey dot and opens Settings › Git", async () => {
  const { handle } = await import("../../test/backend");
  handle("gh_status", () => ({
    installed: true,
    host: "github.com",
    loggedIn: false,
    repo: "o/r",
    reason: null,
    knownHost: true,
  }));
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  render(<AppToolbar />);
  const pill = await screen.findByRole("button", { name: "GitHub: not signed in" });
  expect(pill).toHaveAttribute(
    "title",
    "Grey dot: the GitHub CLI isn't signed in to github.com. Click to sign in (Settings › Git).",
  );
  expect(pill.querySelector(".vt-status-neutral")).toBeInTheDocument();
  await userEvent.click(pill);
  expect(opener.openUrl).not.toHaveBeenCalled();
  expect(useUIStore.getState().settingsTab).toBe("git");
});

describe("project notes pill", () => {
  const withNotes = (helm: boolean) =>
    useWorkspacesStore.setState({
      workspaces: [
        workspace({
          notes: [{ path: "/notes/forge", exists: true, helm, name: helm ? "Forge" : "forge" }],
        }),
      ],
      chatsByWorkspace: { w1: [chat()] },
    });

  it("a linked Helm project shows Helm · name and reveals the folder", async () => {
    withNotes(true);
    useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
    render(<AppToolbar />);
    const pill = screen.getByRole("button", { name: "Helm · Forge" });
    expect(pill).toHaveAttribute("title", "Project notes: /notes/forge — show in Finder");
    expect(pill.querySelector(".vt-status-ok")).toBeInTheDocument();
    await userEvent.click(pill);
    expect(opener.revealItemInDir).toHaveBeenCalledWith("/notes/forge");
  });

  it("each linked notes folder gets its own pill", () => {
    useWorkspacesStore.setState({
      workspaces: [
        workspace({
          notes: [
            { path: "/notes/forge", exists: true, helm: true, name: "Forge" },
            { path: "/docs/specs", exists: false, helm: false, name: "specs" },
          ],
        }),
      ],
      chatsByWorkspace: { w1: [chat()] },
    });
    useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
    render(<AppToolbar />);
    expect(screen.getByRole("button", { name: "Helm · Forge" })).toBeInTheDocument();
    const missing = screen.getByRole("button", { name: "Notes · specs" });
    expect(missing).toHaveAttribute("title", "Project notes folder missing: /docs/specs");
  });

  it("plain notes show Notes · name; no link shows no pill", () => {
    withNotes(false);
    useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
    const { unmount } = render(<AppToolbar />);
    expect(screen.getByRole("button", { name: "Notes · forge" })).toBeInTheDocument();
    unmount();
    useWorkspacesStore.setState({ workspaces: [workspace()] });
    render(<AppToolbar />);
    expect(screen.queryByRole("button", { name: /Notes ·|Helm ·/ })).not.toBeInTheDocument();
  });
});
