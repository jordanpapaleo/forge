// Settings › Models › Connections: model providers beyond the Claude and
// ChatGPT logins (gateways, OpenRouter, xAI, local servers, …). Each runs in
// the agent that speaks its API: Claude Code or Codex.
import { useEffect, useState } from "react";
import { agentFor } from "../../lib/presets";
import { useConnectionsStore } from "../../store/connections";
import { ConnectionForm } from "./ConnectionForm";

export function ConnectionsCard() {
  const views = useConnectionsStore((s) => s.views);
  const checks = useConnectionsStore((s) => s.checks);
  const load = useConnectionsStore((s) => s.load);
  /** "new", a connection id, or null. */
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <section
      aria-label="Connections"
      className="flex flex-col gap-3 rounded-lg border border-subtle p-4"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold">Connections</span>
        {editing === null && (
          <button
            type="button"
            className="btn btn-xs btn-primary"
            onClick={() => setEditing("new")}
          >
            Add connection
          </button>
        )}
      </div>
      {views.length > 0 && (
        <ul className="flex flex-col gap-2">
          {views.map((v) => {
            const c = v.connection;
            const check = checks[c.id];
            return (
              <li key={c.id} aria-label={c.name} className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{c.name}</span>
                  <span className="text-[12px] text-muted">via {agentFor(c.style)}</span>
                  <span className="ml-auto flex items-center gap-2 text-[12px]">
                    {!check ? (
                      <span className="text-muted">Checking…</span>
                    ) : check.reachable ? (
                      <>
                        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-success" />
                        {`Reachable · ${check.models.length} models`}
                      </>
                    ) : (
                      <>
                        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-error" />
                        {check.error}
                      </>
                    )}
                  </span>
                  {editing === null && (
                    <button type="button" className="btn btn-xs" onClick={() => setEditing(c.id)}>
                      Edit
                    </button>
                  )}
                </div>
                {editing === c.id && <ConnectionForm editing={v} onDone={() => setEditing(null)} />}
              </li>
            );
          })}
        </ul>
      )}
      {editing === "new" && <ConnectionForm onDone={() => setEditing(null)} />}
      <p className="text-[12px] text-muted">
        Use models from other providers: an AI gateway, OpenRouter, xAI, Hugging Face, or a model
        running on this Mac. Endpoints speaking the Anthropic API run in Claude chats; OpenAI
        Responses API endpoints run in OpenAI chats. Models not made for an agent may use its tools
        less reliably.
      </p>
    </section>
  );
}
