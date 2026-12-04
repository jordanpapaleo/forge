// Voltron's Files, Changes and PR tools run on Forge's Rust commands (git, gh,
// files) through this backend.
import type { CodeBackend, CodeScope } from "@jordanpapaleo/voltron-ui/code";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import type { WorkspaceView } from "../bindings/WorkspaceView";
import { api } from "./api";
import { forgeTerminalBackend } from "./terminal";

export const forgeCodeBackend: CodeBackend = {
  filesList: api.filesList,
  filePreview: api.filePreview,
  fileOpenInVscode: async (folderId, path) => {
    await api.fileOpenInVscode(folderId, path);
  },
  revealItemInDir: (path) => revealItemInDir(path),
  gitChanges: api.gitChanges,
  gitFileDiff: api.gitFileDiff,
  gitCommitPush: api.gitCommitPush,
  gitPush: api.gitPush,
  gitBranchInfo: api.gitBranchInfo,
  gitCommitsSince: api.gitCommitsSince,
  ghStatus: api.ghStatus,
  ghSignIn: async (workspaceId, host) => {
    const s = await api.ghSignIn(workspaceId, host);
    return { id: s.id, title: s.title };
  },
  ghPr: api.ghPr,
  ghRecentPrs: api.ghRecentPrs,
  ghReviewComments: api.ghReviewComments,
  ghCreatePr: api.ghCreatePr,
  openUrl: (url) => openUrl(url),
  onTerminalExit: (listener) => forgeTerminalBackend.onExit((id) => listener(id)),
};

const basename = (path: string) => path.split("/").filter(Boolean).pop() ?? path;

/** A workspace as the code tools' scope: its folders, named by their last path segment. */
export function codeScope(workspace: WorkspaceView | undefined): CodeScope | null {
  if (!workspace) return null;
  return {
    id: workspace.id,
    folders: workspace.folders.map((f) => ({
      id: f.id,
      path: f.path,
      name: basename(f.path),
      exists: f.exists,
    })),
  };
}
