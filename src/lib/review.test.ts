import { findChat } from "../store/chats";
import { useToastStore } from "../store/toast";
import { useUIStore } from "../store/ui";
import { useWorkspacesStore } from "../store/workspaces";
import { backend, callsOf, chatCmd, handle, handleChat } from "../test/backend";
import { chat, loadChat, userMsg, workspace } from "../test/fixtures";
import { REVIEW_PROMPT, startReview } from "./review";

const signedIn = { installed: true, version: "1", signedIn: true, plan: "plus", models: [] };
const claude = { installed: true, loggedIn: true };

beforeEach(async () => {
  useUIStore.getState().reset();
  useWorkspacesStore.setState({ workspaces: [workspace()] });
  await loadChat(chat(), [userMsg("Fix the login bug", 1)]);
  handleChat("agents_status", () => ({ claude, codex: signedIn }));
  handleChat("connections_list", () => []);
  handle("git_branch_info", () => ({
    branch: "feat/x",
    base: "main",
    ahead: 1,
    hasUpstream: true,
  }));
  handleChat("chat_create", ({ scope, runtime }) =>
    chat({ id: "r1", title: "New chat", scope: scope as string, runtime: runtime as string }),
  );
  handleChat("chat_rename", () => null);
  handleChat("chat_send", () => null);
});

const chatCalls = () =>
  backend.calls
    .map((c) => c.cmd.replace(chatCmd(""), ""))
    .filter((c) => ["chat_create", "chat_rename", "chat_send"].includes(c));
const argsOf = (name: string) => callsOf(chatCmd(name))[0]?.args;

it("opens a read-only review chat on the other model family", async () => {
  const id = await startReview({
    workspaceId: "w1",
    fromChatId: "c1",
    folderId: "f1",
    runtime: "codex",
  });
  expect(id).toBe("r1");
  expect(chatCalls()).toEqual(["chat_create", "chat_rename", "chat_send"]);
  expect(argsOf("chat_create")).toMatchObject({ scope: "w1", runtime: "codex" });
  expect(argsOf("chat_rename")).toEqual({ id: "r1", title: `Review: ${chat().title}` });
  const send = argsOf("chat_send");
  expect(send?.opts).toEqual({ model: null, mode: "ask", connection: null });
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
  expect(findChat("r1")?.title).toBe(`Review: ${chat().title}`);
  expect(useWorkspacesStore.getState().chatsByWorkspace.w1.map((c) => c.id)).toContain("r1");
});

it("without a source chat the intent is not given and the title names the branch", async () => {
  await startReview({ workspaceId: "w1", folderId: "f1", runtime: "claude-code" });
  expect(argsOf("chat_rename")?.title).toBe("Review: feat/x");
  expect(String(argsOf("chat_send")?.text)).toContain("Intent: not given");
});

it("an OpenAI review while signed out of ChatGPT says how to sign in", async () => {
  handleChat("agents_status", () => ({ claude, codex: { ...signedIn, signedIn: false } }));
  const id = await startReview({
    workspaceId: "w1",
    fromChatId: "c1",
    folderId: "f1",
    runtime: "codex",
  });
  expect(id).toBeNull();
  expect(callsOf(chatCmd("chat_create"))).toHaveLength(0);
  expect(useToastStore.getState().toasts.at(-1)?.message).toMatch(
    /Sign in with ChatGPT in Settings › Models/,
  );
});

it("names the folder under review, so a second folder isn't diffed in the first", async () => {
  await startReview({ workspaceId: "w1", folderId: "f2", runtime: "claude-code" });
  const text = String(argsOf("chat_send")?.text);
  expect(text).toContain(`Review the repository at ${workspace().folders[1].path}`);
});

it("the review chat runs on the workspace's default model for that family", async () => {
  useWorkspacesStore.setState({ workspaces: [workspace({ modelOverride: "codex|grok-5|xai" })] });
  await startReview({ workspaceId: "w1", fromChatId: "c1", folderId: "f1", runtime: "codex" });
  expect(argsOf("chat_send")?.opts).toEqual({ model: "grok-5", mode: "ask", connection: "xai" });
});
