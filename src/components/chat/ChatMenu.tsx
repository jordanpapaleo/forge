// The chat's ⋮ menu: Rename, Skills & MCP servers, Usage & cost, Open in VS
// Code, Review with the other model family, Stop (while running), Delete chat….
import { Icon } from "@iconify/react";
import { ask } from "@tauri-apps/plugin-dialog";
import { useRef, useState } from "react";
import { api } from "../../lib/api";
import { otherRuntime, reviewLabel, startReview } from "../../lib/review";
import { useChatStore } from "../../store/chat";
import { openPanel } from "../../store/panel";
import { reportError } from "../../store/toast";
import { useWorkspacesStore } from "../../store/workspaces";
import { ContextMenu, type ContextMenuItem } from "../menu/ContextMenu";
import { InlineRename } from "../menu/InlineRename";

export function ChatMenu({ chatId }: { chatId: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [showSkills, setShowSkills] = useState(false);
  const chat = useWorkspacesStore((s) =>
    Object.values(s.chatsByWorkspace)
      .flat()
      .find((c) => c.id === chatId),
  );
  const session = useChatStore((s) => s.chats[chatId]?.session);
  const running = useChatStore(
    (s) => s.chats[chatId]?.turns.some((t) => t.status === "running") ?? false,
  );
  if (!chat) return null;
  const onError = (what: string) => (e: unknown) => reportError(what, e);

  const items: ContextMenuItem[] = [
    { kind: "action", label: "Rename", onClick: () => setRenaming(true) },
    { kind: "action", label: "Skills & MCP servers", onClick: () => setShowSkills(true) },
    { kind: "action", label: "Usage & cost", onClick: () => openPanel("usage") },
    {
      kind: "action",
      label: "Open in VS Code",
      onClick: () =>
        api.workspaceOpenInVscode(chat.workspaceId).catch(onError("Couldn't open VS Code")),
    },
    {
      kind: "action",
      label: reviewLabel(otherRuntime(chat.runtime)),
      onClick: () => {
        const folderId = useWorkspacesStore
          .getState()
          .workspaces.find((w) => w.id === chat.workspaceId)?.folders[0]?.id;
        if (folderId) {
          startReview({
            workspaceId: chat.workspaceId,
            fromChatId: chatId,
            folderId,
            runtime: otherRuntime(chat.runtime),
          });
        }
      },
    },
    ...(running
      ? [
          {
            kind: "action" as const,
            label: "Stop",
            onClick: () =>
              useChatStore.getState().stop(chatId).catch(onError("Couldn't stop the agent")),
          },
        ]
      : []),
    { kind: "separator" },
    {
      kind: "action",
      label: "Delete chat…",
      danger: true,
      onClick: async () => {
        const ok = await ask(`Delete “${chat.title}”? Its conversation is removed from Forge.`, {
          title: "Delete chat",
          kind: "warning",
        });
        if (ok) {
          useWorkspacesStore
            .getState()
            .deleteChat(chat.workspaceId, chatId)
            .catch(onError("Couldn't delete the chat"));
        }
      },
    },
  ];

  return (
    <div className="relative flex items-center gap-2">
      {renaming ? (
        <div className="w-64">
          <InlineRename
            label="Chat title"
            value={chat.title}
            onSave={(t) =>
              useWorkspacesStore
                .getState()
                .renameChat(chatId, t)
                .catch(onError("Couldn't rename the chat"))
            }
            onDone={() => setRenaming(false)}
          />
        </div>
      ) : null}
      <button
        ref={ref}
        type="button"
        aria-label="Chat menu"
        aria-haspopup="menu"
        className="workspace-toolbar-button h-7 w-7"
        onClick={() => {
          const r = ref.current?.getBoundingClientRect();
          setAt({ x: (r?.right ?? 0) - 200, y: (r?.bottom ?? 0) + 4 });
        }}
      >
        <Icon icon="uil:ellipsis-v" className="h-4 w-4" aria-hidden="true" />
      </button>
      {at && <ContextMenu x={at.x} y={at.y} onClose={() => setAt(null)} items={items} />}
      {showSkills && (
        <div
          role="dialog"
          aria-label="Skills & MCP servers"
          className="absolute right-0 top-9 z-40 max-h-96 w-72 overflow-y-auto rounded-lg border border-subtle bg-base-200 p-3 text-[12px] shadow-xl"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold">Skills & MCP servers</span>
            <button
              type="button"
              aria-label="Close"
              className="workspace-toolbar-button h-6 w-6"
              onClick={() => setShowSkills(false)}
            >
              <Icon icon="uil:times" className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {!session ? (
            <p className="text-muted">Send a message to start the session.</p>
          ) : (
            <>
              <p className="mb-1 font-medium">Skills ({session.skills.length})</p>
              <ul className="mb-3 list-disc pl-4">
                {session.skills.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <p className="mb-1 font-medium">MCP servers ({session.mcpServers.length})</p>
              <ul className="list-disc pl-4">
                {session.mcpServers.map((m) => (
                  <li key={m.name}>
                    {m.name} · {m.status}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
