import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emitRefresh } from "../../lib/scoped-query";
import { findChat, prOf } from "../../store/chats";
import { activeTool, dockFor, forgeDocks } from "../../store/dock";
import { NO_WORKSPACE, openPanel, usePanelStore } from "../../store/panel";
import { useToastStore } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { backend, callsOf, chatCmd, handle, handleChat } from "../../test/backend";
import {
  chat,
  editStep,
  loadChat,
  prChat,
  seedChats,
  turnDone,
  unsigned,
  userMsg,
  workspace,
} from "../../test/fixtures";
import { RightPanel } from "./RightPanel";

// The shared terminal engine is one per app and listens once, so keep its
// event listeners across the per-test backend reset (see test/setup.ts).
const lasting = vi.hoisted(() => new Map<string, Set<(event: { payload: unknown }) => void>>());
vi.mock("@tauri-apps/api/event", async () => {
  const { listenFor } = await import("../../test/backend");
  return {
    listen: async (name: string, listener: (event: { payload: unknown }) => void) => {
      if (name.startsWith("voltron-terminal://")) {
        const set = lasting.get(name) ?? new Set();
        lasting.set(name, set);
        set.add(listener);
        return () => set.delete(listener);
      }
      return listenFor(name, listener);
    },
  };
});
const emitTerminal = (name: string, payload: unknown) => {
  for (const l of lasting.get(name) ?? []) l({ payload });
};

// The shared terminal runs the real xterm (it lives in Voltron's dependencies).
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

function terminalBackend() {
  handle("plugin:voltron-terminal|open", (args) => ({ id: "t1", title: args.command ?? "zsh" }));
  handle("plugin:voltron-terminal|list", () => []);
  handle("plugin:voltron-terminal|buffer", () => "");
  handle("plugin:voltron-terminal|resize", () => null);
}

beforeEach(() => {
  localStorage.clear();
  forgeDocks.clear();
  useUIStore.getState().reset();
  usePanelStore.setState({ byWorkspace: {} });
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [chat()] } });
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
});

it("lists its tools under + in the configured order", async () => {
  terminalBackend();
  render(<RightPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  // Each item's name is its first text span (a greyed item also shows why).
  const names = screen.getAllByRole("menuitem").map((m) => m.querySelector("span")?.textContent);
  expect(names).toEqual(["Chat", "To do", "Terminal", "Files", "Usage", "Changes", "PR"]);
});

it("opens a new chat in the workspace from + › Chat", async () => {
  terminalBackend();
  let created: unknown;
  handle("plugin:voltron-chat|chat_create", (args) => {
    created = args;
    return { ...chat(), id: "c2", title: "" };
  });
  render(<RightPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Chat" }));
  await waitFor(() => expect(created).toBeTruthy());
  expect(JSON.stringify(created)).toContain('"scope":"w1"');
  expect(activeTool(dockFor("w1"))).toBe("chat");
});

it("starts on a shared Terminal in the workspace's main folder", async () => {
  terminalBackend();
  render(<RightPanel />);
  await waitFor(() =>
    expect(backend.calls.filter((c) => c.cmd === "plugin:voltron-terminal|open")).toEqual([
      {
        cmd: "plugin:voltron-terminal|open",
        args: { scope: "w1", cwd: "/code/reno-fitness-lab", command: null },
      },
    ]),
  );
});

it("opening a tool is remembered for the current workspace", async () => {
  render(<RightPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Files" }));
  expect(activeTool(dockFor("w1"))).toBe("files");
});

it("says which workspace and chat it shows", () => {
  render(<RightPanel />);
  expect(screen.getByRole("complementary", { name: "Side panel" })).toHaveAttribute(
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
  act(() => openPanel("changes"));
  expect(await screen.findByRole("tab", { name: "Changes+2" })).toBeInTheDocument();
});

it("switching workspaces clears the Files preview (no cross-workspace leakage)", async () => {
  handle("git_changes", () => []);
  handle("files_list", () => [{ name: "a.txt", relPath: "a.txt", isDir: false }]);
  handle("file_preview", () => ({ text: "secret from w1", binary: false, truncated: false }));
  useWorkspacesStore.setState({
    workspaces: [workspace(), workspace({ id: "w2", name: "other" })],
    chatsByWorkspace: { w1: [chat()], w2: [] },
  });
  dockFor("w1").openTool({ id: "files" });
  dockFor("w2").openTool({ id: "files" });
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
  dockFor("w1").openTool({ id: "todo" });
  render(<RightPanel />);
  expect(await screen.findByRole("tab", { name: "To do, 2 open" })).toBeInTheDocument();
});

// Files, Changes, PR and Usage are Voltron's library tools on Forge's backend.
describe("library tools", () => {
  const changed = [
    {
      folderId: "f1",
      name: "reno-fitness-lab",
      path: "/code/reno-fitness-lab",
      signing: unsigned,
      changes: {
        isRepo: true,
        branch: "feat/oauth",
        ahead: 0,
        files: [
          {
            path: "app/route.ts",
            status: "Modified",
            oldPath: null,
            added: 21,
            removed: 3,
            binary: false,
          },
        ],
      },
    },
  ];
  const signedIn = {
    installed: true,
    host: "github.com",
    loggedIn: true,
    repo: "o/r",
    reason: null,
    knownHost: true,
  };
  const pr = {
    number: 142,
    title: "OAuth consent screen",
    url: "https://github.com/o/r/pull/142",
    state: "Open",
    head: "feat/oauth",
    base: "main",
    author: "jp",
    additions: 105,
    deletions: 3,
    changedFiles: 4,
    reviewDecision: null,
    updatedAt: new Date().toISOString(),
    checks: [],
    reviews: [],
  };
  const comment = {
    id: 7,
    author: "sam",
    path: "app/route.ts",
    line: 12,
    body: "Use the shared client",
    url: "https://github.com/o/r/pull/142#discussion_r7",
  };
  function github(overrides: { pr?: unknown; status?: unknown } = {}) {
    handle("gh_status", () => overrides.status ?? signedIn);
    handle("git_branch_info", () => ({
      branch: "feat/oauth",
      base: "main",
      ahead: 0,
      hasUpstream: true,
    }));
    handle("gh_pr", () => ("pr" in overrides ? overrides.pr : pr));
    handle("gh_recent_prs", () => []);
    handle("gh_review_comments", () => [comment]);
  }
  const open = (tool: string) => dockFor("w1").openTool({ id: tool });

  beforeEach(() => {
    handle("git_changes", ({ workspaceId }) => (workspaceId === "w1" ? changed : []));
    handle("files_list", ({ folderId, dir }) =>
      folderId === "f1" && !dir
        ? [{ name: "README.md", relPath: "README.md", isDir: false, ignored: false }]
        : [],
    );
  });

  describe("Files", () => {
    it("shows the current workspace's folders on Forge's backend", async () => {
      open("files");
      render(<RightPanel />);
      expect(await screen.findByRole("treeitem", { name: /README\.md/ })).toBeInTheDocument();
      expect(screen.getByRole("tree", { name: "rfl-infra" })).toBeInTheDocument();
      expect(backend.calls).toContainEqual({
        cmd: "files_list",
        args: { folderId: "f1", dir: null },
      });
    });

    it("a missing folder says so", async () => {
      useWorkspacesStore.setState({
        workspaces: [
          workspace({
            folders: [{ ...workspace().folders[0], exists: false }],
          }),
        ],
      });
      open("files");
      render(<RightPanel />);
      expect(await screen.findByText("Folder missing")).toBeInTheDocument();
    });

    it("Reveal in Finder uses the opener", async () => {
      open("files");
      render(<RightPanel />);
      fireEvent.contextMenu(await screen.findByRole("treeitem", { name: /README\.md/ }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
      expect(revealItemInDir).toHaveBeenCalledWith("/code/reno-fitness-lab/README.md");
    });

    it("re-lists when the workspace is refreshed (new files appear)", async () => {
      open("files");
      render(<RightPanel />);
      await screen.findByRole("treeitem", { name: /README\.md/ });
      handle("files_list", ({ folderId, dir }) =>
        folderId === "f1" && !dir
          ? [
              { name: "NEW.md", relPath: "NEW.md", isDir: false, ignored: false },
              { name: "README.md", relPath: "README.md", isDir: false, ignored: false },
            ]
          : [],
      );
      act(() => emitRefresh("w1"));
      expect(await screen.findByRole("treeitem", { name: /NEW\.md/ })).toBeInTheDocument();
    });

    it("without a workspace, says to pick one", async () => {
      useUIStore.getState().reset();
      dockFor(NO_WORKSPACE).openTool({ id: "files" });
      render(<RightPanel />);
      expect(await screen.findByText("Pick a workspace to use Files.")).toBeInTheDocument();
    });
  });

  describe("Changes", () => {
    it("shows the current workspace's changes, with the chat's edits marked", async () => {
      await loadChat(chat(), [
        userMsg("go", 1),
        ...editStep(2, "/code/reno-fitness-lab/app/route.ts", 21, 3),
        turnDone(4),
      ]);
      open("changes");
      render(<RightPanel />);
      const section = await screen.findByRole("region", { name: "reno-fitness-lab" });
      expect(within(section).getByText("feat/oauth")).toBeInTheDocument();
      expect(within(section).getByText(/this chat/)).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Changes+1" })).toBeInTheDocument();
    });

    it("a commit toasts, and refreshes the workspace", async () => {
      handle("git_commit_push", () => ({
        commit: "abc1234",
        pushed: true,
        pushError: null,
        signed: false,
      }));
      open("changes");
      render(<RightPanel />);
      await screen.findByRole("region", { name: "reno-fitness-lab" });
      await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "x");
      expect(screen.getByRole("tab", { name: "Changes+1" })).toBeInTheDocument();
      handle("git_changes", () => []);
      await userEvent.click(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" }));
      await vi.waitFor(() =>
        expect(useToastStore.getState().toasts.at(-1)?.message).toBe(
          "Committed abc1234 (unsigned) and pushed",
        ),
      );
      // The workspace refresh reloads the badge's count too.
      expect(await screen.findByRole("tab", { name: "Changes" })).toBeInTheDocument();
    });

    it("offers a review by either model family", async () => {
      open("changes");
      render(<RightPanel />);
      const section = await screen.findByRole("region", { name: "reno-fitness-lab" });
      await userEvent.click(within(section).getByRole("button", { name: "Review changes" }));
      expect(screen.getByRole("menuitem", { name: "Review with Claude…" })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: "Review with OpenAI…" })).toBeInTheDocument();
    });
  });

  describe("PR", () => {
    beforeEach(() => {
      seedChats(prChat({ prNumber: 142, prUrl: pr.url, prState: "Open" }));
      handleChat("chat_send", () => null);
    });

    it("shows the current workspace's pull request and the chat it came from", async () => {
      github();
      open("pr");
      render(<RightPanel />);
      const card = await screen.findByRole("region", { name: "Pull request #142" });
      expect(within(card).getByText(/from chat “OAuth consent screen”/)).toBeInTheDocument();
      expect(backend.calls).toContainEqual({ cmd: "gh_status", args: { folderId: "f1" } });
    });

    it("Send to agent uses the chat's own model and connection", async () => {
      seedChats(
        prChat(
          { prNumber: 142, prUrl: pr.url, prState: "Open" },
          { model: "m1", connection: "gw" },
        ),
      );
      github();
      open("pr");
      render(<RightPanel />);
      await userEvent.click(await screen.findByRole("button", { name: "Send to agent" }));
      const sent = callsOf(chatCmd("chat_send"))[0];
      expect(sent?.args).toMatchObject({ id: "c1" });
      expect(sent?.args.opts).toEqual({ model: "m1", mode: "agent", connection: "gw" });
    });

    it("a comment's path opens Changes", async () => {
      github();
      open("pr");
      render(<RightPanel />);
      await userEvent.click(await screen.findByRole("button", { name: /app\/route\.ts/ }));
      expect(activeTool(dockFor("w1"))).toBe("changes");
    });

    it("keeps the chat's PR badge in step with the PR's real state", async () => {
      github({ pr: { ...pr, state: "Merged" } });
      // chat_set_extra replaces `extra` whole: other keys are kept.
      seedChats(
        prChat(
          { prNumber: 142, prUrl: pr.url, prState: "Open" },
          { extra: { prNumber: 142, prUrl: pr.url, prState: "Open", note: "keep" } },
        ),
      );
      handleChat("chat_set_extra", ({ extra }) => ({ ...findChat("c1"), extra }));
      open("pr");
      render(<RightPanel />);
      await screen.findByRole("region", { name: "Pull request #142" });
      await vi.waitFor(() =>
        expect(callsOf(chatCmd("chat_set_extra"))[0]?.args).toEqual({
          id: "c1",
          extra: { prNumber: 142, prUrl: pr.url, prState: "Merged", note: "keep" },
        }),
      );
      await vi.waitFor(() => expect(prOf(findChat("c1"))?.state).toBe("Merged"));
    });

    it("leaves the chat's PR badge alone when it already matches", async () => {
      github();
      handleChat("chat_set_extra", ({ extra }) => ({ ...findChat("c1"), extra }));
      open("pr");
      render(<RightPanel />);
      await screen.findByRole("region", { name: "Pull request #142" });
      expect(callsOf(chatCmd("chat_set_extra"))).toEqual([]);
    });

    it("a PR created here is linked to the chat", async () => {
      seedChats(chat());
      github({ pr: null });
      handle("git_commits_since", () => ["Add consent page"]);
      handle("gh_create_pr", () => ({ ...pr, number: 150 }));
      open("pr");
      render(<RightPanel />);
      expect(await screen.findByDisplayValue("Add consent page")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Create as draft" }));
      await vi.waitFor(() => expect(prOf(findChat("c1"))?.number).toBe(150));
      expect(callsOf("gh_create_pr")[0]?.args).toMatchObject({ chatId: "c1" });
      expect(useToastStore.getState().toasts.at(-1)?.message).toBe("Opened pull request #150");
    });

    it("sign-in opens a Terminal tab and re-checks when it finishes", async () => {
      terminalBackend();
      // The sign-in session is running, so its Terminal tab attaches to it.
      handle("plugin:voltron-terminal|list", () => [{ id: "t9", running: true }]);
      github({ status: { ...signedIn, host: "ghe.corp.com", loggedIn: false } });
      handle("gh_sign_in", () => ({ id: "t9", title: "gh auth login" }));
      open("pr");
      render(<RightPanel />);
      await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
      expect(backend.calls).toContainEqual({
        cmd: "gh_sign_in",
        args: { workspaceId: "w1", host: "ghe.corp.com" },
      });
      await vi.waitFor(() =>
        expect(
          dockFor("w1")
            .getState()
            .groups.main.tabs.some(
              (t) =>
                t.tool === "terminal" &&
                (t.data as { sessionId?: string } | undefined)?.sessionId === "t9",
            ),
        ).toBe(true),
      );
      expect(usePanelStore.getState().forWorkspace("w1").open).toBe(true);
      const before = callsOf("gh_status").length;
      github();
      act(() => emitTerminal("voltron-terminal://exit", { id: "t9", code: 0 }));
      await vi.waitFor(() => expect(callsOf("gh_status").length).toBeGreaterThan(before));
    });

    it("without a workspace, says to pick one", async () => {
      useUIStore.getState().reset();
      dockFor(NO_WORKSPACE).openTool({ id: "pr" });
      render(<RightPanel />);
      expect(await screen.findByText("Pick a workspace to use PR.")).toBeInTheDocument();
    });
  });

  describe("Usage", () => {
    const usage = {
      inputTokens: 172_412,
      contextWindow: 1_000_000,
      outputTokens: 287_431,
      costUsd: 16.04719,
    };

    it("shows the current chat's usage", async () => {
      await loadChat(chat(), [userMsg("go", 1), turnDone(2, usage)]);
      open("usage");
      render(<RightPanel />);
      expect(await screen.findByText("17% used (83% left)")).toBeInTheDocument();
      expect(screen.getByText("$16.0472")).toBeInTheDocument();
    });

    it("Compact sends /compact on the chat's own model", async () => {
      handleChat("chat_send", () => null);
      await loadChat(chat({ model: "m1", connection: "gw" }), [
        userMsg("go", 1),
        turnDone(2, usage),
      ]);
      open("usage");
      render(<RightPanel />);
      await userEvent.click(await screen.findByRole("button", { name: "Compact conversation" }));
      expect(callsOf(chatCmd("chat_send"))[0]?.args).toMatchObject({
        id: "c1",
        text: "/compact",
        opts: { model: "m1", mode: "agent", connection: "gw" },
      });
    });

    it("without a chat, says to open one", async () => {
      useUIStore.getState().navigate({ view: "workspace", workspaceId: "w1" });
      open("usage");
      render(<RightPanel />);
      expect(await screen.findByText("Open a chat to see its usage.")).toBeInTheDocument();
    });
  });
});
