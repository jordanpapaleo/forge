// Settings › Models: whether Claude Code (the agent Forge drives) is
// installed and signed in. Providers and API keys arrive with the providers plan.
import { useCallback, useEffect, useState } from "react";
import type { ClaudeStatus } from "../../bindings/ClaudeStatus";
import { api } from "../../lib/api";
import { reportError } from "../../store/toast";

function plural(plan: string) {
  return `${plan.charAt(0).toUpperCase()}${plan.slice(1)} plan`;
}

function Summary({ s }: { s: ClaudeStatus }) {
  if (!s.installed) {
    return (
      <div className="flex flex-col gap-1">
        <Status tone="error" text="Claude Code not found" />
        <p className="text-[12px] text-muted">
          Install Claude Code, then run <code>claude</code> once in a terminal to sign in.
        </p>
      </div>
    );
  }
  if (!s.loggedIn) {
    return (
      <div className="flex flex-col gap-1">
        <Status tone="warning" text="Not signed in" />
        <p className="text-[12px] text-muted">
          Run <code>claude auth login</code> in a terminal, then Recheck.
        </p>
      </div>
    );
  }
  const parts = [
    "Signed in",
    s.authMethod === "claude.ai" && s.plan
      ? plural(s.plan)
      : s.authMethod === "claude.ai"
        ? null
        : "API key",
    s.email,
  ].filter(Boolean);
  return <Status tone="success" text={parts.join(" · ")} />;
}

function Status({ tone, text }: { tone: "success" | "warning" | "error"; text: string }) {
  const dot = { success: "bg-success", warning: "bg-warning", error: "bg-error" }[tone];
  return (
    <div className="flex items-center gap-2 font-medium">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${dot}`} />
      <span>{text}</span>
    </div>
  );
}

export function ModelsTab() {
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const check = useCallback(async () => {
    setChecking(true);
    try {
      setStatus(await api.claudeStatus());
    } catch (e) {
      reportError("Couldn't check Claude Code", e);
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    check();
  }, [check]);

  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-3 rounded-lg border border-subtle p-4">
        <div className="flex items-center justify-between">
          <span className="font-semibold">Claude Code</span>
          <button type="button" className="btn btn-xs" disabled={checking} onClick={check}>
            Recheck
          </button>
        </div>
        {status ? (
          <Summary s={status} />
        ) : (
          <span
            role="status"
            className="loading loading-spinner loading-sm"
            aria-label="Checking"
          />
        )}
        {status?.installed && (
          <p className="text-[12px] text-muted">
            Version {status.version ?? "unknown"} · <code>{status.path}</code>
          </p>
        )}
        <p className="text-[12px] text-muted">
          Forge runs your Claude Code and uses its login. Forge never sees your token.
        </p>
      </div>
      <p className="text-[12px] text-muted">
        Other providers and API keys arrive with the providers plan.
      </p>
    </div>
  );
}
