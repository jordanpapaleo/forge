// Right side panel: a Voltron Dock of tools for the current workspace and chat
// (W6). Each workspace keeps its own dock (tabs, groups, splits), width and
// open state.
import { Dock, type DockTab } from "@jordanpapaleo/voltron-ui";
import { api } from "../../lib/api";
import { useScopedQuery } from "../../lib/scoped-query";
import { dockFor, FORGE_TOOLS } from "../../store/dock";
import { useCurrentPanel } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { ChangesTab } from "../panel/ChangesTab";
import { FilesTab } from "../panel/FilesTab";
import { PrTab } from "../panel/PrTab";
import { TerminalTab } from "../panel/TerminalTab";
import { TodoTab } from "../panel/TodoTab";
import { UsageTab } from "../panel/UsageTab";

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
  const { workspaceKey } = useCurrentPanel();
  const scope = useScopeLabel();
  const label = (id: string) => FORGE_TOOLS.find((t) => t.id === id)?.label ?? id;

  const content = (tab: DockTab) => {
    switch (tab.tool) {
      case "todo":
        return workspaceId ? (
          <TodoTab
            key={workspaceId}
            workspaceId={workspaceId}
            chatId={chatId}
            open={todos.data}
            reload={todos.reload}
          />
        ) : null;
      case "changes":
        return (
          <ChangesTab
            key={workspaceId ?? "none"}
            folders={changes.data}
            requireSigned={workspace?.requireSigned ?? false}
          />
        );
      case "pr":
        return workspace ? <PrTab key={workspace.id} workspace={workspace} /> : null;
      case "usage":
        return chatId ? (
          <UsageTab chatId={chatId} />
        ) : (
          <p className="p-4 text-[12px] text-muted">Open a chat to see its usage.</p>
        );
      case "files":
        return workspace ? (
          <FilesTab key={workspace.id} workspace={workspace} changes={changes.data} />
        ) : null;
      case "terminal":
        return workspaceId ? (
          <TerminalTab workspaceId={workspaceId} devCommand={devCommand} />
        ) : null;
      default:
        return null;
    }
  };

  return (
    <aside aria-label="Side panel" title={scope} className="flex h-full min-w-0 flex-col p-1">
      <Dock key={workspaceKey} dock={dockFor(workspaceKey)} tools={FORGE_TOOLS}>
        {(tab) => (
          <Dock.Tab
            title={label(tab.tool)}
            label={tab.tool === "todo" && openTodos > 0 ? `To do, ${openTodos} open` : undefined}
            badge={
              tab.tool === "todo" && openTodos > 0
                ? openTodos
                : tab.tool === "changes" && changedCount > 0
                  ? `+${changedCount}`
                  : undefined
            }
          >
            {content(tab) ?? (
              <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted">
                {tab.tool === "browser"
                  ? "Browser arrives with the side-panel plan."
                  : `Pick a workspace to use ${label(tab.tool)}.`}
              </div>
            )}
          </Dock.Tab>
        )}
      </Dock>
    </aside>
  );
}
