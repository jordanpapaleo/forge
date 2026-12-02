import { openPanel, usePanelStore } from "./panel";
import { useUIStore } from "./ui";

beforeEach(() => {
  useUIStore.getState().reset();
  usePanelStore.setState({ byWorkspace: {} });
});

it("each workspace keeps its own tab, width and open state", () => {
  const s = usePanelStore.getState();
  s.setTab("w1", "changes");
  s.setWidth("w1", 620);
  s.setTab("w2", "files");
  s.setOpen("w2", false);
  expect(usePanelStore.getState().forWorkspace("w1")).toMatchObject({
    tab: "changes",
    width: 620,
    open: true,
  });
  expect(usePanelStore.getState().forWorkspace("w2")).toMatchObject({ tab: "files", open: false });
});

it("persists per workspace across store reloads", () => {
  usePanelStore.getState().setTab("w1", "usage");
  usePanelStore.setState({ byWorkspace: {} });
  expect(usePanelStore.getState().forWorkspace("w1").tab).toBe("usage");
});

it("defaults to Terminal, open, 500px", () => {
  expect(usePanelStore.getState().forWorkspace("new")).toEqual({
    tab: "terminal",
    open: true,
    width: 500,
  });
});

it("openPanel opens a closed panel on the requested tab for the current workspace", () => {
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  usePanelStore.getState().setOpen("w1", false);
  openPanel("terminal");
  expect(usePanelStore.getState().forWorkspace("w1")).toMatchObject({
    tab: "terminal",
    open: true,
  });
});
