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

const ranCommand = (status: "Done" | "Failed", outputExcerpt: string, target = "npm test") => [
  userMsg("go", 1),
  stored(2, {
    type: "stepStarted",
    stepId: "s1",
    kind: "Terminal",
    target,
    toolName: "Bash",
  }),
  stored(3, {
    type: "stepFinished",
    stepId: "s1",
    status,
    linesAdded: 0,
    linesRemoved: 0,
    outputExcerpt,
  }),
  turnDone(4),
];

const terminalTabs = () =>
  Object.values(dockFor("w1").getState().groups)
    .flatMap((g) => g.tabs)
    .filter((t) => t.tool === "terminal");

describe("Open on a command the agent ran", () => {
  it("Open on a Terminal step never calls openTerminalTab with a command", async () => {
    const heredoc = "cat > src/app.ts <<'EOF'";
    await show(chat(), ranCommand("Done", "ok", heredoc));
    const before = terminalTabs();
    await userEvent.click(screen.getByRole("button", { name: /^Open output of / }));
    // Nothing runs: no new Terminal tab, none carrying a command, no panel opened.
    expect(terminalTabs()).toEqual(before);
    expect(terminalTabs().filter((t) => (t.data as { command?: string })?.command)).toEqual([]);
    expect(usePanelStore.getState().byWorkspace.w1?.open).not.toBe(true);
    expect(backend.calls.map((c) => c.cmd)).not.toContainEqual(expect.stringMatching(/terminal/));
  });

  it("Open shows the recorded output", async () => {
    await show(chat(), ranCommand("Done", "Tests: 12 passed"));
    await userEvent.click(screen.getByRole("button", { name: /^Open output of / }));
    const dialog = within(screen.getByRole("dialog", { name: "Command the agent ran" }));
    expect(dialog.getByLabelText("Command")).toHaveTextContent("npm test");
    expect(dialog.getByLabelText("Output")).toHaveTextContent("Tests: 12 passed");
    // Read-only: no way to run it from here.
    expect(dialog.queryByRole("button", { name: /run/i })).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a failed or denied command opens read-only too, and says nothing was recorded", async () => {
    await show(chat(), ranCommand("Failed", ""));
    const before = terminalTabs();
    await userEvent.click(screen.getByRole("button", { name: /^Open output of / }));
    const dialog = within(screen.getByRole("dialog", { name: "Command the agent ran" }));
    expect(dialog.getByText("No output was recorded.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(terminalTabs()).toEqual(before);
  });

  it("says when the command and the output were shortened", async () => {
    const long = `${"x".repeat(120)}…`;
    await show(chat(), ranCommand("Done", "head\n…\ntail", long));
    await userEvent.click(screen.getByRole("button", { name: /^Open output of / }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getAllByText("(shortened)")).toHaveLength(2);
  });

  it("a whole command and output carry no shortened note", async () => {
    await show(chat(), ranCommand("Done", "all of it"));
    await userEvent.click(screen.getByRole("button", { name: /^Open output of / }));
    expect(within(screen.getByRole("dialog")).queryByText("(shortened)")).toBeNull();
  });

  it("the dialog takes focus, keeps it, and gives it back to Open", async () => {
    await show(chat(), ranCommand("Done", "Tests: 12 passed"));
    const opener = screen.getByRole("button", { name: /^Open output of / });
    await userEvent.click(opener);
    const dialogEl = screen.getByRole("dialog", { name: "Command the agent ran" });
    // Rendered outside the chat (a portal on body), modal, focus on Close.
    expect(dialogEl.parentElement?.parentElement).toBe(document.body);
    expect(dialogEl).toHaveAttribute("aria-modal", "true");
    // The accessible name includes the visible "Open" and says which command.
    expect(opener).toHaveAccessibleName("Open output of npm test");
    // A click on the dialog's own text keeps focus inside it.
    expect(dialogEl).toHaveAttribute("tabindex", "-1");
    const dialog = within(dialogEl);
    const close = dialog.getByRole("button", { name: "Close" });
    expect(close).toHaveFocus();
    // Tab cycles inside: the output (scrollable, focusable) and Close.
    const output = dialog.getByLabelText("Output").querySelector("pre");
    await userEvent.tab();
    expect(output).toHaveFocus();
    await userEvent.tab();
    expect(close).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(output).toHaveFocus();
    // Escape stays with the dialog and closes it; focus returns to the opener.
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    await userEvent.keyboard("{Escape}");
    window.removeEventListener("keydown", outer);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    expect(opener).toHaveFocus();
  });

  it("clicking the backdrop closes the dialog; clicking inside doesn't", async () => {
    await show(chat(), ranCommand("Done", "ok"));
    await userEvent.click(screen.getByRole("button", { name: /^Open output of / }));
    const dialogEl = screen.getByRole("dialog");
    await userEvent.click(within(dialogEl).getByLabelText("Command"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.click(dialogEl.parentElement as HTMLElement);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a command still running has no Open (nothing is recorded yet)", async () => {
    await show(chat(), ranCommand("Done", "").slice(0, 2));
    expect(screen.getByTitle("npm test")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Open output of / })).toBeNull();
  });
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
