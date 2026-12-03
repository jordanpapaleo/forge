// Right side panel: tabs for the current workspace and chat (W6). Each
// workspace remembers its own tab, width and open state.
import { useRef } from "react";
import { api } from "../../lib/api";
import { useScopedQuery } from "../../lib/scoped-query";
import type { RightTab } from "../../store/layout";
import { useCurrentPanel, usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { ChangesTab } from "../panel/ChangesTab";
import { FilesTab } from "../panel/FilesTab";
import { PrTab } from "../panel/PrTab";
import { TerminalTab } from "../panel/TerminalTab";
import { TodoTab } from "../panel/TodoTab";
import { UsageTab } from "../panel/UsageTab";

const TABS: { id: RightTab; label: string }[] = [
  { id: "todo", label: "To do" },
  { id: "terminal", label: "Terminal" },
  { id: "files", label: "Files" },
  { id: "browser", label: "Browser" },
  { id: "usage", label: "Usage" },
  { id: "changes", label: "Changes" },
  { id: "pr", label: "PR" },
];

/** "workspace · chat title" for the tab bar tooltip (W6.8). */
function useScopeLabel(): string {
  const entry = useUIStore((s) => s.history[s.index]);
  const workspaces = useWorkspacesStore((s) => s.workspaces);
  const chats = useWorkspacesStore((s) => s.chatsByWorkspace);
  if (entry.view === "home") return "";
  const ws = workspaces.find((w) => w.id === entry.workspaceId)?.name ?? "";
  const chat =
    entry.view === "chat"
      ? chats[entry.workspaceId]?.find((c) => c.id === entry.chatId)?.title
      : undefined;
  return chat ? `${ws} · ${chat}` : ws;
}

export function RightPanel() {
  const workspaceId = useUIStore((s) => {
    const e = s.history[s.index];
    return e.view === "home" ? null : e.workspaceId;
  });
  const chatId = useUIStore((s) => {
    const e = s.history[s.index];
    return e.view === "chat" ? e.chatId : null;
  });
  const changes = useScopedQuery("changes", workspaceId, api.gitChanges);
  const todos = useScopedQuery("todos", workspaceId, (id) => api.todosList(id, false));
  const openTodos = todos.data?.length ?? 0;
  const workspace = useWorkspacesStore((s) => s.workspaces.find((w) => w.id === workspaceId));
  const devCommand = workspace?.devCommand ?? null;
  const changedCount = (changes.data ?? []).reduce((n, f) => n + f.changes.files.length, 0);
  const { tab, workspaceKey } = useCurrentPanel();
  const setTab = (t: RightTab) => usePanelStore.getState().setTab(workspaceKey, t);
  const scope = useScopeLabel();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (delta: number) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(i + delta + TABS.length) % TABS.length];
    setTab(next.id);
    refs.current[next.id]?.focus();
  };
  return (
    <aside aria-label="Side panel" className="flex h-full min-w-0 flex-col">
      <div
        role="tablist"
        aria-label="Side panel tabs"
        title={scope}
        className="flex h-10 shrink-0 items-end gap-4 border-b border-subtle px-3"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            aria-label={t.id === "todo" && openTodos > 0 ? `To do, ${openTodos} open` : undefined}
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") move(1);
              if (e.key === "ArrowLeft") move(-1);
            }}
            className={`-mb-px border-b-2 pb-2 text-[13px] ${tab === t.id ? "border-primary font-semibold" : "border-transparent text-muted"}`}
          >
            {t.label}
            {t.id === "todo" && openTodos > 0 && (
              <span className="ml-1 rounded bg-primary/20 px-1 text-[10px] text-primary">
                {openTodos}
              </span>
            )}
            {t.id === "changes" && changedCount > 0 && (
              <span className="ml-1 rounded bg-base-200 px-1 text-[10px]">+{changedCount}</span>
            )}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="flex min-h-0 flex-1 flex-col">
        {tab === "todo" && workspaceId ? (
          <TodoTab
            key={workspaceId}
            workspaceId={workspaceId}
            chatId={chatId}
            open={todos.data}
            reload={todos.reload}
          />
        ) : tab === "changes" ? (
          <ChangesTab
            key={workspaceId ?? "none"}
            folders={changes.data}
            requireSigned={workspace?.requireSigned ?? false}
          />
        ) : tab === "pr" && workspace ? (
          <PrTab key={workspace.id} workspace={workspace} />
        ) : tab === "usage" ? (
          chatId ? (
            <UsageTab chatId={chatId} />
          ) : (
            <p className="p-4 text-[12px] text-muted">Open a chat to see its usage.</p>
          )
        ) : tab === "files" && workspace ? (
          <FilesTab key={workspace.id} workspace={workspace} changes={changes.data} />
        ) : tab === "terminal" && workspaceId ? (
          <TerminalTab workspaceId={workspaceId} devCommand={devCommand} />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted">
            {TABS.find((t) => t.id === tab)?.label} arrives with the side-panel plan.
          </div>
        )}
      </div>
    </aside>
  );
}
