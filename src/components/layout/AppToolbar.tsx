// Title-bar strip: panel toggles, Back/Forward, and the workspace / chat breadcrumb.
// Layout and controls match Helm's and Judgement's AppToolbar.
import { Icon } from "@iconify/react";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { api } from "../../lib/api";
import { useScopedQuery } from "../../lib/scoped-query";
import { useLayoutStore } from "../../store/layout";
import { useCurrentPanel, usePanelStore } from "../../store/panel";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { PanelIcon } from "./PanelIcons";

function Breadcrumb() {
  const entry = useUIStore((s) => s.history[s.index]);
  const workspaces = useWorkspacesStore((s) => s.workspaces);
  const chats = useWorkspacesStore((s) => s.chatsByWorkspace);
  if (entry.view === "home") return null;
  const workspace = workspaces.find((w) => w.id === entry.workspaceId);
  const chat =
    entry.view === "chat"
      ? chats[entry.workspaceId]?.find((c) => c.id === entry.chatId)
      : undefined;
  return (
    <div data-tauri-drag-region className="flex min-w-0 items-center gap-1.5 text-[13px]">
      <span className="truncate text-muted">{workspace?.name}</span>
      {chat && (
        <>
          <span aria-hidden="true" className="text-muted">
            /
          </span>
          <span className="truncate font-semibold">{chat.title}</span>
        </>
      )}
    </div>
  );
}

/**
 * GitHub for the current workspace's primary folder (W1.1): the dot is the
 * GitHub CLI's sign-in state; clicking opens the repository on GitHub (or
 * Settings › Git to sign in).
 */
function GitHubPill() {
  const entry = useUIStore((s) => s.history[s.index]);
  const workspaceId = entry.view === "home" ? null : entry.workspaceId;
  const folderId = useWorkspacesStore(
    (s) => s.workspaces.find((w) => w.id === workspaceId)?.folders[0]?.id ?? null,
  );
  const status = useScopedQuery(
    `gh:${folderId}`,
    workspaceId,
    () => (folderId ? api.ghStatus(folderId) : Promise.resolve(null)),
    { minRefreshMs: 60_000 },
  ).data;
  if (!status?.installed || !status.host) return null;
  const { host, repo, loggedIn } = status;
  const label = loggedIn
    ? repo
      ? `Open ${repo} on GitHub`
      : `Open ${host}`
    : "GitHub: not signed in";
  const title = loggedIn
    ? `Open ${repo ?? "GitHub"} on ${host}. Green dot: the GitHub CLI is signed in, so pull requests and checks work.`
    : `Grey dot: the GitHub CLI isn't signed in to ${host}. Click to sign in (Settings › Git).`;
  function click() {
    if (!loggedIn) {
      useUIStore.getState().openSettings("git");
      return;
    }
    openUrl(repo ? `https://${host}/${repo}` : `https://${host}`).catch((e) =>
      reportError("Couldn't open GitHub", e),
    );
  }
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      onClick={click}
      className="flex h-6 items-center gap-1.5 rounded-full px-2 text-[12px] hover:bg-base-200"
    >
      <span
        aria-hidden="true"
        className={`h-2 w-2 rounded-full ${loggedIn ? "bg-success" : "bg-base-300"}`}
      />
      GitHub
    </button>
  );
}

/** The workspace's project notes (a Helm project or any folder): reveals it. */
function NotesPill() {
  const entry = useUIStore((s) => s.history[s.index]);
  const workspaceId = entry.view === "home" ? null : entry.workspaceId;
  const notes = useWorkspacesStore(
    (s) => s.workspaces.find((w) => w.id === workspaceId)?.notes ?? null,
  );
  if (!notes) return null;
  const label = `${notes.helm ? "Helm" : "Notes"} · ${notes.name}`;
  return (
    <button
      type="button"
      aria-label={label}
      title={
        notes.exists
          ? `Project notes: ${notes.path} — show in Finder`
          : `Project notes folder missing: ${notes.path}`
      }
      onClick={() =>
        revealItemInDir(notes.path).catch((e) => reportError("Couldn't show the notes folder", e))
      }
      className="flex h-6 items-center gap-1.5 rounded-full px-2 text-[12px] hover:bg-base-200"
    >
      <span
        aria-hidden="true"
        className={`h-2 w-2 rounded-full ${notes.exists ? "bg-success" : "bg-warning"}`}
      />
      {label}
    </button>
  );
}

function OpenInVsCode() {
  const entry = useUIStore((s) => s.history[s.index]);
  if (entry.view === "home") return null;
  const workspaceId = entry.workspaceId;
  return (
    <button
      type="button"
      title="Open in VS Code"
      aria-label="Open in VS Code"
      className="workspace-toolbar-button"
      onClick={() =>
        api.workspaceOpenInVscode(workspaceId).catch((e) => reportError("Couldn't open VS Code", e))
      }
    >
      <Icon icon="uil:external-link-alt" width={18} height={18} aria-hidden="true" />
    </button>
  );
}

export function AppToolbar({ trailing }: { trailing?: React.ReactNode }) {
  const canGoBack = useUIStore((s) => s.index > 0);
  const canGoForward = useUIStore((s) => s.index < s.history.length - 1);
  const goBack = useUIStore((s) => s.goBack);
  const goForward = useUIStore((s) => s.goForward);
  const closeFlyout = useUIStore((s) => s.closeFlyout);
  const { leftOpen, toggleLeft } = useLayoutStore();
  const { open: rightOpen, workspaceKey } = useCurrentPanel();
  const toggleRight = () => usePanelStore.getState().setOpen(workspaceKey, !rightOpen);
  const macOS = /Mac/.test(navigator.platform);
  return (
    <div
      role="toolbar"
      aria-label="Workspace"
      data-tauri-drag-region
      className={`flex h-10 shrink-0 select-none items-center gap-1 border-b border-subtle pr-2 ${macOS ? "pl-[84px]" : "pl-2"}`}
    >
      <button
        type="button"
        title="Toggle left panel"
        aria-label="Toggle left panel"
        aria-pressed={leftOpen}
        onClick={() => {
          closeFlyout();
          toggleLeft();
        }}
        className="workspace-toolbar-button mr-1"
      >
        <PanelIcon side="left" />
      </button>
      <button
        type="button"
        title="Back (⌘←)"
        aria-label="Back"
        disabled={!canGoBack}
        onClick={goBack}
        className="workspace-toolbar-button"
      >
        <Icon icon="uil:arrow-left" width={22} height={22} aria-hidden="true" />
      </button>
      <button
        type="button"
        title="Forward (⌘→)"
        aria-label="Forward"
        disabled={!canGoForward}
        onClick={goForward}
        className="workspace-toolbar-button"
      >
        <Icon icon="uil:arrow-right" width={22} height={22} aria-hidden="true" />
      </button>
      <div
        data-tauri-drag-region
        className="flex h-full min-w-0 flex-1 items-center justify-center"
      >
        <Breadcrumb />
      </div>
      <NotesPill />
      <GitHubPill />
      <OpenInVsCode />
      {trailing}
      <button
        type="button"
        title="Toggle right panel"
        aria-label="Toggle right panel"
        aria-pressed={rightOpen}
        onClick={toggleRight}
        className="workspace-toolbar-button"
      >
        <PanelIcon side="right" />
      </button>
    </div>
  );
}
