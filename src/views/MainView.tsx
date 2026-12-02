// The main area: what the current navigation entry points at.
import { useUIStore } from "../store/ui";
import { useWorkspacesStore } from "../store/workspaces";

function EmptyHome() {
  const setNewWorkspaceOpen = useUIStore((s) => s.setNewWorkspaceOpen);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <p className="text-lg font-semibold">Start with a workspace</p>
      <p className="max-w-sm text-sm text-muted">
        A workspace is one or more folders the agent can read and edit.
      </p>
      <button
        type="button"
        className="btn btn-primary btn-sm"
        onClick={() => setNewWorkspaceOpen(true)}
      >
        Create a workspace
      </button>
    </div>
  );
}

export function MainView({ chatView }: { chatView?: (chatId: string) => React.ReactNode }) {
  const entry = useUIStore((s) => s.history[s.index]);
  const hasWorkspaces = useWorkspacesStore((s) => s.workspaces.length > 0);
  if (entry.view === "chat") {
    return chatView ? (
      chatView(entry.chatId)
    ) : (
      <div className="flex flex-1 items-center justify-center text-sm text-muted">
        Chat arrives with the runtime plan.
      </div>
    );
  }
  if (!hasWorkspaces) return <EmptyHome />;
  return (
    <div className="flex flex-1 items-center justify-center text-sm text-muted">
      Pick a chat on the left, or press ⌘N.
    </div>
  );
}
