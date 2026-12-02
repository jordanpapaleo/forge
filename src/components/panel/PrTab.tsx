// PR (W10): the pull request for each workspace folder's current branch —
// checks, reviews, review comments → agent, push, and creating a PR — on
// github.com or GitHub Enterprise, through the user's `gh`.
import { Icon } from "@iconify/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import type { BranchInfo } from "../../bindings/BranchInfo";
import type { GhStatus } from "../../bindings/GhStatus";
import type { PrState } from "../../bindings/PrState";
import type { PrSummary } from "../../bindings/PrSummary";
import type { PullRequest } from "../../bindings/PullRequest";
import type { ReviewComment } from "../../bindings/ReviewComment";
import type { WorkspaceView } from "../../bindings/WorkspaceView";
import { api } from "../../lib/api";
import { choiceFor } from "../../lib/choose";
import { toSendOptions } from "../../lib/models";
import { relativeTime } from "../../lib/relative-time";
import { emitRefresh, useScopedQuery } from "../../lib/scoped-query";
import { onTermExit } from "../../lib/terminal-events";
import { useChatStore } from "../../store/chat";
import { openPanel, usePanelStore } from "../../store/panel";
import { reportError, useToastStore } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { basename } from "../layout/LeftColumn";

interface FolderGitHub {
  status: GhStatus;
  branch: BranchInfo;
  pr: PullRequest | null;
  /** Why the PR couldn't be read (SSO, rate limit, network…). */
  prError: string | null;
  recent: PrSummary[];
  comments: ReviewComment[];
}

/** GitHub is reloaded at most this often on file/turn refreshes. */
const GITHUB_REFRESH_MS = 60_000;

async function loadFolder(folderId: string): Promise<FolderGitHub> {
  const [status, branch] = await Promise.all([api.ghStatus(folderId), api.gitBranchInfo(folderId)]);
  if (!status.installed || !status.loggedIn || status.reason) {
    return { status, branch, pr: null, prError: null, recent: [], comments: [] };
  }
  const [prResult, recent] = await Promise.all([
    api.ghPr(folderId).then(
      (pr) => ({ pr, prError: null }),
      (e: unknown) => ({ pr: null, prError: e instanceof Error ? e.message : String(e) }),
    ),
    api.ghRecentPrs(folderId).catch(() => [] as PrSummary[]),
  ]);
  const { pr, prError } = prResult;
  const comments = pr ? await api.ghReviewComments(folderId, pr.url).catch(() => []) : [];
  return { status, branch, pr, prError, recent, comments };
}

const PILL: Record<PrState, string> = {
  Open: "bg-success/20 text-success",
  Draft: "bg-base-300 text-muted",
  Merged: "bg-primary/20 text-primary",
  Closed: "bg-error/20 text-error",
};

const REVIEW: Record<string, string> = {
  APPROVED: "Approved",
  CHANGES_REQUESTED: "Changes requested",
  REVIEW_REQUIRED: "Review required",
};

function useCurrentChatId(): string | null {
  return useUIStore((s) => {
    const e = s.history[s.index];
    return e.view === "chat" ? e.chatId : null;
  });
}

async function sendToAgent(chatId: string | null, text: string) {
  if (!chatId) {
    useToastStore.getState().showToast("Open a chat to send this to the agent.", "error");
    return;
  }
  try {
    const chat = Object.values(useWorkspacesStore.getState().chatsByWorkspace)
      .flat()
      .find((c) => c.id === chatId);
    const choice = choiceFor(chat, chat?.workspaceId ?? "");
    await useChatStore.getState().send(chatId, text, [], toSendOptions(choice, "agent"));
  } catch (e) {
    reportError("Couldn't send to the agent", e);
  }
}

const open = (url: string) => openUrl(url).catch((e) => reportError("Couldn't open the link", e));

function PrCard({
  pr,
  folderId,
  ahead,
  workspaceId,
  onChanged,
}: {
  pr: PullRequest;
  folderId: string;
  ahead: number;
  workspaceId: string;
  onChanged: () => void;
}) {
  const chatId = useCurrentChatId();
  const fromChat = useWorkspacesStore((s) =>
    (s.chatsByWorkspace[workspaceId] ?? []).find((c) => c.prNumber === pr.number),
  );
  const passed = pr.checks.filter((c) => c.bucket === "pass").length;
  const failing = pr.checks.filter((c) => c.bucket === "fail");
  const navigate = useUIStore((s) => s.navigate);
  return (
    <section
      aria-label={`Pull request #${pr.number}`}
      className="flex flex-col gap-3 rounded-lg border border-subtle p-3 text-[12px]"
    >
      <div className="flex items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 font-semibold ${PILL[pr.state]}`}>
          {pr.state}
        </span>
        <span className="font-mono text-muted">#{pr.number}</span>
        <span className="text-muted">updated {relativeTime(pr.updatedAt)}</span>
      </div>
      <button
        type="button"
        className="text-left text-[14px] font-semibold hover:underline"
        onClick={() => open(pr.url)}
      >
        {pr.title}
      </button>
      <div className="flex flex-wrap gap-x-3 text-muted">
        <span>{pr.author}</span>
        <span>{pr.changedFiles} files</span>
        <span className="text-success">+{pr.additions}</span>
        <span className="text-error">−{pr.deletions}</span>
        {fromChat && (
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => navigate({ view: "chat", workspaceId, chatId: fromChat.id })}
          >
            from chat “{fromChat.title}”
          </button>
        )}
      </div>
      {pr.checks.length > 0 && (
        <div>
          <div className="mb-1 font-medium">
            Checks · <span>{`${passed} of ${pr.checks.length} passed`}</span>
          </div>
          <ul className="flex flex-col gap-0.5">
            {pr.checks.map((c) => (
              <li key={c.name} className="flex items-center gap-2">
                <span
                  aria-label={c.bucket}
                  role="img"
                  className={`h-2 w-2 rounded-full ${c.bucket === "pass" ? "bg-success" : c.bucket === "fail" ? "bg-error" : "bg-warning"}`}
                />
                <span className="flex-1 truncate">{c.name}</span>
                {c.durationSecs !== null && (
                  <span className="text-muted">{Math.round(c.durationSecs)}s</span>
                )}
                {c.link && (
                  <button
                    type="button"
                    aria-label={`Logs for ${c.name}`}
                    className="text-primary hover:underline"
                    onClick={() => open(c.link)}
                  >
                    Logs
                  </button>
                )}
              </li>
            ))}
          </ul>
          {failing.length > 0 && (
            <button
              type="button"
              className="btn btn-xs mt-2"
              onClick={() =>
                sendToAgent(
                  chatId,
                  `These checks are failing on PR #${pr.number}. Find out why and fix them:\n\n${failing
                    .map((c) => `- ${c.name}: ${c.link}`)
                    .join("\n")}`,
                )
              }
            >
              Ask agent to fix checks
            </button>
          )}
        </div>
      )}
      {pr.reviewDecision && (
        <div>
          <span className="font-medium">Reviews · </span>
          <span>{REVIEW[pr.reviewDecision] ?? pr.reviewDecision}</span>
        </div>
      )}
      {pr.state === "Merged" && <p className="text-muted">Merged — you can delete the branch.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-xs" onClick={() => open(pr.url)}>
          Open on GitHub ↗
        </button>
        {ahead > 0 && pr.state !== "Merged" && (
          <button
            type="button"
            className="btn btn-xs btn-primary"
            onClick={() =>
              api
                .gitPush(folderId)
                .then(() => {
                  useToastStore.getState().showToast(`Pushed ${ahead} commits`, "info");
                  onChanged();
                })
                .catch((e) => reportError("Couldn't push", e))
            }
          >
            Push {ahead} commits
          </button>
        )}
        <button
          type="button"
          className="btn btn-xs"
          onClick={() =>
            navigator.clipboard.writeText(pr.url).catch((e) => reportError("Couldn't copy", e))
          }
        >
          Copy link
        </button>
      </div>
    </section>
  );
}

function Comments({ comments }: { comments: ReviewComment[] }) {
  const chatId = useCurrentChatId();
  if (comments.length === 0) return null;
  return (
    <section aria-label="Review comments" className="flex flex-col gap-2 text-[12px]">
      <h3 className="font-semibold">Review comments</h3>
      {comments.map((c) => (
        <div key={c.id} className="rounded-lg border border-subtle p-2">
          <div className="mb-1 flex items-center gap-2 text-muted">
            <span className="font-medium text-base-content">{c.author}</span>
            <button
              type="button"
              className="font-mono hover:underline"
              onClick={() => openPanel("changes")}
            >
              {c.path}
              {c.line !== null ? `:${c.line}` : ""}
            </button>
          </div>
          <p className="whitespace-pre-wrap">{c.body}</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() =>
                sendToAgent(
                  chatId,
                  `Address this review comment from ${c.author} on ${c.path}${c.line !== null ? `:${c.line}` : ""}:\n\n${c.body}`,
                )
              }
            >
              Send to agent
            </button>
            <button type="button" className="btn btn-xs" onClick={() => open(c.url)}>
              Reply
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

function CreatePr({
  folderId,
  base,
  onCreated,
}: {
  folderId: string;
  base: string | null;
  onCreated: () => void;
}) {
  const chatId = useCurrentChatId();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!base) return;
    api
      .gitCommitsSince(folderId, base)
      .then((subjects) => {
        if (subjects.length === 0) return;
        setTitle((t) => t || subjects[0]);
        setBody((b) => b || subjects.map((s) => `- ${s}`).join("\n"));
      })
      .catch(() => {});
  }, [folderId, base]);

  async function create(draft: boolean) {
    setBusy(true);
    try {
      const pr = await api.ghCreatePr(folderId, title, body, draft, base, chatId);
      useToastStore.getState().showToast(`Opened pull request #${pr?.number ?? ""}`, "info");
      const ws = useWorkspacesStore.getState();
      if (pr && chatId) {
        for (const [wid, chats] of Object.entries(ws.chatsByWorkspace)) {
          const c = chats.find((x) => x.id === chatId);
          if (c)
            ws.upsertChat({
              ...c,
              prNumber: pr.number,
              prUrl: pr.url,
              prState: pr.state,
              workspaceId: wid,
            });
        }
      }
      onCreated();
    } catch (e) {
      reportError("Couldn't create the pull request", e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-dashed border-base-300 p-3 text-[12px]">
      <p className="font-semibold">No pull request for this branch</p>
      <p className="text-muted">
        Write the title and description, or let the agent write them and open it.
      </p>
      <label className="flex flex-col gap-1">
        <span>Title</span>
        <input
          className="input input-sm w-full"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>Description</span>
        <textarea
          className="textarea textarea-sm w-full"
          rows={4}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-xs btn-primary"
          disabled={busy || !title.trim()}
          onClick={() => create(false)}
        >
          Create pull request
        </button>
        <button
          type="button"
          className="btn btn-xs"
          disabled={busy || !title.trim()}
          onClick={() => create(true)}
        >
          Create as draft
        </button>
        <button
          type="button"
          className="btn btn-xs btn-ghost"
          onClick={() =>
            sendToAgent(
              chatId,
              `Open a pull request for this branch${base ? ` into ${base}` : ""} with \`gh pr create\`. Write a clear title and a description of what changed and why, based on the commits and this chat.`,
            )
          }
        >
          Ask agent to write it
        </button>
      </div>
    </section>
  );
}

export function PrTab({ workspace }: { workspace: WorkspaceView }) {
  const [folderId, setFolderId] = useState(workspace.folders[0]?.id ?? "");
  const q = useScopedQuery(`pr:${folderId}`, workspace.id, () => loadFolder(folderId), {
    minRefreshMs: GITHUB_REFRESH_MS,
  });
  const d = q.data;
  const [signInSession, setSignInSession] = useState<string | null>(null);

  // When the sign-in terminal finishes, check again (here and in the pill).
  useEffect(
    () =>
      onTermExit((id) => {
        if (id !== signInSession) return;
        setSignInSession(null);
        q.reload();
        emitRefresh(workspace.id, { force: true });
      }),
    [signInSession, q.reload, workspace.id],
  );

  // Keep the linked chat's PR badge in step with the PR's real state.
  useEffect(() => {
    const pr = d?.pr;
    if (!pr) return;
    const ws = useWorkspacesStore.getState();
    const chat = (ws.chatsByWorkspace[workspace.id] ?? []).find((c) => c.prNumber === pr.number);
    if (!chat || chat.prState === pr.state) return;
    api
      .chatSetPr(chat.id, pr.number, pr.url, pr.state)
      .then(() => ws.upsertChat({ ...chat, prState: pr.state, prUrl: pr.url }))
      .catch(() => {});
  }, [d?.pr, workspace.id]);

  async function signIn(host: string) {
    try {
      const s = await api.ghSignIn(workspace.id, host);
      setSignInSession(s.id);
      openPanel("terminal");
      usePanelStore.getState().setTerminal(workspace.id, s.id);
    } catch (e) {
      reportError("Couldn't start sign-in", e);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      <div className="flex items-center gap-2">
        <div className="join">
          {workspace.folders.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={f.id === folderId}
              className={`btn join-item btn-xs ${f.id === folderId ? "btn-active" : ""}`}
              onClick={() => setFolderId(f.id)}
            >
              {basename(f.path)}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <button
          type="button"
          className="workspace-toolbar-button h-6 w-6"
          aria-label="Refresh"
          onClick={q.reload}
        >
          <Icon icon="uil:sync" className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {!d && q.error ? (
        <div role="alert" className="flex flex-col gap-2 text-[12px]">
          <p className="text-error">
            {q.error instanceof Error ? q.error.message : String(q.error)}
          </p>
          <button type="button" className="btn btn-xs self-start" onClick={q.reload}>
            Retry
          </button>
        </div>
      ) : !d ? (
        <p className="text-[12px] text-muted">Loading…</p>
      ) : !d.status.installed ? (
        <p className="text-[12px] text-muted">
          Install the GitHub CLI (<code>gh</code>) to see pull requests here.
        </p>
      ) : d.status.reason ? (
        <div className="flex flex-col gap-2 text-[12px]">
          <p className="text-muted">{d.status.reason}</p>
          {!d.status.knownHost && d.status.host && (
            <button
              type="button"
              className="btn btn-xs self-start"
              onClick={() => d.status.host && signIn(d.status.host)}
            >
              Sign in anyway
            </button>
          )}
        </div>
      ) : !d.status.loggedIn ? (
        <div className="flex flex-col gap-2 rounded-lg border border-subtle p-3 text-[12px]">
          <p className="font-semibold">Sign in to {d.status.host}</p>
          <p className="text-muted">
            Forge uses the GitHub CLI's login. Sign-in opens in the Terminal tab and your browser.
          </p>
          <button
            type="button"
            className="btn btn-xs btn-primary self-start"
            onClick={() => d.status.host && signIn(d.status.host)}
          >
            Sign in
          </button>
        </div>
      ) : (
        <>
          <div className="text-[12px] text-muted">
            {d.branch.branch ? (
              <span className="font-mono">{`${d.branch.branch} → ${d.branch.base ?? "?"}`}</span>
            ) : (
              <span>Detached HEAD</span>
            )}
            {d.branch.ahead > 0 && <span className="ml-2">{`${d.branch.ahead} not pushed`}</span>}
          </div>
          {d.prError ? (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-lg border border-error/40 p-3 text-[12px]"
            >
              <p className="text-error">{d.prError}</p>
              <button type="button" className="btn btn-xs self-start" onClick={q.reload}>
                Retry
              </button>
            </div>
          ) : d.pr ? (
            <>
              <PrCard
                pr={d.pr}
                folderId={folderId}
                ahead={d.branch.ahead}
                workspaceId={workspace.id}
                onChanged={q.reload}
              />
              <Comments comments={d.comments} />
            </>
          ) : d.branch.branch ? (
            <CreatePr
              key={folderId}
              folderId={folderId}
              base={d.branch.base}
              onCreated={q.reload}
            />
          ) : null}
          {d.recent.length > 0 && (
            <section className="text-[12px]">
              <h3 className="mb-1 font-semibold">Recent pull requests</h3>
              <ul className="flex flex-col gap-0.5">
                {d.recent.map((p) => (
                  <li key={p.number}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 text-left hover:underline"
                      onClick={() => open(p.url)}
                    >
                      <span className={`rounded px-1 text-[10px] ${PILL[p.state]}`}>{p.state}</span>
                      <span className="font-mono text-muted">#{p.number}</span>
                      <span className="truncate">{p.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
