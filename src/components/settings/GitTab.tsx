// Settings › Git: for each folder of the current workspace, how commits are
// signed and whether `gh` is signed in to its GitHub host. Forge only reads
// this; signing and auth stay in git, 1Password and gh.
import { useEffect, useState } from "react";
import type { FolderChangesView } from "../../bindings/FolderChangesView";
import type { GhStatus } from "../../bindings/GhStatus";
import { api } from "../../lib/api";
import { openPanel, usePanelStore } from "../../store/panel";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";

function signingText(s: FolderChangesView["signing"]) {
  if (!s.enabled) return "Unsigned";
  if (s.onePassword) return "Signed · 1Password";
  return s.format === "Ssh"
    ? "Signed · SSH"
    : s.format === "X509"
      ? "Signed · X.509"
      : "Signed · GPG";
}

function FolderRow({ folder, workspaceId }: { folder: FolderChangesView; workspaceId: string }) {
  const [gh, setGh] = useState<GhStatus | null>(null);
  useEffect(() => {
    api
      .ghStatus(folder.folderId)
      .then(setGh)
      .catch(() => {});
  }, [folder.folderId]);

  async function signIn(host: string) {
    try {
      const s = await api.ghSignIn(workspaceId, host);
      useUIStore.getState().closeSettings();
      openPanel("terminal");
      usePanelStore.getState().setTerminal(workspaceId, s.id);
    } catch (e) {
      reportError("Couldn't start sign-in", e);
    }
  }

  return (
    <section
      aria-label={folder.name}
      className="flex flex-col gap-1 rounded-lg border border-subtle p-3 text-[12px]"
    >
      <div className="font-semibold">{folder.name}</div>
      <div className="flex items-center gap-2">
        <span className="w-16 text-muted">Signing</span>
        <span className={folder.signing.enabled ? "text-success" : "text-muted"}>
          {signingText(folder.signing)}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-16 text-muted">GitHub</span>
        {!gh ? (
          <span className="text-muted">Checking…</span>
        ) : !gh.installed ? (
          <span className="text-muted">GitHub CLI (gh) not installed</span>
        ) : gh.reason ? (
          <span className="text-muted">{gh.reason}</span>
        ) : gh.loggedIn ? (
          <span className="text-success">Signed in to {gh.host}</span>
        ) : (
          <>
            <span>Not signed in to {gh.host}</span>
            <button type="button" className="btn btn-xs" onClick={() => gh.host && signIn(gh.host)}>
              Sign in
            </button>
          </>
        )}
      </div>
    </section>
  );
}

export function GitTab() {
  const workspaceId = useUIStore((s) => {
    const e = s.history[s.index];
    return e.view === "home" ? null : e.workspaceId;
  });
  const [folders, setFolders] = useState<FolderChangesView[] | null>(null);
  useEffect(() => {
    if (!workspaceId) return;
    api
      .gitChanges(workspaceId)
      .then(setFolders)
      .catch((e) => reportError("Couldn't read git settings", e));
  }, [workspaceId]);

  if (!workspaceId)
    return <p className="text-sm text-muted">Open a workspace to see its git settings.</p>;
  const anyUnsigned = folders?.some((f) => f.changes.isRepo && !f.signing.enabled);
  return (
    <div className="flex flex-col gap-3 text-sm">
      {(folders ?? []).map((f) => (
        <FolderRow key={f.folderId} folder={f} workspaceId={workspaceId} />
      ))}
      {anyUnsigned && (
        <div className="rounded-lg bg-base-200 p-3 text-[12px]">
          <p className="mb-1 font-semibold">Signing commits with 1Password</p>
          <p className="text-muted">
            In 1Password › Settings › Developer, turn on “Use the SSH agent” and “Sign Git commits”,
            and let it write your git config. Commits from the Changes tab are then signed through
            1Password, with a Touch ID prompt when it asks. The agent's own commits are signed the
            same way, except in workspaces with read-only folders, where it runs sandboxed and may
            not reach 1Password — commit from the Changes tab there.
          </p>
        </div>
      )}
    </div>
  );
}
