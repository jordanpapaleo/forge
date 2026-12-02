// One agent turn: thought row, prose, steps card, error block (W5.4).
import { Icon } from "@iconify/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Step, Turn } from "../../lib/turns";
import { currentWorkspaceKey, openPanel, usePanelStore } from "../../store/panel";
import { reportError } from "../../store/toast";

function Prose({ text }: { text: string }) {
  return (
    <div className="chat-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // Images in agent output are shown as links: auto-loading a remote
          // URL could leak data the agent was tricked into putting in it.
          img: ({ src, alt }) => (
            <a
              href={typeof src === "string" ? src : undefined}
              onClick={(e) => {
                e.preventDefault();
                if (typeof src === "string")
                  openUrl(src).catch((err) => reportError("Couldn't open the link", err));
              }}
            >
              🖼 {alt || "image"}
            </a>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              onClick={(e) => {
                e.preventDefault();
                if (href) openUrl(href).catch((err) => reportError("Couldn't open the link", err));
              }}
            >
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

function StatusIcon({ status }: { status: Step["status"] }) {
  if (status === "running")
    return (
      <span
        role="img"
        aria-label="Running"
        className="loading loading-spinner h-3.5 w-3.5 text-primary"
      />
    );
  if (status === "Failed")
    return (
      <span role="img" aria-label="Failed">
        <Icon icon="uil:times" className="h-4 w-4 text-error" aria-hidden="true" />
      </span>
    );
  if (status === "Stopped")
    return (
      <span role="img" aria-label="Stopped">
        <Icon icon="uil:minus-circle" className="h-4 w-4 text-muted" aria-hidden="true" />
      </span>
    );
  return (
    <span role="img" aria-label="Done">
      <Icon icon="uil:check" className="h-4 w-4 text-success" aria-hidden="true" />
    </span>
  );
}

function StepsCard({ steps }: { steps: Step[] }) {
  const added = steps.reduce((n, s) => n + s.linesAdded, 0);
  const removed = steps.reduce((n, s) => n + s.linesRemoved, 0);
  return (
    <div className="rounded-lg border border-subtle">
      <div className="flex items-center gap-2 border-b border-subtle px-3 py-1.5 text-[12px]">
        <span className="font-medium">
          {steps.length} {steps.length === 1 ? "step" : "steps"}
        </span>
        {added > 0 && <span className="text-success">+{added}</span>}
        {removed > 0 && <span className="text-error">−{removed}</span>}
      </div>
      <ul aria-label="Steps" className="flex flex-col py-1 text-[12px]">
        {steps.map((s) => (
          <li key={s.id} className="flex flex-col px-3 py-1">
            <div className="flex items-center gap-2">
              <StatusIcon status={s.status} />
              <span className="w-16 shrink-0 font-medium">
                {s.kind === "Tool" ? s.toolName : s.kind}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-muted" title={s.target}>
                {s.target}
              </span>
              {s.linesAdded > 0 && <span className="text-success">+{s.linesAdded}</span>}
              {s.linesRemoved > 0 && <span className="text-error">−{s.linesRemoved}</span>}
              {s.kind === "Terminal" && (
                <button
                  type="button"
                  aria-label={`Open ${s.target} in Terminal`}
                  className="text-[11px] text-primary hover:underline"
                  onClick={() => {
                    openPanel("terminal");
                    usePanelStore.getState().setTerminal(currentWorkspaceKey(), "agent");
                  }}
                >
                  Open
                </button>
              )}
            </div>
            {s.status === "Failed" && s.output && (
              <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-base-200 p-2 font-mono text-[11px]">
                {s.output}
              </pre>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AgentTurn({ turn, onRetry }: { turn: Turn; onRetry: () => void }) {
  const [thoughtOpen, setThoughtOpen] = useState(false);
  const seconds = turn.thinking ? Math.max(1, Math.round(turn.thinking.durationMs / 1000)) : 0;
  const prose = turn.liveText
    ? `${turn.text}${turn.text ? "\n\n" : ""}${turn.liveText}`
    : turn.text;
  return (
    <div className="flex flex-col gap-2">
      {turn.thinking && (
        <div>
          <button
            type="button"
            className="flex items-center gap-1 text-[12px] text-muted hover:text-base-content"
            aria-expanded={thoughtOpen}
            onClick={() => setThoughtOpen(!thoughtOpen)}
          >
            <Icon
              icon={thoughtOpen ? "uil:angle-down" : "uil:angle-right"}
              className="h-4 w-4"
              aria-hidden="true"
            />
            Thought for {seconds}s
          </button>
          {thoughtOpen && turn.thinking.text && (
            <p className="mt-1 whitespace-pre-wrap border-l-2 border-base-300 pl-3 text-[12px] text-muted">
              {turn.thinking.text}
            </p>
          )}
        </div>
      )}
      {prose && <Prose text={prose} />}
      {turn.steps.length > 0 && <StepsCard steps={turn.steps} />}
      {turn.stopped && <div className="text-[12px] text-muted">Stopped</div>}
      {turn.error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-error/40 bg-error/10 p-3 text-[13px]"
        >
          <Icon
            icon="uil:exclamation-triangle"
            className="mt-0.5 h-4 w-4 shrink-0 text-error"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
            {turn.error.message}
          </span>
          {turn.error.retryable && (
            <button type="button" className="btn btn-xs" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}
    </div>
  );
}
