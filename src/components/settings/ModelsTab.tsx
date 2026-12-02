// Settings › Models: whether the agents Forge drives — Claude Code, and Codex
// for OpenAI models — are installed and signed in.
import { useCallback, useEffect, useState } from "react";
import type { ClaudeStatus } from "../../bindings/ClaudeStatus";
import { api } from "../../lib/api";
import { useModelOptions } from "../../lib/model-options";
import { useCodexStore } from "../../store/codex";
import { useSettingsStore } from "../../store/settings";
import { reportError } from "../../store/toast";
import { MenuButton } from "../menu/MenuButton";
import { ConnectionsCard } from "./ConnectionsCard";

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

function CodexCard() {
  const status = useCodexStore((s) => s.status);
  const signingIn = useCodexStore((s) => s.signingIn);
  const load = useCodexStore((s) => s.load);
  const signIn = useCodexStore((s) => s.signIn);
  const signInUrl = useCodexStore((s) => s.signInUrl);
  const cancelSignIn = useCodexStore((s) => s.cancelSignIn);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    load();
  }, [load]);
  async function recheck() {
    setChecking(true);
    await load(true);
    setChecking(false);
  }
  return (
    <section
      aria-label="OpenAI (Codex)"
      className="flex flex-col gap-3 rounded-lg border border-subtle p-4"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold">OpenAI (Codex)</span>
        <button type="button" className="btn btn-xs" disabled={checking} onClick={recheck}>
          Recheck
        </button>
      </div>
      {!status ? (
        <span role="status" className="loading loading-spinner loading-sm" aria-label="Checking" />
      ) : !status.installed ? (
        <div className="flex flex-col gap-1">
          <Status tone="error" text="Codex CLI not found" />
          <p className="text-[12px] text-muted">
            Install it with <code>brew install codex</code>, then Recheck.
          </p>
        </div>
      ) : !status.signedIn ? (
        <div className="flex flex-col gap-2">
          <Status tone="warning" text="Not signed in" />
          <button
            type="button"
            className="btn btn-xs btn-primary self-start"
            disabled={signingIn}
            onClick={signIn}
          >
            Sign in with ChatGPT
          </button>
          {signingIn && (
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
              <span aria-live="polite">Finish signing in in your browser…</span>
              {signInUrl && (
                <a className="link" href={signInUrl} target="_blank" rel="noreferrer">
                  Open the sign-in page
                </a>
              )}
              <button type="button" className="btn btn-xs" onClick={cancelSignIn}>
                Cancel
              </button>
            </div>
          )}
        </div>
      ) : (
        <Status
          tone="success"
          text={[
            "Signed in",
            status.plan === "API key" ? "API key" : status.plan && plural(status.plan),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      )}
      {status?.installed && (
        <p className="text-[12px] text-muted">
          {`Version ${status.version ?? "unknown"}`}
          {status.signedIn ? ` · ${status.models.length} models` : ""}
        </p>
      )}
      <p className="text-[12px] text-muted">
        OpenAI models run through your Codex CLI and its ChatGPT sign-in. Forge never sees your
        token.
      </p>
    </section>
  );
}

export function ModelsTab() {
  const defaultModel = useSettingsStore((s) => s.defaultModel);
  const setDefaultModel = useSettingsStore((s) => s.setDefaultModel);
  const modelOptions = useModelOptions();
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
      <section
        aria-label="Claude Code"
        className="flex flex-col gap-3 rounded-lg border border-subtle p-4"
      >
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
      </section>
      <CodexCard />
      <ConnectionsCard />
      <div className="flex items-center gap-2">
        <span>Default for new chats</span>
        <MenuButton<string>
          label="New chats use"
          value={defaultModel}
          options={modelOptions}
          onChange={(key) => setDefaultModel(key).catch((e) => reportError("Couldn't save", e))}
        />
      </div>
      <p className="text-[12px] text-muted">
        A workspace can use its own default (Edit workspace). A chat keeps the model it last used.
      </p>
    </div>
  );
}
