// One workspace refresh runs one git scan, shared by the Changes badge, Files
// and Changes (F-ISSUE-2).
import { act, render, screen, waitFor } from "@testing-library/react";
import { emitRefresh } from "../../lib/scoped-query";
import { dockFor, forgeDocks } from "../../store/dock";
import { openPanel, usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { callsOf, handle } from "../../test/backend";
import { chat, unsigned, workspace } from "../../test/fixtures";
import { RightPanel } from "./RightPanel";

vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const changed = [
  {
    folderId: "f1",
    name: "reno-fitness-lab",
    path: "/code/reno-fitness-lab",
    signing: unsigned,
    changes: {
      isRepo: true,
      branch: "main",
      ahead: 0,
      files: [
        { path: "a.txt", status: "Modified", oldPath: null, added: 1, removed: 0, binary: false },
      ],
    },
  },
];

beforeEach(() => {
  localStorage.clear();
  forgeDocks.clear();
  useUIStore.getState().reset();
  usePanelStore.setState({ byWorkspace: {} });
  useWorkspacesStore.setState({ workspaces: [workspace()], chatsByWorkspace: { w1: [chat()] } });
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  handle("git_changes", () => changed);
  handle("files_list", (args) =>
    args.folderId === "f1"
      ? [{ name: "a.txt", relPath: "a.txt", isDir: false, ignored: false }]
      : [],
  );
  handle("todos_list", () => []);
});

it("one emitRefresh triggers exactly one gitChanges call", async () => {
  // Files and Changes both mounted, as the Dock keeps them.
  dockFor("w1").openTool({ id: "files" });
  render(<RightPanel />);
  act(() => openPanel("changes"));
  await screen.findByRole("region", { name: "reno-fitness-lab" });
  // Files stays mounted in its (inactive, hidden) tab, with the change marker
  // from the shared list.
  const file = await screen.findByRole("treeitem", { name: /a\.txt/, hidden: true });
  expect(file).toHaveTextContent("M");
  const before = callsOf("git_changes").length;
  act(() => emitRefresh("w1"));
  await waitFor(() => expect(callsOf("git_changes").length).toBeGreaterThan(before));
  // Let any other (duplicate) loads land before counting.
  await new Promise((r) => setTimeout(r, 50));
  expect(callsOf("git_changes").length - before).toBe(1);
});
