import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useChatStore } from "../../store/chat";
import { useCodexStore } from "../../store/codex";
import { usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { backend, handle } from "../../test/backend";
import { chat as chatFixture, workspace as workspaceFixture } from "../../test/fixtures";
import { ChatView } from "./ChatView";

beforeEach(() => {
  useChatStore.setState({ chats: {} });
  Element.prototype.scrollIntoView = vi.fn();
  handle("chat_events", () => []);
  handle("chat_send", () => null);
  handle("chat_stop", () => null);
});

const userMsg = (text: string, seq: number) => ({
  seq,
  at: "",
  event: { type: "userMessage" as const, text, queued: false, attachments: [] },
});

it("an empty chat shows a prompt and the composer", async () => {
  render(<ChatView chatId="c1" />);
  expect(await screen.findByText("What should we work on?")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Message the agent" })).toBeInTheDocument();
});

it("sending calls chat_send and scrolls to the new message", async () => {
  render(<ChatView chatId="c1" />);
  await screen.findByText("What should we work on?");
  await userEvent.type(screen.getByRole("textbox", { name: "Message the agent" }), "go{Enter}");
  expect(backend.calls.some((c) => c.cmd === "chat_send" && c.args.text === "go")).toBe(true);
  act(() => useChatStore.getState().receive("c1", userMsg("go", 1)));
  expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
});

it("the running bar shows while running; Stop and ⌃C both stop", async () => {
  render(<ChatView chatId="c1" />);
  await screen.findByText("What should we work on?");
  act(() => useChatStore.getState().receive("c1", userMsg("go", 1)));
  const stop = screen.getByRole("button", { name: /Stop/ });
  await userEvent.click(stop);
  fireEvent.keyDown(document, { key: "c", ctrlKey: true });
  await waitFor(() => expect(backend.calls.filter((c) => c.cmd === "chat_stop")).toHaveLength(2));
  act(() =>
    useChatStore.getState().receive("c1", {
      seq: 2,
      at: "",
      event: {
        type: "turnFinished",
        inputTokens: 1,
        outputTokens: 1,
        contextWindow: 10,
        costUsd: 0,
        stopped: false,
        requestInputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    }),
  );
  expect(screen.queryByRole("button", { name: /Stop/ })).not.toBeInTheDocument();
});

it("Retry resends the last user message", async () => {
  render(<ChatView chatId="c1" />);
  await screen.findByText("What should we work on?");
  act(() => {
    useChatStore.getState().receive("c1", userMsg("build it", 1));
    useChatStore.getState().receive("c1", {
      seq: 2,
      at: "",
      event: { type: "runtimeError", message: "boom", retryable: true },
    });
  });
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(backend.calls.filter((c) => c.cmd === "chat_send").at(-1)?.args.text).toBe("build it");
});

it("shows the session's model and skill count", async () => {
  render(<ChatView chatId="c1" />);
  await screen.findByText("What should we work on?");
  act(() =>
    useChatStore.getState().receive("c1", {
      seq: 1,
      at: "",
      event: {
        type: "sessionStarted",
        runtimeSessionId: "s",
        model: "claude-opus-5-5",
        skills: ["a", "b", "c"],
        mcpServers: [{ name: "helm", status: "connected" }],
        tools: [],
        runtimeVersion: "2.1.328",
        slashCommands: [],
      },
    }),
  );
  expect(screen.getByText(/Claude Code · claude-opus-5-5 · 3 skills · 1 MCP/)).toBeInTheDocument();
});

it("switching an empty chat to an OpenAI model saves its runtime", async () => {
  useWorkspacesStore.setState({ chatsByWorkspace: { w1: [chatFixture({ id: "c1" })] } });
  useCodexStore.setState({
    status: {
      installed: true,
      version: "1",
      signedIn: true,
      plan: "plus",
      models: [{ id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true }],
    },
  });
  handle("chat_set_runtime", () => chatFixture({ id: "c1", runtime: "codex" }));
  render(<ChatView chatId="c1" />);
  await userEvent.click(await screen.findByRole("button", { name: "Model: Default model" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "GPT-6.2-Sol" }));
  await waitFor(() =>
    expect(backend.calls).toContainEqual({
      cmd: "chat_set_runtime",
      args: { chatId: "c1", runtime: "codex" },
    }),
  );
  expect(useWorkspacesStore.getState().chatsByWorkspace.w1[0].runtime).toBe("codex");
});

describe("the chat's model", () => {
  beforeEach(() => {
    useCodexStore.setState({ status: null });
    handle("connections_list", () => []);
  });

  it("starts on the model the chat last used, and remembers a new one", async () => {
    useWorkspacesStore.setState({
      chatsByWorkspace: { w1: [chatFixture({ id: "c1", model: "claude-sonnet-5-5" })] },
    });
    render(<ChatView chatId="c1" />);
    await screen.findByText("What should we work on?");
    expect(screen.getByRole("button", { name: "Model: Claude Sonnet 5.5" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Model: Claude Sonnet 5.5" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Claude Opus 5.5" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Message the agent" }), "go{Enter}");
    const record = useWorkspacesStore.getState().chatsByWorkspace.w1[0];
    expect([record.model, record.connection]).toEqual(["claude-opus-5-5", null]);
  });

  it("picking an OpenAI model in an empty Claude chat switches family and keeps the pick", async () => {
    useCodexStore.setState({
      status: {
        installed: true,
        version: "1",
        signedIn: true,
        plan: "plus",
        models: [
          { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true },
          { id: "gpt-6.2-astra", label: "GPT-6.2-Astra", isDefault: false },
        ],
      },
    });
    useWorkspacesStore.setState({ chatsByWorkspace: { w1: [chatFixture({ id: "c1" })] } });
    handle("chat_set_runtime", () => chatFixture({ id: "c1", runtime: "codex" }));
    render(<ChatView chatId="c1" />);
    await screen.findByText("What should we work on?");
    await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "GPT-6.2-Astra" }));
    expect(await screen.findByRole("button", { name: "Model: GPT-6.2-Astra" })).toBeInTheDocument();
    await waitFor(() =>
      expect(useWorkspacesStore.getState().chatsByWorkspace.w1[0].runtime).toBe("codex"),
    );
    expect(screen.getByRole("button", { name: "Model: GPT-6.2-Astra" })).toBeInTheDocument();
  });
});

describe("under the chat box", () => {
  beforeEach(() => {
    useWorkspacesStore.setState({
      workspaces: [workspaceFixture()],
      chatsByWorkspace: { w1: [chatFixture({ id: "c1" })] },
    });
    useUIStore.getState().reset();
    useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
    handle("git_branch_info", () => ({
      branch: "feat/oauth",
      base: "main",
      ahead: 0,
      hasUpstream: true,
    }));
  });

  it("shows the primary folder's branch", async () => {
    render(<ChatView chatId="c1" />);
    expect(await screen.findByLabelText("Branch")).toHaveTextContent("feat/oauth");
    expect(backend.calls.find((c) => c.cmd === "git_branch_info")?.args).toEqual({
      folderId: workspaceFixture().folders[0].id,
    });
  });

  it("the context meter opens the Usage tab", async () => {
    usePanelStore.getState().setTab("w1", "terminal");
    render(<ChatView chatId="c1" />);
    await screen.findByText("What should we work on?");
    act(() => {
      useChatStore.getState().receive("c1", userMsg("go", 1));
      useChatStore.getState().receive("c1", {
        seq: 2,
        at: "",
        event: {
          type: "turnFinished",
          inputTokens: 1,
          outputTokens: 1,
          contextWindow: 10,
          costUsd: 0,
          stopped: false,
          requestInputTokens: 5,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      });
    });
    await userEvent.click(screen.getByRole("button", { name: /context — show usage/ }));
    expect(usePanelStore.getState().byWorkspace.w1.tab).toBe("usage");
    expect(usePanelStore.getState().byWorkspace.w1.open).toBe(true);
  });
});

it("a message steered into the running turn shows inside it, not as queued", async () => {
  render(<ChatView chatId="c1" />);
  await screen.findByText("What should we work on?");
  act(() => {
    useChatStore.getState().receive("c1", userMsg("build it", 1));
    useChatStore.getState().receive("c1", {
      seq: 2,
      at: "",
      event: { type: "userMessage", text: "also add tests", queued: true, attachments: [] },
    });
  });
  expect(screen.getByText(/Queued/i)).toBeInTheDocument();
  act(() => {
    useChatStore.getState().receive("c1", { seq: 3, at: "", event: { type: "messageSteered" } });
  });
  expect(screen.queryByText(/Queued/i)).not.toBeInTheDocument();
  expect(screen.getByText("Added mid-turn")).toBeInTheDocument();
  expect(screen.getByText("also add tests")).toBeInTheDocument();
});
