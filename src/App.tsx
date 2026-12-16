import { useEffect } from "react";
import { ForgeChatView } from "./components/chat/ForgeChatView";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AppShell } from "./components/layout/AppShell";
import { SettingsModal } from "./components/settings/SettingsModal";
import { SetupView } from "./components/setup/SetupView";
import { ToastContainer } from "./components/ToastContainer";
import { NewWorkspaceDialog } from "./components/workspaces/NewWorkspaceDialog";
import { useConfirmClose } from "./hooks/useConfirmClose";
import { useShortcuts } from "./hooks/useShortcuts";
import { useWorkspaceWatch } from "./hooks/useWorkspaceWatch";
import { listenToChats } from "./store/chats";
import { restoreDevServers } from "./store/dev-servers";
import { useSettingsStore } from "./store/settings";
import { maybeOpenSetup } from "./store/setup";
import { useThemeStore } from "./store/theme";
import { reportError } from "./store/toast";
import { type NavEntry, nav, useUIStore } from "./store/ui";
import { listenForUpdateChecks } from "./store/updates";
import { useWorkspacesStore } from "./store/workspaces";
import { MainView } from "./views/MainView";

/** Loads theme and workspaces, then opens the most recent chat. */
async function boot() {
  await listenToChats().catch((e) => reportError("Couldn't listen for agent events", e));
  await listenForUpdateChecks().catch((e) => reportError("Couldn't listen for update checks", e));
  await useThemeStore
    .getState()
    .load()
    .catch((e) => reportError("Couldn't load the theme", e));
  await useSettingsStore
    .getState()
    .load()
    .catch((e) => reportError("Couldn't load settings", e));
  try {
    await useWorkspacesStore.getState().load();
  } catch (e) {
    reportError("Couldn't load workspaces", e);
    return;
  }
  // Dev servers still running from before a reload show as running.
  restoreDevServers().catch((e) => reportError("Couldn't check the dev servers", e));
  const { workspaces, chatsByWorkspace, expanded } = useWorkspacesStore.getState();
  const first = workspaces[0];
  if (!first) {
    await maybeOpenSetup().catch((e) => reportError("Couldn't open setup", e));
    return;
  }
  useWorkspacesStore.setState({ expanded: { ...expanded, [first.id]: true } });
  const recent = chatsByWorkspace[first.id]?.[0];
  // Opening the first chat is where the app starts, not a step to go back from.
  const start: NavEntry = recent
    ? { view: "chat", workspaceId: first.id, chatId: recent.id }
    : { view: "workspace", workspaceId: first.id };
  if (nav.getState().entries.length === 1 && nav.getState().current.view === "home") {
    nav.replace(start);
  } else {
    useUIStore.getState().navigate(start);
  }
}

export default function App() {
  useShortcuts();
  useWorkspaceWatch();
  useConfirmClose();
  const settingsOpen = useUIStore((s) => s.settingsOpen);
  const setupOpen = useUIStore((s) => s.setupOpen);
  const workspaceDialog = useUIStore((s) => (s.newWorkspaceOpen ? "new" : s.editingWorkspaceId));
  useEffect(() => {
    boot();
  }, []);
  return (
    <ErrorBoundary>
      <AppShell>
        <MainView chatView={(chatId) => <ForgeChatView key={chatId} chatId={chatId} />} />
      </AppShell>
      {settingsOpen && <SettingsModal />}
      {workspaceDialog && <NewWorkspaceDialog key={workspaceDialog} />}
      {setupOpen && <SetupView />}
      <ToastContainer />
    </ErrorBoundary>
  );
}
