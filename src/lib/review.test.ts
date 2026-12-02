import { useChatStore } from "../store/chat";
import { useCodexStore } from "../store/codex";
import { useToastStore } from "../store/toast";
import { useUIStore } from "../store/ui";
import { useWorkspacesStore } from "../store/workspaces";
import { backend, handle } from "../test/backend";
import { chat, workspace } from "../test/fixtures";
import { REVIEW_PROMPT, startReview } from "./review";

const signedIn = { installed: true, version: "1", signedIn: true, plan: "plus", models: [] };

beforeEach(() => {
  useUIStore.getState().reset();
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [chat()] } });
  useCodexStore.setState({ status: signedIn });
  useChatStore.setState({
    chats: {
      c1: {
        loaded: true,
        buffer: [],
        lastSeq: 0,
        turns: [{ user: { text: "Fix the login bug", attachments: [], queued: false } } as never],
      },
    },
  });
  handle("git_branch_info", () => ({
    branch: "feat/x",
    base: "main",
    ahead: 1,
    hasUpstream: true,
  }));
  handle("chat_create", ({ title }) => chat({ id: "r1", title: title as string }));
  handle("chat_set_runtime", ({ runtime }) =>
    chat({ id: "r1", title: "Review: Fix login", runtime: runtime as string }),
  );
  handle("chat_send", () => null);
});

it("opens a read-only review chat on the other model family", async () => {
  const id = await startReview({
    workspaceId: "w1",
    fromChatId: "c1",
    folderId: "f1",
    runtime: "codex",
  });
  expect(id).toBe("r1");
  const cmds = backend.calls.map((c) => c.cmd).filter((c) => c.startsWith("chat_"));
  expect(cmds).toEqual(["chat_create", "chat_set_runtime", "chat_send"]);
  expect(backend.calls.find((c) => c.cmd === "chat_create")?.args.title).toBe(
    `Review: ${chat().title}`,
  );
  const send = backend.calls.find((c) => c.cmd === "chat_send")?.args;
  expect(send?.options).toEqual({ model: null, mode: "ask", connection: null });
  expect(send?.text).toBe(
    REVIEW_PROMPT.replaceAll("<base>", "main")
      .replace("<intent>", "Fix the login bug")
      .replace("<path>", workspace().folders[0].path),
  );
  expect(send?.text).toContain("git diff main...HEAD");
  expect(useUIStore.getState().current()).toEqual({
    view: "chat",
    workspaceId: "w1",
    chatId: "r1",
  });
  expect(useWorkspacesStore.getState().chatsByWorkspace.w1[0].id).toBe("r1");
});

it("without a source chat the intent is not given and the title names the branch", async () => {
  await startReview({ workspaceId: "w1", folderId: "f1", runtime: "claude-code" });
  expect(backend.calls.find((c) => c.cmd === "chat_create")?.args.title).toBe("Review: feat/x");
  expect(String(backend.calls.find((c) => c.cmd === "chat_send")?.args.text)).toContain(
    "Intent: not given",
  );
});

it("an OpenAI review while signed out of ChatGPT says how to sign in", async () => {
  useCodexStore.setState({ status: { ...signedIn, signedIn: false } });
  const id = await startReview({
    workspaceId: "w1",
    fromChatId: "c1",
    folderId: "f1",
    runtime: "codex",
  });
  expect(id).toBeNull();
  expect(backend.calls.some((c) => c.cmd === "chat_create")).toBe(false);
  expect(useToastStore.getState().toasts.at(-1)?.message).toMatch(
    /Sign in with ChatGPT in Settings › Models/,
  );
});

it("names the folder under review, so a second folder isn't diffed in the first", async () => {
  await startReview({ workspaceId: "w1", folderId: "f2", runtime: "claude-code" });
  const text = String(backend.calls.find((c) => c.cmd === "chat_send")?.args.text);
  expect(text).toContain(`Review the repository at ${workspace().folders[1].path}`);
});

it("the review chat runs on the workspace's default model for that family", async () => {
  useWorkspacesStore.setState({
    workspaces: [workspace({ modelOverride: "codex|grok-5|xai" })],
    chatsByWorkspace: { w1: [chat()] },
  });
  await startReview({ workspaceId: "w1", fromChatId: "c1", folderId: "f1", runtime: "codex" });
  const send = backend.calls.find((c) => c.cmd === "chat_send")?.args;
  expect(send?.options).toEqual({ model: "grok-5", mode: "ask", connection: "xai" });
});
