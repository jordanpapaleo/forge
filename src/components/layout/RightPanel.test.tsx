import { ask } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
// The linked library's own CodeMirror (one copy, so its views are found).
import { EditorView } from "../../../node_modules/@jordanpapaleo/voltron-ui/node_modules/@codemirror/view/dist/index.js";
import { useConfirmClose } from "../../hooks/useConfirmClose";
import { emitRefresh } from "../../lib/scoped-query";
import { findChat, prOf } from "../../store/chats";
import { activeTool, dockFor, forgeDocks } from "../../store/dock";
import { NO_WORKSPACE, openPanel, usePanelStore } from "../../store/panel";
import { useSettingsStore } from "../../store/settings";
import { useToastStore } from "../../store/toast";
import { nav, useUIStore } from "../../store/ui";
import { useUpdatesStore } from "../../store/updates";
import { useWorkspacesStore } from "../../store/workspaces";
import { backend, callsOf, chatCmd, emit, handle, handleChat } from "../../test/backend";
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
import { requestClose } from "../../test/window";
import { RightPanel } from "./RightPanel";

vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));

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

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

function terminalBackend() {
  handle("plugin:voltron-terminal|open", (args) => ({ id: "t1", title: args.command ?? "zsh" }));
  handle("plugin:voltron-terminal|list", () => []);
  handle("plugin:voltron-terminal|buffer", () => ({ data: "", end: 0 }));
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
  expect(names).toEqual(["Chat", "To do", "Terminal", "Files", "Editor", "Usage", "Changes", "PR"]);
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

describe("right-panel + Chat honours workspace modelOverride then app default", () => {
  const codex = {
    installed: true,
    version: "1",
    signedIn: true,
    plan: "plus",
    models: [
      { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true },
      { id: "gpt-6.2-astra", label: "GPT-6.2-Astra", isDefault: false },
    ],
  };

  async function openChat() {
    terminalBackend();
    const created: Record<string, unknown>[] = [];
    handleChat("agents_status", () => ({ claude: { installed: true, loggedIn: true }, codex }));
    handleChat("connections_list", () => []);
    const made = () => ({ ...chat(), id: "c2", title: "", runtime: created[0]?.runtime as string });
    handleChat("chat_create", (args) => {
      created.push(args);
      return made();
    });
    handleChat("chat_get", made);
    handleChat("chat_events", () => []);
    handleChat("chat_pending_access", () => []);
    render(<RightPanel />);
    await userEvent.click(screen.getByRole("button", { name: "Add tool" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Chat" }));
    await waitFor(() => expect(created).toHaveLength(1));
    return created[0] as { runtime: string };
  }

  afterEach(() => {
    useSettingsStore.setState({ defaultModel: "claude-code||" });
  });

  it("the app default picks the runtime and the composer's model", async () => {
    useSettingsStore.setState({ defaultModel: "codex|gpt-6.2-astra|" });
    const created = await openChat();
    expect(created.runtime).toBe("codex");
    expect(await screen.findByRole("button", { name: "Model: GPT-6.2-Astra" })).toBeInTheDocument();
  });

  it("the workspace's override comes before the app default", async () => {
    useSettingsStore.setState({ defaultModel: "claude-code||" });
    useWorkspacesStore.setState({
      workspaces: [workspace({ modelOverride: "codex|gpt-6.2-sol|" })],
    });
    const created = await openChat();
    expect(created.runtime).toBe("codex");
    expect(await screen.findByRole("button", { name: "Model: GPT-6.2-Sol" })).toBeInTheDocument();
  });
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

// Files, Changes, PR, Usage and To do are Voltron's library tools on Forge's backend.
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
        ? [{ name: "README.txt", relPath: "README.txt", isDir: false, ignored: false }]
        : [],
    );
  });

  describe("Files", () => {
    it("shows the current workspace's folders on Forge's backend", async () => {
      open("files");
      render(<RightPanel />);
      expect(await screen.findByRole("treeitem", { name: /README\.txt/ })).toBeInTheDocument();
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
      fireEvent.contextMenu(await screen.findByRole("treeitem", { name: /README\.txt/ }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
      expect(revealItemInDir).toHaveBeenCalledWith("/code/reno-fitness-lab/README.txt");
    });

    it("re-lists when the workspace is refreshed (new files appear)", async () => {
      open("files");
      render(<RightPanel />);
      await screen.findByRole("treeitem", { name: /README\.txt/ });
      handle("files_list", ({ folderId, dir }) =>
        folderId === "f1" && !dir
          ? [
              { name: "NEW.md", relPath: "NEW.md", isDir: false, ignored: false },
              { name: "README.txt", relPath: "README.txt", isDir: false, ignored: false },
            ]
          : [],
      );
      act(() => emitRefresh("w1"));
      expect(await screen.findByRole("treeitem", { name: /NEW\.md/ })).toBeInTheDocument();
    });

    /** README.txt on "disk", which tests change. */
    let disk: { text: string; version: string };
    beforeEach(() => {
      vi.mocked(ask).mockReset();
      handle("quit_ack", () => null);
    });
    function CloseGuard() {
      useConfirmClose();
      return null;
    }
    /** Opens README.txt in the Files editor and returns its CodeMirror view. */
    async function openReadme() {
      disk = { text: "# Hi", version: "4-a" };
      handle("file_preview", () => ({
        text: disk.text,
        binary: false,
        truncated: false,
        lossy: false,
        version: disk.version,
      }));
      handle("file_write", () => "5-b");
      open("files");
      render(
        <>
          <RightPanel />
          <CloseGuard />
        </>,
      );
      await userEvent.click(await screen.findByRole("treeitem", { name: /README\.txt/ }));
      return waitFor(() => {
        const dom = document.querySelector(".cm-editor");
        const view = dom && EditorView.findFromDOM(dom as HTMLElement);
        if (!view) throw new Error("no editor");
        return view;
      });
    }
    const typeInto = (editor: EditorView, text: string) =>
      act(() => editor.dispatch({ changes: { from: editor.state.doc.length, insert: text } }));

    it("a markdown file opens rendered in the shared editor; ⌘S saves it, links use the opener", async () => {
      handle("files_list", ({ folderId, dir }) =>
        folderId === "f1" && !dir
          ? [{ name: "GUIDE.md", relPath: "GUIDE.md", isDir: false, ignored: false }]
          : [],
      );
      handle("file_preview", () => ({
        text: "# Guide\n\nSee [docs](https://example.com).\n",
        binary: false,
        truncated: false,
        lossy: false,
        version: "1-a",
      }));
      handle("file_write", () => "2-b");
      open("files");
      render(<RightPanel />);
      await userEvent.click(await screen.findByRole("treeitem", { name: /GUIDE\.md/ }));
      const box = await screen.findByRole("textbox", { name: "GUIDE.md" }, { timeout: 4000 });
      expect(box.querySelector("h1")).toHaveTextContent("Guide");
      expect(screen.getByRole("button", { name: "Rich text" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(document.querySelector(".cm-editor")).toBeNull();

      const anchor = box.querySelector("a");
      if (!anchor) throw new Error("no link");
      const click = new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true });
      act(() => {
        anchor.dispatchEvent(click);
      });
      expect(click.defaultPrevented).toBe(true);
      expect(vi.mocked(openUrl)).toHaveBeenCalledWith("https://example.com");

      await userEvent.click(screen.getByRole("button", { name: "Markdown" }));
      const source = await screen.findByRole("textbox", { name: "Markdown source" });
      fireEvent.change(source, {
        target: { value: "# Guide\n\nSee [docs](https://example.com).\nMore.\n" },
      });
      expect((await screen.findAllByLabelText("Unsaved changes")).length).toBeGreaterThan(0);
      fireEvent.keyDown(source, { key: "s", metaKey: true });
      await waitFor(() =>
        expect(backend.calls).toContainEqual({
          cmd: "file_write",
          args: {
            workspaceId: "w1",
            folderId: "f1",
            path: "GUIDE.md",
            contents: "# Guide\n\nSee [docs](https://example.com).\nMore.\n",
            expectedVersion: "1-a",
          },
        }),
      );
    });

    it("⌘S saves through file_write and refreshes the workspace", async () => {
      const editor = await openReadme();
      const listed = callsOf("files_list").length;
      typeInto(editor, "!");
      fireEvent.keyDown(editor.contentDOM, { key: "s", metaKey: true });
      await waitFor(() =>
        expect(backend.calls).toContainEqual({
          cmd: "file_write",
          args: {
            workspaceId: "w1",
            folderId: "f1",
            path: "README.txt",
            contents: "# Hi!",
            expectedVersion: "4-a",
          },
        }),
      );
      // The refresh re-lists the tree (and reloads Changes).
      await waitFor(() => expect(callsOf("files_list").length).toBeGreaterThan(listed));
    });

    it("an agent's change on disk shows in a file with no unsaved edits", async () => {
      await openReadme();
      disk = { text: "# Edited by the agent", version: "9-z" };
      act(() => emitRefresh("w1"));
      await waitFor(() =>
        expect(document.querySelector(".cm-content")).toHaveTextContent("# Edited by the agent"),
      );
    });

    it("saving over an agent's newer change asks before overwriting", async () => {
      const editor = await openReadme();
      handle("file_write", ({ expectedVersion }) => {
        if (expectedVersion) throw "The file changed on disk since it was opened.";
        return "6-c";
      });
      vi.mocked(ask).mockResolvedValueOnce(true);
      typeInto(editor, "!");
      fireEvent.keyDown(editor.contentDOM, { key: "s", metaKey: true });
      await waitFor(() => expect(callsOf("file_write")).toHaveLength(2));
      expect(ask).toHaveBeenCalledWith(
        "README.txt changed on disk since you opened it. Overwrite it with your version?",
        expect.objectContaining({ kind: "warning" }),
      );
      expect(callsOf("file_write")[1].args).toMatchObject({
        contents: "# Hi!",
        expectedVersion: null,
      });
    });

    it("leaving the workspace with unsaved edits asks; no stays", async () => {
      useWorkspacesStore.setState({
        workspaces: [workspace(), workspace({ id: "w2", name: "other" })],
      });
      const editor = await openReadme();
      typeInto(editor, "!");
      vi.mocked(ask).mockResolvedValueOnce(false);
      act(() => useUIStore.getState().navigate({ view: "workspace", workspaceId: "w2" }));
      await waitFor(() =>
        expect(ask).toHaveBeenCalledWith(
          "Discard unsaved changes to README.txt?",
          expect.objectContaining({ kind: "warning" }),
        ),
      );
      expect(nav.getState().current).toMatchObject({ workspaceId: "w1" });
      vi.mocked(ask).mockResolvedValueOnce(true);
      act(() => useUIStore.getState().navigate({ view: "workspace", workspaceId: "w2" }));
      await waitFor(() => expect(nav.getState().current).toMatchObject({ workspaceId: "w2" }));
    });

    it("quitting (⌘Q) acknowledges the request, then quits at once with nothing unsaved", async () => {
      await openReadme();
      handle("app_quit", () => null);
      act(() => emit("forge://quit-requested", 7));
      await waitFor(() => expect(callsOf("app_quit")).toHaveLength(1));
      expect(callsOf("quit_ack")).toEqual([{ cmd: "quit_ack", args: { request: 7 } }]);
      expect(ask).not.toHaveBeenCalled();
    });

    it("quitting with unsaved edits asks; no keeps Forge running", async () => {
      const editor = await openReadme();
      handle("app_quit", () => null);
      typeInto(editor, "!");
      vi.mocked(ask).mockResolvedValueOnce(false);
      act(() => emit("forge://quit-requested", 1));
      await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
      await act(async () => {});
      expect(callsOf("app_quit")).toHaveLength(0);
      vi.mocked(ask).mockResolvedValueOnce(true);
      act(() => emit("forge://quit-requested", 1));
      await waitFor(() => expect(callsOf("app_quit")).toHaveLength(1));
    });

    it("if the question itself fails, closing and quitting still go ahead", async () => {
      const editor = await openReadme();
      handle("app_quit", () => null);
      typeInto(editor, "!");
      vi.mocked(ask).mockRejectedValue(new Error("dialog plugin missing"));
      expect(await requestClose()).toBe(true);
      act(() => emit("forge://quit-requested", 1));
      await waitFor(() => expect(callsOf("app_quit")).toHaveLength(1));
      expect(
        useToastStore
          .getState()
          .toasts.map((t) => t.message)
          .join(),
      ).toMatch(/Couldn't ask about unsaved changes/);
    });

    it("two close requests while asking share one question", async () => {
      const editor = await openReadme();
      typeInto(editor, "!");
      let answer!: (ok: boolean) => void;
      vi.mocked(ask).mockReturnValueOnce(new Promise<boolean>((r) => (answer = r)));
      const first = requestClose();
      const second = requestClose();
      answer(false);
      expect(await first).toBe(false);
      expect(await second).toBe(false);
      expect(ask).toHaveBeenCalledTimes(1);
    });

    it("deleting the workspace with unsaved edits asks first; no keeps it", async () => {
      const editor = await openReadme();
      handle("workspace_delete", () => null);
      typeInto(editor, "!");
      vi.mocked(ask).mockResolvedValueOnce(false);
      await act(() => useWorkspacesStore.getState().deleteWorkspace("w1"));
      expect(callsOf("workspace_delete")).toHaveLength(0);
      vi.mocked(ask).mockResolvedValueOnce(true);
      await act(() => useWorkspacesStore.getState().deleteWorkspace("w1"));
      expect(callsOf("workspace_delete")).toHaveLength(1);
      // Asked once per delete: leaving the deleted workspace doesn't ask again.
      expect(ask).toHaveBeenCalledTimes(2);
      expect(nav.getState().current).toEqual({ view: "home" });
    });

    it("installing an update with unsaved edits asks first; no installs nothing", async () => {
      const editor = await openReadme();
      typeInto(editor, "!");
      vi.mocked(ask).mockResolvedValueOnce(false);
      await act(() => useUpdatesStore.getState().install());
      expect(ask).toHaveBeenCalledTimes(1);
      expect(useUpdatesStore.getState().installing).toBe(false);
      expect(backend.calls.some((c) => c.cmd.startsWith("plugin:app|"))).toBe(false);
    });

    it("closing the window with unsaved edits asks; no keeps it open", async () => {
      const editor = await openReadme();
      expect(await requestClose()).toBe(true);
      expect(ask).not.toHaveBeenCalled();
      typeInto(editor, "!");
      vi.mocked(ask).mockResolvedValueOnce(false);
      expect(await requestClose()).toBe(false);
      vi.mocked(ask).mockResolvedValueOnce(true);
      expect(await requestClose()).toBe(true);
    });

    it("a dock saved before the Editor split still shows Files; a click opens the Editor beside it", async () => {
      handle("file_preview", () => ({
        text: "# Hi",
        binary: false,
        truncated: false,
        lossy: false,
      }));
      forgeDocks.clear();
      localStorage.setItem(
        "forge.dock.w1",
        JSON.stringify({
          layout: { root: { type: "pane", id: "main" }, activeId: "main", maximizedId: null },
          groups: {
            main: { tabs: [{ id: "files-old", tool: "files" }], activeTabId: "files-old" },
          },
        }),
      );
      render(<RightPanel />);
      await userEvent.click(await screen.findByRole("treeitem", { name: /README\.txt/ }));
      expect(await screen.findByRole("tab", { name: "README.txt" })).toHaveAttribute(
        "data-preview",
        "true",
      );
      const groups = Object.values(dockFor("w1").getState().groups).map((g) =>
        g.tabs.map((t) => t.tool),
      );
      expect(groups).toEqual([["files"], ["editor"]]);
    });

    it("a read-only folder's files open read-only", async () => {
      handle("file_preview", () => ({
        text: "# Hi",
        binary: false,
        truncated: false,
        lossy: false,
      }));
      useWorkspacesStore.setState({
        workspaces: [workspace({ folders: [{ ...workspace().folders[0], readOnly: true }] })],
      });
      open("files");
      render(<RightPanel />);
      await userEvent.click(await screen.findByRole("treeitem", { name: /README\.txt/ }));
      expect(await screen.findByText(/Read-only: this folder is read-only/)).toBeInTheDocument();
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

  describe("To do", () => {
    const item = (over: Record<string, unknown> = {}) => ({
      id: "t1",
      workspaceId: "w1",
      chatId: "c9",
      kind: "task",
      title: "Add STRIPE_KEY to .env",
      detail: "Checkout needs it.",
      file: null,
      line: null,
      severity: null,
      status: "open",
      note: null,
      createdAt: "2026-12-02T10:00:00Z",
      updatedAt: "2026-12-02T10:00:00Z",
      ...over,
    });
    const finding = item({
      id: "f1",
      kind: "finding",
      title: "Unchecked unwrap",
      file: "src/lib.rs",
      line: 42,
      severity: "important",
    });
    let items: ReturnType<typeof item>[];

    beforeEach(() => {
      items = [item(), finding];
      handle("todos_list", ({ includeClosed }) =>
        includeClosed ? items : items.filter((t) => t.status === "open"),
      );
      handle("todo_set_status", ({ id, status }) => {
        items = items.map((t) => (t.id === id ? { ...t, status: status as string } : t));
        return items.find((t) => t.id === id);
      });
      handleChat("chat_send", () => null);
      useWorkspacesStore.setState({
        chatsByWorkspace: { w1: [chat(), chat({ id: "c9", title: "Billing" })] },
      });
    });

    it("lists the workspace's items from Forge's To do commands", async () => {
      open("todo");
      render(<RightPanel />);
      const findings = await screen.findByRole("region", { name: "Findings" });
      expect(within(findings).getByText("src/lib.rs:42")).toBeInTheDocument();
      expect(backend.calls).toContainEqual({
        cmd: "todos_list",
        args: { workspaceId: "w1", includeClosed: false },
      });
    });

    it("resolving an item updates the tab's count", async () => {
      open("todo");
      render(<RightPanel />);
      await screen.findByRole("tab", { name: "To do, 2 open" });
      const row = await screen.findByRole("listitem", { name: "Add STRIPE_KEY to .env" });
      await userEvent.click(within(row).getByRole("button", { name: "Resolve" }));
      expect(backend.calls).toContainEqual({
        cmd: "todo_set_status",
        args: { id: "t1", status: "resolved", note: null },
      });
      expect(await screen.findByRole("tab", { name: "To do, 1 open" })).toBeInTheDocument();
    });

    it("an agent changing the list shows at once", async () => {
      open("todo");
      render(<RightPanel />);
      await screen.findByRole("listitem", { name: "Unchecked unwrap" });
      items = [item()];
      act(() => emitRefresh("w1"));
      await waitFor(() =>
        expect(
          screen.queryByRole("listitem", { name: "Unchecked unwrap" }),
        ).not.toBeInTheDocument(),
      );
      expect(screen.getByRole("tab", { name: "To do, 1 open" })).toBeInTheDocument();
    });

    it("an item added by hand goes to this workspace", async () => {
      handle("todo_add", ({ item: added }) => item({ id: "t9", ...(added as object) }));
      open("todo");
      render(<RightPanel />);
      await userEvent.click(await screen.findByRole("button", { name: "Add" }));
      await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "Call the bank");
      await userEvent.click(screen.getByRole("button", { name: "Add item" }));
      expect(callsOf("todo_add")[0]?.args).toMatchObject({
        workspaceId: "w1",
        item: { kind: "task", title: "Call the bank" },
      });
    });

    it("Discuss sends to the current chat in Ask mode, on its own model and connection", async () => {
      seedChats(chat({ model: "m1", connection: "gw" }));
      open("todo");
      render(<RightPanel />);
      const row = await screen.findByRole("listitem", { name: "Add STRIPE_KEY to .env" });
      await userEvent.click(within(row).getByRole("button", { name: "Discuss" }));
      const sent = callsOf(chatCmd("chat_send"))[0]?.args;
      expect(sent).toMatchObject({ id: "c1" });
      expect(sent?.text).toContain("t1");
      expect(sent?.opts).toEqual({ model: "m1", mode: "ask", connection: "gw" });
    });

    it("Fix asks the agent to resolve it with Forge's tool server", async () => {
      open("todo");
      render(<RightPanel />);
      const row = await screen.findByRole("listitem", { name: "Unchecked unwrap" });
      await userEvent.click(within(row).getByRole("button", { name: "Fix" }));
      const sent = callsOf(chatCmd("chat_send"))[0]?.args;
      expect(sent?.text).toContain("the forge resolve_todo tool (id f1)");
      expect(sent?.opts).toMatchObject({ mode: "agent" });
    });

    it("without an open chat, Discuss explains instead of sending", async () => {
      useUIStore.getState().navigate({ view: "workspace", workspaceId: "w1" });
      open("todo");
      render(<RightPanel />);
      const row = await screen.findByRole("listitem", { name: "Add STRIPE_KEY to .env" });
      await userEvent.click(within(row).getByRole("button", { name: "Discuss" }));
      expect(callsOf(chatCmd("chat_send"))).toHaveLength(0);
      expect(useToastStore.getState().toasts.at(-1)?.message).toMatch(/Open a chat/);
    });

    it("an item opens the chat that raised it", async () => {
      open("todo");
      render(<RightPanel />);
      const row = await screen.findByRole("listitem", { name: "Add STRIPE_KEY to .env" });
      await userEvent.click(within(row).getByRole("button", { name: "From Billing" }));
      expect(useUIStore.getState().current()).toEqual({
        view: "chat",
        workspaceId: "w1",
        chatId: "c9",
      });
    });

    it("a failed update toasts", async () => {
      handle("todo_set_status", () => {
        throw new Error("db locked");
      });
      open("todo");
      render(<RightPanel />);
      const row = await screen.findByRole("listitem", { name: "Add STRIPE_KEY to .env" });
      await userEvent.click(within(row).getByRole("button", { name: "Dismiss" }));
      await waitFor(() =>
        expect(useToastStore.getState().toasts.at(-1)?.message).toMatch(/Couldn't update the item/),
      );
    });

    it("without a workspace, says to pick one", async () => {
      useUIStore.getState().reset();
      dockFor(NO_WORKSPACE).openTool({ id: "todo" });
      render(<RightPanel />);
      expect(await screen.findByText("Pick a workspace to use To do.")).toBeInTheDocument();
    });
  });
});
