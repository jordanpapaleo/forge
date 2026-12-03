// Title-bar strip: panel toggles, Back/Forward, and the workspace / chat breadcrumb.
// Layout and controls match Helm's and Judgement's AppToolbar.
import { Icon } from "@iconify/react";
import { IconButton, PanelToggle, Toolbar, usePanelLayout } from "@jordanpapaleo/voltron-ui";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { api } from "../../lib/api";
import { useScopedQuery } from "../../lib/scoped-query";
import { forgeLayout } from "../../store/layout";
import { useCurrentPanel, usePanelStore } from "../../store/panel";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";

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
    <IconButton
      label="Open in VS Code"
      onClick={() =>
        api.workspaceOpenInVscode(workspaceId).catch((e) => reportError("Couldn't open VS Code", e))
      }
    >
      <Icon icon="uil:external-link-alt" width={18} height={18} aria-hidden="true" />
    </IconButton>
  );
}

export function AppToolbar({ trailing }: { trailing?: React.ReactNode }) {
  const canGoBack = useUIStore((s) => s.index > 0);
  const canGoForward = useUIStore((s) => s.index < s.history.length - 1);
  const goBack = useUIStore((s) => s.goBack);
  const goForward = useUIStore((s) => s.goForward);
  const closeFlyout = useUIStore((s) => s.closeFlyout);
  const layout = usePanelLayout(forgeLayout);
  const { open: rightOpen, workspaceKey } = useCurrentPanel();
  const toggleRight = () => usePanelStore.getState().setOpen(workspaceKey, !rightOpen);
  return (
    <Toolbar>
      <PanelToggle
        {...layout.toggle("left")}
        onToggle={() => {
          closeFlyout();
          forgeLayout.toggle("left");
        }}
        className="mr-1"
      />
      <IconButton label="Back" title="Back (⌘←)" disabled={!canGoBack} onClick={goBack}>
        <Icon icon="uil:arrow-left" width={22} height={22} aria-hidden="true" />
      </IconButton>
      <IconButton label="Forward" title="Forward (⌘→)" disabled={!canGoForward} onClick={goForward}>
        <Icon icon="uil:arrow-right" width={22} height={22} aria-hidden="true" />
      </IconButton>
      <Toolbar.DragRegion>
        <Breadcrumb />
      </Toolbar.DragRegion>
      <NotesPill />
      <GitHubPill />
      <OpenInVsCode />
      {trailing}
      <PanelToggle side="right" open={rightOpen} onToggle={toggleRight} controls="vt-panel-right" />
    </Toolbar>
  );
}
