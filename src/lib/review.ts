// Cross-model review: a chat on the *other* model family reviews a branch,
// read-only (Ask mode), so the review isn't biased by the model that wrote it.
import { useChatStore } from "../store/chat";
import { useCodexStore } from "../store/codex";
import { reportError, useToastStore } from "../store/toast";
import { useUIStore } from "../store/ui";
import { useWorkspacesStore } from "../store/workspaces";
import { api } from "./api";
import { choiceFor } from "./choose";
import { toSendOptions } from "./models";

export type ReviewRuntime = "claude-code" | "codex";

export const REVIEW_PROMPT = `Review the repository at <path>.
Review the changes on this branch as a skeptical senior engineer. Compare against the base branch and include uncommitted changes (run \`git diff <base>...HEAD\` and \`git diff HEAD\`).
Report, most severe first: bugs and regressions, security issues, missing or weak tests, and anything that contradicts the intent below. Cite file:line. Don't edit files.
Intent: <intent>`;

/** The reviewer for a chat: the family that didn't write it. */
export function otherRuntime(runtime: string): ReviewRuntime {
  return runtime === "codex" ? "claude-code" : "codex";
}

export function reviewLabel(runtime: ReviewRuntime) {
  return runtime === "codex" ? "Review with OpenAI…" : "Review with Claude…";
}

/** Opens a review chat and sends the review prompt. Returns its id, or null. */
export async function startReview(opts: {
  workspaceId: string;
  fromChatId?: string;
  folderId: string;
  runtime: ReviewRuntime;
}): Promise<string | null> {
  if (opts.runtime === "codex") {
    const status = await useCodexStore.getState().load();
    if (!status?.installed || !status.signedIn) {
      useToastStore
        .getState()
        .showToast(
          "OpenAI reviews need Codex: Sign in with ChatGPT in Settings › Models.",
          "error",
        );
      return null;
    }
  }
  try {
    const branch = await api.gitBranchInfo(opts.folderId);
    const base = branch.base ?? "main";
    const source = opts.fromChatId
      ? Object.values(useWorkspacesStore.getState().chatsByWorkspace)
          .flat()
          .find((c) => c.id === opts.fromChatId)
      : undefined;
    const intent =
      (opts.fromChatId &&
        useChatStore.getState().chats[opts.fromChatId]?.turns.find((t) => t.user)?.user?.text) ||
      "not given";
    const title = `Review: ${source?.title ?? branch.branch ?? "changes"}`;
    const created = await api.chatCreate(opts.workspaceId, title);
    const chat = await api.chatSetRuntime(created.id, opts.runtime);
    const ws = useWorkspacesStore.getState();
    const existing = ws.chatsByWorkspace[opts.workspaceId] ?? [];
    useWorkspacesStore.setState({
      chatsByWorkspace: { ...ws.chatsByWorkspace, [opts.workspaceId]: [chat, ...existing] },
    });
    useUIStore
      .getState()
      .navigate({ view: "chat", workspaceId: opts.workspaceId, chatId: chat.id });
    const path =
      useWorkspacesStore
        .getState()
        .workspaces.flatMap((w) => w.folders)
        .find((f) => f.id === opts.folderId)?.path ?? ".";
    const prompt = REVIEW_PROMPT.replaceAll("<base>", base)
      .replace("<intent>", intent)
      .replace("<path>", path);
    await api.chatSend(
      chat.id,
      prompt,
      [],
      toSendOptions(choiceFor(chat, opts.workspaceId), "ask"),
    );
    return chat.id;
  } catch (e) {
    reportError("Couldn't start the review", e);
    return null;
  }
}
