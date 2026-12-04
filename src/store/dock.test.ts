import { activeTool, dockFor, FORGE_TOOL_CONFIG, FORGE_TOOLS, forgeDocks } from "./dock";
import { openPanel, usePanelStore } from "./panel";
import { useUIStore } from "./ui";

beforeEach(() => {
  localStorage.clear();
  forgeDocks.clear();
  useUIStore.getState().reset();
  usePanelStore.setState({ byWorkspace: {} });
});

it("Forge's own tools are single-instance; the right panel also allows Voltron's Chat, Terminal, Dev server and Agent", () => {
  expect(FORGE_TOOLS.map((t) => t.label)).toEqual([
    "To do",
    "Files",
    "Browser",
    "Usage",
    "Changes",
    "PR",
  ]);
  expect(FORGE_TOOLS.every((t) => !t.multiple)).toBe(true);
  expect(FORGE_TOOL_CONFIG.right).toEqual([
    "chat",
    "todo",
    "terminal",
    "dev",
    "agent",
    "files",
    "browser",
    "usage",
    "changes",
    "pr",
  ]);
});

it("a workspace's dock starts with the tab it had open before", () => {
  usePanelStore.getState().setTab("w1", "changes");
  expect(activeTool(dockFor("w1"))).toBe("changes");
  expect(activeTool(dockFor("new"))).toBe("terminal");
});

it("each workspace keeps its own dock, saved across reloads", () => {
  dockFor("w1").openTool({ id: "files" });
  forgeDocks.clear();
  expect(activeTool(dockFor("w1"))).toBe("files");
  expect(activeTool(dockFor("w2"))).toBe("terminal");
});

it("openPanel opens the panel and focuses the tool in the current workspace's dock", () => {
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  usePanelStore.getState().setOpen("w1", false);
  openPanel("usage");
  openPanel("usage");
  expect(usePanelStore.getState().forWorkspace("w1").open).toBe(true);
  expect(activeTool(dockFor("w1"))).toBe("usage");
  const tools = Object.values(dockFor("w1").getState().groups).flatMap((g) =>
    g.tabs.map((t) => t.tool),
  );
  expect(tools.filter((t) => t === "usage")).toHaveLength(1);
});
