// Changes (W9): uncommitted changes per workspace folder, a diff for the
// selected file, files this chat edited marked, and Commit & Push per folder.
import { useMemo, useRef, useState } from "react";
import type { ChangeStatus } from "../../bindings/ChangeStatus";
import type { FolderChangesView } from "../../bindings/FolderChangesView";
import { api } from "../../lib/api";
import { type ReviewRuntime, reviewLabel, startReview } from "../../lib/review";
import { emitRefresh } from "../../lib/scoped-query";
import { useChatStore } from "../../store/chat";
import { reportError, useToastStore } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { ContextMenu } from "../menu/ContextMenu";
import { DiffView } from "./DiffView";

const LETTER: Record<ChangeStatus, string> = {
  Added: "A",
  Untracked: "A",
  Modified: "M",
  Deleted: "D",
  Renamed: "R",
};

/** Absolute paths this chat created or edited (from its steps). */
export function useChatTouchedPaths(): Set<string> {
  const entry = useUIStore((s) => s.history[s.index]);
  const chatId = entry.view === "chat" ? entry.chatId : null;
  const turns = useChatStore((s) => (chatId ? s.chats[chatId]?.turns : undefined));
  return useMemo(() => {
    const paths = new Set<string>();
    for (const t of turns ?? []) {
      for (const s of t.steps) {
        if (s.kind === "Edited" || s.kind === "Created") paths.add(s.target);
      }
    }
    return paths;
  }, [turns]);
}

function signingLabel(s: FolderChangesView["signing"]): string {
  if (!s.enabled) return "Unsigned";
  if (s.onePassword) return "Signed · 1Password";
  return s.format === "Ssh"
    ? "Signed · SSH"
    : s.format === "X509"
      ? "Signed · X.509"
      : "Signed · GPG";
}

function FolderSection({
  folder,
  touched,
  chatOnly,
  selected,
  onSelect,
  requireSigned,
}: {
  requireSigned: boolean;
  folder: FolderChangesView;
  touched: Set<string>;
  chatOnly: boolean;
  selected: string | null;
  onSelect: (key: string | null) => void;
}) {
  const [message, setMessage] = useState("");
  const [pushError, setPushError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { changes } = folder;
  const blockedBySigning = requireSigned && !folder.signing.enabled;
  const byChat = (rel: string) => touched.has(`${folder.path}/${rel}`);
  const files = changes.files.filter((f) => !chatOnly || byChat(f.path));
  const added = changes.files.reduce((n, f) => n + f.added, 0);
  const removed = changes.files.reduce((n, f) => n + f.removed, 0);

  async function commit() {
    setBusy(true);
    setPushError(null);
    try {
      // Exactly the files the user can see (the filter may hide some).
      const r = await api.gitCommitPush(
        folder.folderId,
        files.map((f) => f.path),
        message,
      );
      if (r.pushError) {
        useToastStore
          .getState()
          .showToast(
            `Committed ${r.commit} (${r.signed ? "signed" : "unsigned"}). Push failed: ${r.pushError}`,
            "error",
          );
      } else {
        useToastStore
          .getState()
          .showToast(
            `Committed ${r.commit} (${r.signed ? "signed" : "unsigned"})${r.pushed ? " and pushed" : ""}`,
            "info",
          );
      }
      setPushError(r.pushError);
      setMessage("");
      const entry = useUIStore.getState().current();
      if (entry.view !== "home") emitRefresh(entry.workspaceId);
    } catch (e) {
      reportError("Couldn't commit", e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label={folder.name} className="border-b border-subtle">
      <div className="flex items-center gap-2 px-3 py-2 text-[12px]">
        <span className="font-semibold">{folder.name}</span>
        {changes.branch && (
          <span className="rounded bg-base-200 px-1.5 py-0.5 font-mono text-[11px] text-muted">
            {changes.branch}
          </span>
        )}
        {changes.isRepo && (
          <span
            className={`rounded px-1.5 py-0.5 text-[11px] ${folder.signing.enabled ? "bg-success/15 text-success" : "bg-base-200 text-muted"}`}
          >
            {signingLabel(folder.signing)}
          </span>
        )}
        <span className="flex-1" />
        {changes.isRepo && <ReviewMenu folderId={folder.folderId} />}
        {added > 0 && <span className="text-success">+{added}</span>}
        {removed > 0 && <span className="text-error">−{removed}</span>}
      </div>
      {!changes.isRepo ? (
        <p className="px-3 pb-3 text-[12px] text-muted">Not a git repository</p>
      ) : changes.files.length === 0 ? (
        <p className="px-3 pb-3 text-[12px] text-muted">No uncommitted changes</p>
      ) : (
        <>
          <ul className="flex flex-col">
            {files.map((f) => {
              const key = `${folder.folderId}:${f.path}`;
              return (
                <li key={f.path}>
                  <button
                    type="button"
                    aria-current={selected === key ? "true" : undefined}
                    onClick={() => onSelect(selected === key ? null : key)}
                    className={`flex w-full items-center gap-2 px-3 py-1 text-left text-[12px] hover:bg-base-200 ${selected === key ? "bg-primary/15" : ""}`}
                  >
                    <span className="w-3 font-mono font-semibold text-warning">
                      {LETTER[f.status]}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono" title={f.path}>
                      {f.path}
                    </span>
                    {byChat(f.path) && (
                      <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">
                        this chat
                      </span>
                    )}
                    {f.added > 0 && <span className="text-success">+{f.added}</span>}
                    {f.removed > 0 && <span className="text-error">−{f.removed}</span>}
                  </button>
                  {selected === key && <DiffView folderId={folder.folderId} path={f.path} />}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col gap-2 p-3">
            <textarea
              aria-label={`Commit message for ${folder.name}`}
              rows={2}
              value={message}
              placeholder="Commit message"
              className="textarea textarea-sm w-full"
              onChange={(e) => setMessage(e.target.value)}
            />
            {blockedBySigning && (
              <p className="text-[12px] text-warning">
                Signing isn't set up for this repo, and this workspace requires signed commits. See
                Settings › Git.
              </p>
            )}
            <button
              type="button"
              aria-label={`Commit & Push ${folder.name}`}
              className="btn btn-primary btn-sm self-end"
              disabled={busy || !message.trim() || files.length === 0 || blockedBySigning}
              onClick={commit}
            >
              Commit & Push
            </button>
          </div>
        </>
      )}
      {changes.ahead > 0 && (
        <p className="px-3 pb-2 text-[12px] text-muted">↑{changes.ahead} not pushed</p>
      )}
      {pushError && (
        <p role="alert" className="px-3 pb-3 text-[12px] text-error">
          Push failed: {pushError}
        </p>
      )}
    </section>
  );
}

/** Review this folder's branch with either model family. */
function ReviewMenu({ folderId }: { folderId: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const entry = useUIStore((s) => s.history[s.index]);
  if (entry.view === "home") return null;
  const review = (runtime: ReviewRuntime) =>
    startReview({
      workspaceId: entry.workspaceId,
      fromChatId: entry.view === "chat" ? entry.chatId : undefined,
      folderId,
      runtime,
    });
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label="Review changes"
        aria-haspopup="menu"
        className="rounded px-1.5 py-0.5 text-[11px] hover:bg-base-200"
        onClick={() => {
          const r = ref.current?.getBoundingClientRect();
          setAt({ x: r?.left ?? 0, y: (r?.bottom ?? 0) + 4 });
        }}
      >
        Review
      </button>
      {at && (
        <ContextMenu
          x={at.x}
          y={at.y}
          onClose={() => setAt(null)}
          items={(["claude-code", "codex"] as const).map((r) => ({
            kind: "action" as const,
            label: reviewLabel(r),
            onClick: () => review(r),
          }))}
        />
      )}
    </>
  );
}

export function ChangesTab({
  folders,
  requireSigned = false,
}: {
  folders: FolderChangesView[] | null;
  requireSigned?: boolean;
}) {
  const touched = useChatTouchedPaths();
  const [chatOnly, setChatOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  if (!folders) return <div className="p-4 text-[12px] text-muted">Loading changes…</div>;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <label className="flex items-center gap-2 border-b border-subtle px-3 py-2 text-[12px]">
        <input
          type="checkbox"
          className="checkbox checkbox-xs"
          checked={chatOnly}
          onChange={(e) => setChatOnly(e.target.checked)}
        />
        This chat only
      </label>
      {folders.map((f) => (
        <FolderSection
          key={f.folderId}
          folder={f}
          touched={touched}
          chatOnly={chatOnly}
          selected={selected}
          onSelect={setSelected}
          requireSigned={requireSigned}
        />
      ))}
    </div>
  );
}
