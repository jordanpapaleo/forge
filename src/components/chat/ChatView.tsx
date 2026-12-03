// A chat: session line, turns, running bar, composer. Renders only from the
// chat store (ForgeEvents).
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentsConfig } from "../../bindings/AgentsConfig";
import type { Attachment } from "../../bindings/Attachment";
import type { SendOptions } from "../../bindings/SendOptions";
import { api } from "../../lib/api";
import { useChoiceFor } from "../../lib/choose";
import { toSendOptions } from "../../lib/models";
import { useScopedQuery } from "../../lib/scoped-query";
import { slashItems } from "../../lib/slash";
import type { Turn } from "../../lib/turns";
import { contextPercent, summarizeUsage } from "../../lib/usage";
import { useChatStore } from "../../store/chat";
import { openPanel } from "../../store/panel";
import { reportError } from "../../store/toast";
import { useWorkspacesStore } from "../../store/workspaces";
import { AgentTurn } from "./AgentTurn";
import { ChatMenu } from "./ChatMenu";
import { Composer } from "./Composer";
import { UserBubble } from "./UserBubble";

const EMPTY: Turn[] = [];

function runningLabel(turn: Turn | undefined) {
  const step = [...(turn?.steps ?? [])].reverse().find((s) => s.status === "running");
  if (!step) return "Working";
  if (step.kind === "Terminal") return "Running a command";
  if (step.kind === "Browser") return "Testing in the browser";
  if (step.kind === "Edited" || step.kind === "Created") return "Editing files";
  if (step.kind === "Read") return "Reading";
  return `Using ${step.toolName}`;
}

export function ChatView({ chatId }: { chatId: string }) {
  const chat = useChatStore((s) => s.chats[chatId]);
  const open = useChatStore((s) => s.open);
  const send = useChatStore((s) => s.send);
  const stop = useChatStore((s) => s.stop);
  const turns = chat?.turns ?? EMPTY;
  const running = turns.find((t) => t.status === "running");
  const endRef = useRef<HTMLDivElement>(null);
  const lastOptions = useRef<SendOptions | null>(null);

  useEffect(() => {
    open(chatId).catch((e) => reportError("Couldn't load the chat", e));
  }, [chatId, open]);

  const userCount = turns.filter((t) => t.user).length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when a new message arrives
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [userCount]);

  useEffect(() => {
    if (!running) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        stop(chatId).catch((err) => reportError("Couldn't stop the agent", err));
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [running, chatId, stop]);

  // The chat's row (runtime, session) from the workspace list.
  const record = useWorkspacesStore((s) =>
    Object.values(s.chatsByWorkspace)
      .flat()
      .find((c) => c.id === chatId),
  );

  function switchRuntime(runtime: string) {
    api
      .chatSetRuntime(chatId, runtime)
      .then((c) => useWorkspacesStore.getState().upsertChat(c))
      .catch((e) => reportError("Couldn't switch the model family", e));
  }

  // The model to start on: the chat's last one, else the workspace's or app's default.
  const initialChoice = useChoiceFor(record, record?.workspaceId);
  // The primary folder's branch, kept fresh with the workspace.
  const primaryFolderId = useWorkspacesStore(
    (s) => s.workspaces.find((w) => w.id === record?.workspaceId)?.folders[0]?.id ?? null,
  );
  const branchInfo = useScopedQuery(
    `branch:${primaryFolderId}`,
    primaryFolderId ? (record?.workspaceId ?? null) : null,
    () => api.gitBranchInfo(primaryFolderId ?? ""),
  );

  function doSend(text: string, attachments: Attachment[], options: SendOptions) {
    lastOptions.current = options;
    // Remember the choice now (the backend saves it too), so reopening the
    // chat offers the same model.
    if (record && (record.model !== options.model || record.connection !== options.connection)) {
      useWorkspacesStore
        .getState()
        .upsertChat({ ...record, model: options.model, connection: options.connection });
    }
    send(chatId, text, attachments, options).catch((e) => reportError("Couldn't send", e));
  }

  function retry() {
    const last = [...turns].reverse().find((t) => t.user)?.user;
    if (last)
      doSend(
        last.text,
        last.attachments,
        lastOptions.current ?? toSendOptions(initialChoice, "agent"),
      );
  }

  const summary = summarizeUsage(turns);
  const contextPct = summary?.contextWindow ? contextPercent(summary) : null;
  const session = chat?.session;
  // Before the session reports its commands, offer the user's ~/.agents ones.
  const [agents, setAgents] = useState<AgentsConfig | null>(null);
  useEffect(() => {
    if (session) return;
    api
      .agentsConfig()
      .then(setAgents)
      .catch(() => {});
  }, [session]);
  const slash = useMemo(() => slashItems(session, agents), [session, agents]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-subtle px-6 py-1 text-[11px] text-muted">
        <span className="min-w-0 flex-1 truncate" title={session?.skills.join(", ")}>
          {session
            ? `Claude Code · ${session.model} · ${session.skills.length} skills · ${session.mcpServers.length} MCP`
            : "Claude Code"}
        </span>
        <ChatMenu chatId={chatId} />
      </div>
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        style={{ fontSize: "var(--chat-font-size, 14px)" }}
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-6">
          {turns.length === 0 && chat && (
            <p className="py-16 text-center text-muted">What should we work on?</p>
          )}
          {turns.map((t, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: turns are append-only
            <div key={i} className="flex flex-col gap-3">
              {t.user && <UserBubble user={t.user} />}
              {t.steers?.map((m, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: steers are append-only
                <div key={j} className="flex flex-col items-end gap-1">
                  <span className="text-[11px] text-muted">Added mid-turn</span>
                  <UserBubble user={{ ...m, queued: false }} />
                </div>
              ))}
              {t.status !== "pending" && <AgentTurn turn={t} onRetry={retry} />}
            </div>
          ))}
          <div ref={endRef} />
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl shrink-0 px-6 pb-4">
        {running && (
          <div className="mb-2 flex items-center gap-2 text-[12px] text-muted">
            <span aria-hidden="true" className="loading loading-spinner h-3 w-3 text-primary" />
            <span className="flex-1">{runningLabel(running)}</span>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => stop(chatId).catch((e) => reportError("Couldn't stop the agent", e))}
            >
              Stop ⌃C
            </button>
          </div>
        )}
        <Composer
          chatId={chatId}
          contextPercent={contextPct}
          onSend={doSend}
          slashItems={slash}
          runtime={record?.runtime === "codex" ? "codex" : "claude-code"}
          locked={turns.length > 0 || Boolean(record?.runtimeSessionId)}
          initialChoice={initialChoice}
          branch={branchInfo.data?.branch ?? null}
          onContextClick={() => openPanel("usage")}
          onRuntimeChange={switchRuntime}
        />
      </div>
    </div>
  );
}
