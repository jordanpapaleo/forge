// The open chat in the main area: Voltron's shared ChatView, with Forge's
// pieces given through its slots — the PR pill and bar, the Usage / VS Code /
// Review / PR menu items, "Open" on a command (a Terminal tab), the branch,
// the model defaults and Forge's composer hint.

import type { ContextMenuItem } from "@jordanpapaleo/voltron-ui";
import { type Chat, ChatView, type Step, useModelOptions } from "@jordanpapaleo/voltron-ui/chat";
import { api } from "../../lib/api";
import { otherRuntime, reviewLabel, startReview } from "../../lib/review";
import { useScopedQuery } from "../../lib/scoped-query";
import { openTerminalTab } from "../../lib/terminal";
import { chatBackend, chatStore, prOf, useChatRecord } from "../../store/chats";
import { openPanel } from "../../store/panel";
import { useSettingsStore } from "../../store/settings";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { leaveDeletedChat, useWorkspacesStore } from "../../store/workspaces";

export const FORGE_PLACEHOLDER = "Send a follow-up — @ to add files, folders or Helm notes";

const PR_TONE: Record<string, string> = {
  Merged: "text-primary",
  Draft: "text-muted",
  Closed: "text-muted",
};

/** The chat's pull request, beside the chat menu. */
function PrPill({ chat }: { chat: Chat | undefined }) {
  const pr = prOf(chat);
  if (!pr) return null;
  const state = pr.state ?? "Open";
  return (
    <button
      type="button"
      aria-label={`Pull request #${pr.number}, ${state}`}
      title={`Pull request #${pr.number} (${state}) — show the PR tool`}
      className={`shrink-0 rounded-full bg-base-200 px-2 py-0.5 font-mono text-[11px] hover:bg-base-300 ${PR_TONE[state] ?? "text-success"}`}
      onClick={() => openPanel("pr")}
    >
      #{pr.number}
    </button>
  );
}

/** Above the chat box: the pull request opened from this chat. */
function PrBar({ chat }: { chat: Chat | undefined }) {
  const pr = prOf(chat);
  if (!pr) return null;
  const state = pr.state ?? "Open";
  return (
    <section
      aria-label="Pull request"
      className="mb-2 flex items-center gap-2 rounded-lg border border-subtle px-3 py-1.5 text-[12px]"
    >
      <span className="font-mono font-medium">#{pr.number}</span>
      <span className={PR_TONE[state] ?? "text-success"}>{state}</span>
      <span className="flex-1" />
      {pr.url && (
        <button
          type="button"
          className="btn btn-ghost btn-xs"
          onClick={() =>
            chatBackend()
              .openUrl(pr.url ?? "")
              .catch((e) => reportError("Couldn't open the link", e))
          }
        >
          Open on GitHub
        </button>
      )}
      <button type="button" className="btn btn-ghost btn-xs" onClick={() => openPanel("pr")}>
        Checks & reviews
      </button>
    </section>
  );
}

/** "Open" on a command the agent ran: runs it in a new Terminal tab. */
function turnActions(workspaceId: string | null) {
  return (step: Step) => {
    if (!workspaceId || step.kind !== "Terminal") return null;
    return (
      <button
        type="button"
        aria-label={`Open ${step.target} in Terminal`}
        className="text-[11px] text-primary hover:underline"
        onClick={() => openTerminalTab(workspaceId, { title: step.target, command: step.target })}
      >
        Open
      </button>
    );
  };
}

function menuItems(chat: Chat): ContextMenuItem[] {
  const fail = (what: string) => (e: unknown) => reportError(what, e);
  const reviewer = otherRuntime(chat.runtime);
  const pr = prOf(chat);
  return [
    { kind: "action", label: "Usage & cost", onClick: () => openPanel("usage") },
    {
      kind: "action",
      label: "Open in VS Code",
      onClick: () => {
        api.workspaceOpenInVscode(chat.scope).catch(fail("Couldn't open VS Code"));
      },
    },
    {
      kind: "action",
      label: reviewLabel(reviewer),
      onClick: () => {
        const folderId = useWorkspacesStore.getState().workspaces.find((w) => w.id === chat.scope)
          ?.folders[0]?.id;
        if (folderId) {
          void startReview({
            workspaceId: chat.scope,
            fromChatId: chat.id,
            folderId,
            runtime: reviewer,
          });
        }
      },
    },
    {
      kind: "action",
      label: pr ? `Pull request #${pr.number}` : "Create pull request…",
      onClick: () => openPanel("pr"),
    },
  ];
}

export function ForgeChatView({ chatId }: { chatId: string }) {
  const backend = chatBackend();
  const chat = useChatRecord(chatId);
  const workspaceId = chat?.scope ?? null;
  const override = useWorkspacesStore(
    (s) => s.workspaces.find((w) => w.id === workspaceId)?.modelOverride ?? null,
  );
  const appDefault = useSettingsStore((s) => s.defaultModel);
  const modelOptions = useModelOptions(backend, {
    onSignIn: () => useUIStore.getState().openSettings("models"),
    onError: reportError,
  });
  // The primary folder's branch, kept fresh with the workspace.
  const primaryFolderId = useWorkspacesStore(
    (s) => s.workspaces.find((w) => w.id === workspaceId)?.folders[0]?.id ?? null,
  );
  const branchInfo = useScopedQuery(
    `branch:${primaryFolderId}`,
    primaryFolderId ? workspaceId : null,
    () => api.gitBranchInfo(primaryFolderId ?? ""),
  );

  return (
    <ChatView
      chatId={chatId}
      backend={backend}
      store={chatStore()}
      modelOptions={modelOptions}
      modelDefaults={[override, appDefault]}
      branch={branchInfo.data?.branch ?? null}
      placeholder={FORGE_PLACEHOLDER}
      headerActions={<PrPill chat={chat} />}
      menuItems={menuItems}
      turnActions={turnActions(workspaceId)}
      beforeComposer={<PrBar chat={chat} />}
      onContextClick={() => openPanel("usage")}
      onDeleted={(id) => {
        if (workspaceId) leaveDeletedChat(workspaceId, id);
      }}
      onError={reportError}
    />
  );
}
