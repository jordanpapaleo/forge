// Usage: the chat's context window and token/cost totals, and Compact.
import { useMemo } from "react";
import { choiceFor } from "../../lib/choose";
import { toSendOptions } from "../../lib/models";
import type { Turn } from "../../lib/turns";
import { contextPercent, formatCost, formatTokens, summarizeUsage } from "../../lib/usage";
import { useChatStore } from "../../store/chat";
import { reportError } from "../../store/toast";
import { useWorkspacesStore } from "../../store/workspaces";

/** Asks the chat's agent to summarize the conversation so far (`/compact`). */
function compact(chatId: string) {
  const chat = Object.values(useWorkspacesStore.getState().chatsByWorkspace)
    .flat()
    .find((c) => c.id === chatId);
  useChatStore
    .getState()
    .send(chatId, "/compact", [], toSendOptions(choiceFor(chat, chat?.workspaceId ?? ""), "agent"))
    .catch((e) => reportError("Couldn't compact the conversation", e));
}

const EMPTY: Turn[] = [];

function Row({
  label,
  value,
  strong,
  indent,
}: {
  label: string;
  value: string;
  strong?: boolean;
  indent?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between py-1 ${indent ? "pl-4 text-muted" : ""} ${strong ? "font-semibold" : ""}`}
    >
      <span>{label}</span>
      <span className="font-mono">{value}</span>
    </div>
  );
}

export function UsageTab({ chatId }: { chatId: string }) {
  const turns = useChatStore((s) => s.chats[chatId]?.turns ?? EMPTY);
  const u = useMemo(() => summarizeUsage(turns), [turns]);
  if (!u) return <p className="p-4 text-[12px] text-muted">No turns yet</p>;
  const pct = contextPercent(u);
  const running = turns.some((t) => t.status !== "done");
  return (
    <div className="flex flex-col gap-4 overflow-y-auto p-4 text-[13px]">
      <section className="rounded-lg border border-subtle p-4">
        <div className="mb-2 flex items-baseline justify-between">
          <h3 className="font-semibold">Context window</h3>
          <span className="text-[12px] text-muted">
            {pct}% used ({100 - pct}% left)
          </span>
        </div>
        <progress
          className="progress progress-primary w-full"
          aria-label="Context window"
          value={pct}
          max={100}
        />
        <div className="mt-1 text-right font-mono text-[12px] text-muted">
          {formatTokens(u.contextUsed)} / {formatTokens(u.contextWindow)}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            className="btn btn-xs"
            disabled={running}
            onClick={() => compact(chatId)}
          >
            Compact conversation
          </button>
          <span className="text-[11px] text-muted">
            The agent replaces the conversation so far with a summary, freeing context. It can't be
            undone.
          </span>
        </div>
      </section>
      <section className="rounded-lg border border-subtle p-4">
        <h3 className="mb-2 font-semibold">Token usage</h3>
        <Row label="Input" value={formatTokens(u.input)} />
        <Row label="Cache hit" value={formatTokens(u.cacheRead)} indent />
        <Row label="Cache write" value={formatTokens(u.cacheWrite)} indent />
        <Row label="Output" value={formatTokens(u.output)} />
        <div className="my-1 border-t border-subtle" />
        <Row label="Total" value={formatTokens(u.total)} strong />
        <div className="my-1 border-t border-subtle" />
        <Row label="Total cost" value={formatCost(u.costUsd)} strong />
        <p className="mt-2 text-[11px] text-muted">
          Cost is what Claude Code reports; on a subscription it's an estimate, not a charge.
        </p>
      </section>
    </div>
  );
}
