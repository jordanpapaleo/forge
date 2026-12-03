// The Agent tool: the commands the agent ran in the open chat, with output.
import { useMemo } from "react";
import { useChatStore } from "../../store/chat";
import { useUIStore } from "../../store/ui";

function useAgentSteps() {
  const entry = useUIStore((s) => s.history[s.index]);
  const chatId = entry.view === "chat" ? entry.chatId : null;
  const turns = useChatStore((s) => (chatId ? s.chats[chatId]?.turns : undefined));
  return useMemo(
    () => (turns ?? []).flatMap((t) => t.steps.filter((s) => s.kind === "Terminal")),
    [turns],
  );
}

/** The agent's commands in the open chat. */
export function AgentTab() {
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
