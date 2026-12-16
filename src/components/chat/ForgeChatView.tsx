// The open chat in the main area: Voltron's shared ChatView, with Forge's
// pieces given through its slots — the PR pill and bar, the Usage / VS Code /
// Review / PR menu items, "Open" on a command (its recorded output, read-only),
// the branch, the model defaults and Forge's composer hint.

import type { ContextMenuItem } from "@jordanpapaleo/voltron-ui";
import { type Chat, ChatView, type Step, useModelOptions } from "@jordanpapaleo/voltron-ui/chat";
import { type PrState, reviewLabel } from "@jordanpapaleo/voltron-ui/code";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../../lib/api";
import { otherRuntime, startReview } from "../../lib/review";
import { useScopedQuery } from "../../lib/scoped-query";
import { chatBackend, chatStore, prOf, useChatRecord } from "../../store/chats";
import { openPanel } from "../../store/panel";
import { useSettingsStore } from "../../store/settings";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { leaveDeletedChat, useWorkspacesStore } from "../../store/workspaces";

export const FORGE_PLACEHOLDER = "Send a follow-up — @ to add files, folders or Helm notes";

const PR_TONE: Partial<Record<PrState, string>> = {
  Merged: "text-primary",
  Draft: "text-muted",
  Closed: "text-muted",
};

/** The chat's pull request, beside the chat menu. */
function PrPill({ chat }: { chat: Chat | undefined }) {
  const pr = prOf(chat);
  if (!pr) return null;
  const state = pr.state ?? "Open";
  return (
    <button
      type="button"
      aria-label={`Pull request #${pr.number}, ${state}`}
      title={`Pull request #${pr.number} (${state}) — show the PR tool`}
      className={`shrink-0 rounded-full bg-base-200 px-2 py-0.5 font-mono text-[11px] hover:bg-base-300 ${PR_TONE[state] ?? "text-success"}`}
      onClick={() => openPanel("pr")}
    >
      #{pr.number}
    </button>
  );
}

/** Above the chat box: the pull request opened from this chat. */
function PrBar({ chat }: { chat: Chat | undefined }) {
  const pr = prOf(chat);
  if (!pr) return null;
  const state = pr.state ?? "Open";
  return (
    <section
      aria-label="Pull request"
      className="mb-2 flex items-center gap-2 rounded-lg border border-subtle px-3 py-1.5 text-[12px]"
    >
      <span className="font-mono font-medium">#{pr.number}</span>
      <span className={PR_TONE[state] ?? "text-success"}>{state}</span>
      <span className="flex-1" />
      {pr.url && (
        <button
          type="button"
          className="btn btn-ghost btn-xs"
          onClick={() =>
            chatBackend()
              .openUrl(pr.url ?? "")
              .catch((e) => reportError("Couldn't open the link", e))
          }
        >
          Open on GitHub
        </button>
      )}
      <button type="button" className="btn btn-ghost btn-xs" onClick={() => openPanel("pr")}>
        Checks & reviews
      </button>
    </section>
  );
}

/** The chat plugin cuts a step's summary at 120 characters, ending it with "…". */
const TARGET_MAX = 120;
const targetShortened = (target: string) => target.endsWith("…") && [...target].length > TARGET_MAX;
/** An output excerpt keeps the head and tail around a "\n…\n" cut. */
const outputShortened = (output: string) => output.includes("\n…\n");

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * A command the agent ran, with its recorded output. Read-only: nothing here
 * runs it again (D7). The command is the step's recorded summary. Modal: focus
 * starts on Close and stays inside; Escape or a backdrop click closes it.
 */
function RecordedCommandDialog({ step, onClose }: { step: Step; onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => closeButton.current?.focus(), []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab" || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  const shortened = <span className="ml-1 font-normal text-muted">(shortened)</span>;
  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: the backdrop; Escape and Close are the keyboard paths.
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above.
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        // Focusable, so a click on its text keeps focus inside (the trap's start).
        tabIndex={-1}
        aria-labelledby="recorded-command-title"
        className="flex max-h-full w-full flex-col gap-3 rounded-xl border border-subtle bg-base-100 p-6 shadow-2xl"
        onKeyDown={onKeyDown}
      >
        <h2 id="recorded-command-title" className="text-base font-semibold">
          Command the agent ran
        </h2>
        <section aria-label="Command" className="flex flex-col gap-1">
          {targetShortened(step.target) && <p className="text-[12px]">Command{shortened}</p>}
          <pre className="whitespace-pre-wrap break-all rounded bg-base-200 p-2 font-mono text-[12px]">
            {step.target}
          </pre>
        </section>
        {step.output ? (
          <section aria-label="Output" className="flex min-h-0 flex-1 flex-col gap-1">
            {outputShortened(step.output) && <p className="text-[12px]">Output{shortened}</p>}
            <pre
              // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard.
              tabIndex={0}
              className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap rounded bg-base-200 p-2 font-mono text-[12px]"
            >
              {step.output}
            </pre>
          </section>
        ) : (
          <p className="text-sm text-muted">No output was recorded.</p>
        )}
        <div className="flex justify-end">
          <button ref={closeButton} type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** "Open" on a command the agent ran: shows what it ran and printed. */
function OpenRecordedCommand({ step }: { step: Step }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    opener.current?.focus();
  }, []);
  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-label={`Open output of ${step.target}`}
        title="Show the command and its recorded output"
        className="text-[11px] text-primary hover:underline"
        onClick={() => setOpen(true)}
      >
        Open
      </button>
      {open && <RecordedCommandDialog step={step} onClose={close} />}
    </>
  );
}

function turnActions(step: Step) {
  // A running command has nothing recorded yet.
  if (step.kind !== "Terminal" || step.status === "running") return null;
  return <OpenRecordedCommand step={step} />;
}

function menuItems(chat: Chat): ContextMenuItem[] {
  const fail = (what: string) => (e: unknown) => reportError(what, e);
  const reviewer = otherRuntime(chat.runtime);
  const pr = prOf(chat);
  return [
    { kind: "action", label: "Usage & cost", onClick: () => openPanel("usage") },
    {
      kind: "action",
      label: "Open in VS Code",
      onClick: () => {
        api.workspaceOpenInVscode(chat.scope).catch(fail("Couldn't open VS Code"));
      },
    },
    {
      kind: "action",
      label: reviewLabel(reviewer),
      onClick: () => {
        const folderId = useWorkspacesStore.getState().workspaces.find((w) => w.id === chat.scope)
          ?.folders[0]?.id;
        if (folderId) {
          void startReview({
            workspaceId: chat.scope,
            fromChatId: chat.id,
            folderId,
            runtime: reviewer,
          });
        }
      },
    },
    {
      kind: "action",
      label: pr ? `Pull request #${pr.number}` : "Create pull request…",
      onClick: () => openPanel("pr"),
    },
  ];
}

export function ForgeChatView({ chatId }: { chatId: string }) {
  const backend = chatBackend();
  const chat = useChatRecord(chatId);
  const workspaceId = chat?.scope ?? null;
  const override = useWorkspacesStore(
    (s) => s.workspaces.find((w) => w.id === workspaceId)?.modelOverride ?? null,
  );
  const appDefault = useSettingsStore((s) => s.defaultModel);
  const modelOptions = useModelOptions(backend, {
    onSignIn: () => useUIStore.getState().openSettings("models"),
    onError: reportError,
  });
  // The primary folder's branch, kept fresh with the workspace.
  const primaryFolderId = useWorkspacesStore(
    (s) => s.workspaces.find((w) => w.id === workspaceId)?.folders[0]?.id ?? null,
  );
  const branchInfo = useScopedQuery(
    `branch:${primaryFolderId}`,
    primaryFolderId ? workspaceId : null,
    () => api.gitBranchInfo(primaryFolderId ?? ""),
  );

  return (
    <ChatView
      chatId={chatId}
      backend={backend}
      store={chatStore()}
      modelOptions={modelOptions}
      modelDefaults={[override, appDefault]}
      branch={branchInfo.data?.branch ?? null}
      placeholder={FORGE_PLACEHOLDER}
      headerActions={<PrPill chat={chat} />}
      menuItems={menuItems}
      turnActions={turnActions}
      beforeComposer={<PrBar chat={chat} />}
      onContextClick={() => openPanel("usage")}
      onDeleted={(id) => {
        if (workspaceId) leaveDeletedChat(workspaceId, id);
      }}
      onError={reportError}
    />
  );
}
