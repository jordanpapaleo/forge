// Terminal (W7): the agent's commands for this chat, the user's shells and
// the dev server, for the current workspace. Sessions keep running when you
// switch workspaces.
import { Icon } from "@iconify/react";
import { useEffect, useMemo } from "react";
import type { SessionInfo } from "../../bindings/SessionInfo";
import type { TermKind } from "../../bindings/TermKind";
import { api } from "../../lib/api";
import { useScopedQuery } from "../../lib/scoped-query";
import { onTermExit } from "../../lib/terminal-events";
import { useChatStore } from "../../store/chat";
import { usePanelStore } from "../../store/panel";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { XtermView } from "./XtermView";

export const AGENT = "agent";

function useAgentSteps() {
  const entry = useUIStore((s) => s.history[s.index]);
  const chatId = entry.view === "chat" ? entry.chatId : null;
  const turns = useChatStore((s) => (chatId ? s.chats[chatId]?.turns : undefined));
  return useMemo(
    () => (turns ?? []).flatMap((t) => t.steps.filter((s) => s.kind === "Terminal")),
    [turns],
  );
}

function AgentSession() {
  const steps = useAgentSteps();
  if (steps.length === 0) {
    return (
      <p className="p-4 text-[12px] text-muted">The agent hasn't run any commands in this chat.</p>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 font-mono text-[12px]">
      {steps.map((s) => (
        <div key={s.id}>
          <div className={s.status === "Failed" ? "text-error" : "text-success"}>$ {s.target}</div>
          {s.output && <pre className="mt-1 whitespace-pre-wrap text-muted">{s.output}</pre>}
          {s.status === "running" && <span className="loading loading-dots loading-xs" />}
        </div>
      ))}
    </div>
  );
}

export function TerminalTab({
  workspaceId,
  devCommand,
}: {
  workspaceId: string;
  devCommand: string | null;
}) {
  const sessions = useScopedQuery("terminals", workspaceId, api.termList);
  const agentSteps = useAgentSteps();
  const selected = usePanelStore((s) => s.forWorkspace(workspaceId).terminal);
  const setTerminal = usePanelStore((s) => s.setTerminal);
  const list: SessionInfo[] = sessions.data ?? [];
  // A saved selection may point at a session that ended (e.g. after a relaunch).
  const valid = (id: string | undefined): id is string =>
    id !== undefined && ((id === AGENT && agentSteps.length > 0) || list.some((s) => s.id === id));
  const current = valid(selected)
    ? selected
    : agentSteps.length > 0
      ? AGENT
      : (list[0]?.id ?? null);
  const devRunning = list.some((s) => s.kind === "Dev" && s.running);

  useEffect(() => onTermExit(() => sessions.reload()), [sessions.reload]);

  async function open(kind: TermKind) {
    try {
      const s = await api.termOpen(workspaceId, kind);
      setTerminal(workspaceId, s.id);
      sessions.reload();
    } catch (e) {
      reportError("Couldn't open a terminal", e);
    }
  }

  const cwd = list[0]?.cwd ?? "";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-subtle px-2 py-1 text-[12px]">
        <div
          role="tablist"
          aria-label="Terminal sessions"
          className="flex min-w-0 items-center gap-1 overflow-x-auto"
        >
          {agentSteps.length > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={current === AGENT}
              onClick={() => setTerminal(workspaceId, AGENT)}
              className={`flex items-center gap-1 rounded px-2 py-0.5 ${current === AGENT ? "bg-base-200 font-semibold" : "text-muted"}`}
            >
              agent
              <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">agent</span>
            </button>
          )}
          {list.map((s) => (
            <span key={s.id} className="flex items-center">
              <button
                type="button"
                role="tab"
                aria-selected={current === s.id}
                onClick={() => setTerminal(workspaceId, s.id)}
                className={`flex items-center gap-1 rounded px-2 py-0.5 ${current === s.id ? "bg-base-200 font-semibold" : "text-muted"}`}
              >
                {s.kind === "Dev" && (
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${s.running ? "bg-success" : "bg-base-300"}`}
                  />
                )}
                {s.title}
              </button>
              <button
                type="button"
                aria-label={`Close ${s.title}`}
                title={s.running ? "Stop and close" : "Close"}
                className="workspace-toolbar-button h-5 w-5"
                onClick={() =>
                  api
                    .termClose(s.id)
                    .then(() => sessions.reload())
                    .catch((e) => reportError("Couldn't close the terminal", e))
                }
              >
                <Icon icon="uil:times" className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
        <button
          type="button"
          className="workspace-toolbar-button h-6 w-6"
          aria-label="New terminal"
          onClick={() => open("User")}
        >
          <Icon icon="uil:plus" className="h-4 w-4" aria-hidden="true" />
        </button>
        {devCommand && !devRunning && (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => open("Dev")}>
            Start dev server
          </button>
        )}
        <span className="flex-1" />
        {cwd && <span className="truncate font-mono text-[11px] text-muted">{cwd}</span>}
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {current === AGENT ? (
          <AgentSession />
        ) : current ? (
          <XtermView key={current} sessionId={current} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-[12px] text-muted">
            No terminals yet.
            <button type="button" className="btn btn-sm" onClick={() => open("User")}>
              Open a terminal
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
