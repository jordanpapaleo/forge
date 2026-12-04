// Forge's pieces of the shared chat view, given through its slots and props.
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const ask = vi.fn();
const pick = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: (...a: unknown[]) => ask(...a),
  open: (...a: unknown[]) => pick(...a),
}));

import { chatStore } from "../../store/chats";
import { dockFor, forgeDocks } from "../../store/dock";
import { usePanelStore } from "../../store/panel";
import { useSettingsStore } from "../../store/settings";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { backend, callsOf, chatCmd, handle, handleChat } from "../../test/backend";
import { chat, loadChat, prChat, stored, turnDone, userMsg, workspace } from "../../test/fixtures";
import { FORGE_PLACEHOLDER, ForgeChatView } from "./ForgeChatView";

const codex = { installed: true, version: "1", signedIn: true, plan: "plus", models: [] };

beforeEach(() => {
  vi.clearAllMocks();
  forgeDocks.clear();
  usePanelStore.setState({ byWorkspace: {} });
  useUIStore.getState().reset();
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  useWorkspacesStore.setState({ workspaces: [workspace()] });
  useSettingsStore.setState({ defaultModel: "claude-code||" });
  Element.prototype.scrollIntoView = vi.fn();
  handle("git_branch_info", () => ({
    branch: "feat/oauth",
    base: "main",
    ahead: 0,
    hasUpstream: true,
  }));
  handleChat("agents_status", () => ({ claude: { installed: true, loggedIn: true }, codex }));
  handleChat("connections_list", () => []);
  handleChat("agents_config", () => ({
    root: "",
    exists: false,
    skills: [],
    agents: [],
    commands: [],
    agentsMd: null,
  }));
  handleChat("chat_send", () => null);
});

const show = async (c = chat(), events = [userMsg("Fix the consent page", 1)]) => {
  await loadChat(c, events);
  render(<ForgeChatView chatId={c.id} />);
  await screen.findByRole("textbox", { name: "Message the agent" });
};

const openMenu = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  return within(screen.getByRole("menu"));
};

it("uses Forge's composer hint and shows the primary folder's branch", async () => {
  await show();
  expect(screen.getByRole("textbox", { name: "Message the agent" })).toHaveAttribute(
    "placeholder",
    FORGE_PLACEHOLDER,
  );
  expect(await screen.findByLabelText("Branch")).toHaveTextContent("feat/oauth");
  expect(backend.calls.find((c) => c.cmd === "git_branch_info")?.args).toEqual({
    folderId: workspace().folders[0].id,
  });
});

it("a new chat starts on the workspace's default model, else the app's", async () => {
  useWorkspacesStore.setState({ workspaces: [workspace({ modelOverride: "claude-code|m-ws|" })] });
  await show(chat(), []);
  await userEvent.type(screen.getByRole("textbox", { name: "Message the agent" }), "go{Enter}");
  expect(callsOf(chatCmd("chat_send"))[0]?.args.opts).toEqual({
    model: "m-ws",
    mode: "agent",
    connection: null,
  });
});

it("the context meter opens the Usage tool", async () => {
  await show(chat(), [userMsg("go", 1), turnDone(2, { requestInputTokens: 5 })]);
  await userEvent.click(screen.getByRole("button", { name: /context — show usage/ }));
  expect(usePanelStore.getState().byWorkspace.w1).toMatchObject({ tab: "usage", open: true });
});

it("Open on a command the agent ran opens a new Terminal tab running it", async () => {
  await show(chat(), [
    userMsg("go", 1),
    stored(2, {
      type: "stepStarted",
      stepId: "s1",
      kind: "Terminal",
      target: "npm test",
      toolName: "Bash",
    }),
    stored(3, {
      type: "stepFinished",
      stepId: "s1",
      status: "Done",
      linesAdded: 0,
      linesRemoved: 0,
      outputExcerpt: "ok",
    }),
    turnDone(4),
  ]);
  await userEvent.click(screen.getByRole("button", { name: "Open npm test in Terminal" }));
  expect(usePanelStore.getState().byWorkspace.w1).toMatchObject({ open: true });
  const tabs = Object.values(dockFor("w1").getState().groups).flatMap((g) => g.tabs);
  expect(tabs).toContainEqual(
    expect.objectContaining({
      tool: "terminal",
      data: expect.objectContaining({ command: "npm test" }),
    }),
  );
});

it("signed out of ChatGPT, the model picker's sign-in opens Settings › Models", async () => {
  handleChat("agents_status", () => ({
    claude: { installed: true, loggedIn: true },
    codex: { ...codex, signedIn: false },
  }));
  await show(chat(), []);
  await userEvent.click(screen.getByRole("button", { name: /^Model:/ }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Sign in with ChatGPT…" }));
  expect(useUIStore.getState()).toMatchObject({ settingsOpen: true, settingsTab: "models" });
});

describe("the chat menu", () => {
  it("Usage & cost opens the Usage tool; Open in VS Code opens the workspace", async () => {
    handle("workspace_open_in_vscode", () => null);
    await show();
    await userEvent.click((await openMenu()).getByRole("menuitem", { name: "Usage & cost" }));
    expect(usePanelStore.getState().byWorkspace.w1).toMatchObject({ tab: "usage", open: true });
    await userEvent.click((await openMenu()).getByRole("menuitem", { name: "Open in VS Code" }));
    expect(backend.calls).toContainEqual({
      cmd: "workspace_open_in_vscode",
      args: { workspaceId: "w1" },
    });
  });

  it("an OpenAI chat offers a review by Claude", async () => {
    await show(chat({ runtime: "codex" }));
    expect((await openMenu()).getByRole("menuitem", { name: "Review with Claude…" })).toBeVisible();
  });

  it("the pull request item opens the PR tool", async () => {
    await show();
    await userEvent.click(
      (await openMenu()).getByRole("menuitem", { name: "Create pull request…" }),
    );
    expect(usePanelStore.getState().byWorkspace.w1).toMatchObject({ tab: "pr", open: true });
  });

  it("renaming updates the chat's row in the left nav", async () => {
    handleChat("chat_rename", () => null);
    await show();
    await userEvent.click((await openMenu()).getByRole("menuitem", { name: "Rename" }));
    const box = screen.getByRole("textbox", { name: "Chat title" });
    await userEvent.clear(box);
    await userEvent.type(box, "Consent page{Enter}");
    expect(callsOf(chatCmd("chat_rename"))[0]?.args).toEqual({ id: "c1", title: "Consent page" });
    expect(useWorkspacesStore.getState().chatsByWorkspace.w1[0].title).toBe("Consent page");
  });

  it("deleting asks first, then leaves the chat for its workspace", async () => {
    handleChat("chat_delete", () => null);
    ask.mockResolvedValue(true);
    await show();
    await userEvent.click((await openMenu()).getByRole("menuitem", { name: "Delete chat…" }));
    await vi.waitFor(() => expect(callsOf(chatCmd("chat_delete"))).toHaveLength(1));
    expect(ask).toHaveBeenCalledWith(expect.stringContaining("OAuth consent screen"), {
      title: "Delete chat",
      kind: "warning",
    });
    await vi.waitFor(() =>
      expect(useUIStore.getState().current()).toEqual({ view: "workspace", workspaceId: "w1" }),
    );
    expect(useWorkspacesStore.getState().chatsByWorkspace.w1).toEqual([]);
  });
});

describe("a chat with a pull request", () => {
  const linked = () =>
    prChat({ prNumber: 142, prUrl: "https://github.com/o/r/pull/142", prState: "Merged" });

  it("shows a pill in the header that opens the PR tool", async () => {
    await show(linked());
    const pill = screen.getByRole("button", { name: "Pull request #142, Merged" });
    expect(pill).toHaveClass("text-primary");
    await userEvent.click(pill);
    expect(usePanelStore.getState().byWorkspace.w1).toMatchObject({ tab: "pr", open: true });
  });

  it("shows a bar above the chat box that opens it on GitHub", async () => {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await show(linked());
    const bar = screen.getByRole("region", { name: "Pull request" });
    expect(bar).toHaveTextContent("#142");
    expect(bar).toHaveTextContent("Merged");
    await userEvent.click(within(bar).getByRole("button", { name: "Open on GitHub" }));
    expect(openUrl).toHaveBeenCalledWith("https://github.com/o/r/pull/142");
  });

  it("follows the chat when the PR is linked later", async () => {
    await show();
    expect(screen.queryByRole("region", { name: "Pull request" })).not.toBeInTheDocument();
    act(() => chatStore().upsertChat(linked()));
    expect(screen.getByRole("region", { name: "Pull request" })).toBeInTheDocument();
  });
});
