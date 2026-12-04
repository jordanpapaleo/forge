// Right side panel: a Voltron Dock of tools for the current workspace and chat
// (W6). Each workspace keeps its own dock (tabs, groups, splits), width and
// open state.
import { Dock, type DockTab, type ToolDefinition, toolsFor } from "@jordanpapaleo/voltron-ui";
import { chatTool, usageTool } from "@jordanpapaleo/voltron-ui/chat";
import { changesTool, filesTool, prTool } from "@jordanpapaleo/voltron-ui/code";
import { terminalTool } from "@jordanpapaleo/voltron-ui/terminal";
import { useEffect, useMemo, useState } from "react";
import { useChatTouchedPaths } from "../../hooks/useChatTouchedPaths";
import { api } from "../../lib/api";
import { sendOptionsFor } from "../../lib/choose";
import { codeScope, forgeCodeBackend } from "../../lib/code-backend";
import { startReview } from "../../lib/review";
import { emitRefresh, onRefresh, useScopedQuery } from "../../lib/scoped-query";
import { forgeTerminalBackend, openTerminalTab } from "../../lib/terminal";
import { chatBackend, chatStore, findChat, prOf, setChatPr } from "../../store/chats";
import { dockFor, FORGE_TOOL_CONFIG, FORGE_TOOLS } from "../../store/dock";
import { openPanel, useCurrentPanel } from "../../store/panel";
import { reportError, useToastStore } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { TodoTab } from "../panel/TodoTab";

const showInfo = (message: string) => useToastStore.getState().showToast(message, "info");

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
  const changedCount = (changes.data ?? []).reduce((n, f) => n + f.changes.files.length, 0);
  const { workspaceKey } = useCurrentPanel();
  const scopeLabel = useScopeLabel();
  const label = (id: string) => FORGE_TOOLS.find((t) => t.id === id)?.label ?? id;
  const cwd = workspace?.folders[0]?.path;
  const scope = useMemo(() => codeScope(workspace), [workspace]);
  const touchedPaths = useChatTouchedPaths(chatId);
  const chats = useWorkspacesStore((s) =>
    workspaceId ? s.chatsByWorkspace[workspaceId] : undefined,
  );
  // Bumped when this workspace is refreshed (files changed, a turn finished, a
  // commit): Files, Changes and PR reload.
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(
    () =>
      onRefresh((id) => {
        if (id === workspaceId) setRefreshKey((k) => k + 1);
      }),
    [workspaceId],
  );
  const changesBadge = changedCount > 0 ? `+${changedCount}` : undefined;

  // Voltron's shared Terminal (a shell per tab) and Chat.
  const sharedTools = useMemo<ToolDefinition[]>(() => {
    const options = { backend: forgeTerminalBackend, scope: workspaceKey, cwd };
    // Voltron's Chat tool: each tab is one chat in this workspace.
    // Offered once a workspace is open (its chats need a primary folder).
    const chat = workspaceId
      ? [
          chatTool({
            backend: chatBackend(),
            store: chatStore(),
            scope: workspaceId,
            defaultFolder: cwd,
            appName: "Forge",
            onError: reportError,
          }),
        ]
      : [];
    return [...chat, terminalTool(options)];
  }, [workspaceKey, workspaceId, cwd]);

  // Voltron's Files, Changes, PR and Usage, on Forge's git/gh/files commands.
  const codeTools = useMemo<ToolDefinition[]>(() => {
    const base = { backend: forgeCodeBackend, scope, onError: reportError, refreshKey };
    const refresh = (options?: { force?: boolean }) => {
      if (workspaceId) emitRefresh(workspaceId, options);
    };
    return [
      filesTool({ ...base, touchedPaths }),
      usageTool({
        backend: chatBackend(),
        store: chatStore(),
        chatId,
        onError: reportError,
        // Compact keeps the workspace's model override and the default model.
        sendOptions: (id) => sendOptionsFor(id, "agent"),
      }),
      changesTool({
        ...base,
        touchedPaths,
        requireSigned: workspace?.requireSigned ?? false,
        badge: changesBadge,
        onInfo: showInfo,
        onChanged: () => refresh(),
        onReview: (folderId, runtime) => {
          if (!workspaceId) return;
          startReview({ workspaceId, fromChatId: chatId ?? undefined, folderId, runtime });
        },
      }),
      prTool({
        ...base,
        chatId,
        appName: "Forge",
        onInfo: showInfo,
        sendToAgent: (id, text) => chatStore().send(id, text, [], sendOptionsFor(id, "agent")),
        openTerminal: (session) => {
          if (workspaceId)
            openTerminalTab(workspaceId, { sessionId: session.id, title: session.title });
        },
        // Rust linked the PR to the chat; show it here too.
        onPrLinked: (id, pr) => {
          const c = findChat(id);
          if (!c) return;
          chatStore().upsertChat({
            ...c,
            extra: { ...(c.extra ?? {}), prNumber: pr.number, prUrl: pr.url, prState: pr.state },
          });
        },
        // Keep the linked chat's PR badge in step with the PR's real state.
        onPrLoaded: (pr) => {
          const chat = chats?.find((c) => prOf(c)?.number === pr.number);
          if (!chat || prOf(chat)?.state === pr.state) return;
          setChatPr(chat, { number: pr.number, url: pr.url, state: pr.state }).catch(() => {});
        },
        chatForPr: (number) => {
          const c = chats?.find((chat) => prOf(chat)?.number === number);
          return c && { id: c.id, title: c.title };
        },
        onOpenChat: (id) => {
          if (workspaceId)
            useUIStore.getState().navigate({ view: "chat", workspaceId, chatId: id });
        },
        onOpenChanges: () => openPanel("changes"),
        onChanged: refresh,
      }),
    ];
  }, [scope, workspace, workspaceId, chatId, chats, touchedPaths, refreshKey, changesBadge]);

  const tools = toolsFor(
    "right",
    [...FORGE_TOOLS, ...sharedTools, ...codeTools],
    FORGE_TOOL_CONFIG,
  );

  const content = (tab: DockTab) =>
    tab.tool === "todo" && workspaceId ? (
      <TodoTab
        key={workspaceId}
        workspaceId={workspaceId}
        chatId={chatId}
        open={todos.data}
        reload={todos.reload}
      />
    ) : null;

  return (
    <aside aria-label="Side panel" title={scopeLabel} className="flex h-full min-w-0 flex-col p-1">
      <Dock key={workspaceKey} dock={dockFor(workspaceKey)} tools={tools}>
        {(tab) => (
          <Dock.Tab
            title={label(tab.tool)}
            label={tab.tool === "todo" && openTodos > 0 ? `To do, ${openTodos} open` : undefined}
            badge={tab.tool === "todo" && openTodos > 0 ? openTodos : undefined}
          >
            {content(tab) ?? (
              <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted">
                Pick a workspace to use {label(tab.tool)}.
              </div>
            )}
          </Dock.Tab>
        )}
      </Dock>
    </aside>
  );
}
