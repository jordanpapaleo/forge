// One chat in the left panel or the rail flyout: title, age, and its status
// (Idle / Working / Needs attention) at the far right.
// Right-click: Rename, Delete chat….
import { ask } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import type { Chat } from "../../bindings/Chat";
import { relativeTime } from "../../lib/relative-time";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { ContextMenu } from "../menu/ContextMenu";
import { InlineRename } from "../menu/InlineRename";

/** Idle, Working, or Needs attention — shown at the far right of the row. */
export function ChatStatusBadge({ chat }: { chat: Chat }) {
  if (chat.status === "running")
    return (
      <span
        role="img"
        aria-label="Working"
        title="Working"
        className="loading loading-spinner h-3 w-3 shrink-0 text-primary"
      />
    );
  if (chat.status === "needsInput" || chat.status === "error") {
    const label =
      chat.status === "error"
        ? "Needs attention: the agent hit an error"
        : "Needs attention: waiting for you";
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className={`h-2.5 w-2.5 shrink-0 rounded-full ${chat.status === "error" ? "bg-error" : "bg-warning"}`}
      />
    );
  }
  return (
    <span
      role="img"
      aria-label="Idle"
      title="Idle"
      className="h-2.5 w-2.5 shrink-0 rounded-full border border-base-content/30"
    />
  );
}

export function ChatRow({ chat, onOpen }: { chat: Chat; onOpen?: () => void }) {
  const active = useUIStore((s) => {
    const e = s.history[s.index];
    return e.view === "chat" && e.chatId === chat.id;
  });
  const navigate = useUIStore((s) => s.navigate);
  const renameChat = useWorkspacesStore((s) => s.renameChat);
  const deleteChat = useWorkspacesStore((s) => s.deleteChat);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);

  if (renaming) {
    return (
      <div className="px-2 py-0.5">
        <InlineRename
          label="Chat title"
          value={chat.title}
          onSave={(t) =>
            renameChat(chat.id, t).catch((e) => reportError("Couldn't rename the chat", e))
          }
          onDone={() => setRenaming(false)}
        />
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        className="vt-nav-row"
        aria-current={active ? "page" : undefined}
        onClick={() => {
          navigate({ view: "chat", workspaceId: chat.workspaceId, chatId: chat.id });
          onOpen?.();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        {chat.runtime === "codex" && (
          <span
            role="img"
            aria-label="Runtime: OpenAI"
            title="OpenAI model (Codex)"
            className="shrink-0 rounded bg-base-300 px-1 text-[10px] text-muted"
          >
            OpenAI
          </span>
        )}
        {chat.prNumber !== null && (
          <span
            title={`Pull request #${chat.prNumber} (${chat.prState ?? "open"})`}
            className={`shrink-0 font-mono text-[11px] ${
              chat.prState === "Merged"
                ? "text-primary"
                : chat.prState === "Draft" || chat.prState === "Closed"
                  ? "text-muted"
                  : "text-success"
            }`}
          >
            #{chat.prNumber}
          </span>
        )}
        <span className="shrink-0 text-[11px] text-muted">{relativeTime(chat.updatedAt)}</span>
        <ChatStatusBadge chat={chat} />
      </button>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { kind: "action", label: "Rename", onClick: () => setRenaming(true) },
            { kind: "separator" },
            {
              kind: "action",
              label: "Delete chat…",
              danger: true,
              onClick: async () => {
                const ok = await ask(
                  `Delete “${chat.title}”? Its conversation is removed from Forge.`,
                  {
                    title: "Delete chat",
                    kind: "warning",
                  },
                );
                if (ok) {
                  deleteChat(chat.workspaceId, chat.id).catch((e) =>
                    reportError("Couldn't delete the chat", e),
                  );
                }
              },
            },
          ]}
        />
      )}
    </>
  );
}
