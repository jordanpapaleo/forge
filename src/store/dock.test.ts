import { emptyDock, openTab, stackLayout } from "@jordanpapaleo/voltron-ui";
import {
  activeTool,
  createLeftDock,
  dockFor,
  FORGE_LEFT_TOOLS,
  FORGE_TOOL_CONFIG,
  FORGE_TOOLS,
  forgeDocks,
  LEFT_DOCK_KEY,
} from "./dock";
import { openPanel, usePanelStore } from "./panel";
import { useUIStore } from "./ui";

beforeEach(() => {
  localStorage.clear();
  forgeDocks.clear();
  useUIStore.getState().reset();
  usePanelStore.setState({ byWorkspace: {} });
});

it("To do is Forge's own tool; the right panel also allows Voltron's Chat, Terminal, Files, Usage, Changes and PR", () => {
  expect(FORGE_TOOLS.map((t) => t.label)).toEqual(["To do"]);
  expect(FORGE_TOOLS.every((t) => !t.multiple)).toBe(true);
  expect(FORGE_TOOL_CONFIG.right).toEqual([
    "chat",
    "todo",
    "terminal",
    "files",
    "usage",
    "changes",
    "pr",
  ]);
});

it("a saved dock with agent, browser and dev tabs loads with only its other tabs", () => {
  const tab = (tool: string) => ({ id: `${tool}-1`, tool });
  const saved = ["files", "agent", "browser", "dev", "terminal"].reduce(
    (d, tool) => openTab(d, tab(tool)),
    emptyDock("main"),
  );
  localStorage.setItem("forge.dock.w9", JSON.stringify(saved));
  const dock = dockFor("w9");
  const tools = Object.values(dock.getState().groups).flatMap((g) => g.tabs.map((t) => t.tool));
  expect(tools).toEqual(["files", "terminal"]);
  expect(["agent", "browser", "dev"]).not.toContain(activeTool(dock));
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

describe("left dock", () => {
  const toolsOf = (dock: ReturnType<typeof createLeftDock>) =>
    Object.values(dock.getState().groups).flatMap((g) => g.tabs.map((t) => t.tool));

  it("offers the locked Forge header and Workspaces on the left", () => {
    expect(FORGE_TOOL_CONFIG.left).toEqual(["header", "workspaces"]);
    expect(FORGE_LEFT_TOOLS.find((t) => t.id === "header")?.locked).toBe(true);
    expect(FORGE_LEFT_TOOLS.find((t) => t.id === "workspaces")?.locked).toBeUndefined();
  });

  it("starts as the header above Workspaces, stacked top to bottom, header locked", () => {
    const dock = createLeftDock();
    const { layout } = dock.getState();
    if (layout.root.type !== "split") throw new Error("expected a stack");
    expect(layout.root.direction).toBe("column");
    expect(layout.root.children.map((c) => c.id)).toEqual(["header", "workspaces"]);
    // The header is small; Workspaces gets the rest.
    expect(layout.root.sizes[0]).toBeLessThan(layout.root.sizes[1]);
    expect(dock.isLocked("header")).toBe(true);
    expect(dock.isLocked("workspaces")).toBe(false);
    expect(layout.activeId).toBe("workspaces");
  });

  it("saves under its own key, apart from the per-workspace right docks", () => {
    const dock = createLeftDock();
    // Any layout change saves (a split beside the locked header can't be resized now).
    dock.openTool({ id: "workspaces" });
    dock.closeGroup("workspaces");
    expect(localStorage.getItem(LEFT_DOCK_KEY)).not.toBeNull();
    expect(LEFT_DOCK_KEY.startsWith("forge.dock.")).toBe(false);
  });

  it("old saved state with no left dock (pre-Dock panels and layout) loads the default stack", () => {
    localStorage.setItem("forge.layout", JSON.stringify({ leftOpen: false, leftWidth: 300 }));
    localStorage.setItem("forge.panels", JSON.stringify({ left: { open: true, width: 280 } }));
    localStorage.setItem(
      "forge.dock._",
      JSON.stringify(openTab(emptyDock("main"), { id: "t", tool: "todo" })),
    );
    expect(toolsOf(createLeftDock())).toEqual(["header", "workspaces"]);
  });

  it("an unreadable saved left dock loads the default stack", () => {
    localStorage.setItem(LEFT_DOCK_KEY, "{not json");
    expect(toolsOf(createLeftDock())).toEqual(["header", "workspaces"]);
  });

  it("a saved left dock naming an unoffered tool loads with that window dropped", () => {
    const saved = stackLayout([
      { id: "header", tool: "header" },
      { id: "workspaces", tool: "workspaces" },
      { id: "notes", tool: "notes" },
    ]);
    localStorage.setItem(LEFT_DOCK_KEY, JSON.stringify(saved));
    const dock = createLeftDock();
    expect(toolsOf(dock)).toEqual(["header", "workspaces"]);
    expect(Object.keys(dock.getState().groups)).not.toContain("notes");
  });

  it("a saved left dock without the header gets it back, locked, at the top", () => {
    localStorage.setItem(
      LEFT_DOCK_KEY,
      JSON.stringify(openTab(emptyDock("main"), { id: "workspaces", tool: "workspaces" })),
    );
    const dock = createLeftDock();
    const { layout, groups } = dock.getState();
    if (layout.root.type !== "split") throw new Error("expected a stack");
    const first = layout.root.children[0];
    expect(groups[first.id].tabs[0].tool).toBe("header");
    expect(toolsOf(dock).sort()).toEqual(["header", "workspaces"]);
  });

  it("closing Workspaces keeps the header, and + brings Workspaces back", () => {
    const dock = createLeftDock();
    dock.closeTab("workspaces");
    dock.closeTab("header");
    expect(toolsOf(dock)).toEqual(["header"]);
    dock.openTool({ id: "workspaces" });
    expect(toolsOf(dock)).toEqual(["header", "workspaces"]);
    expect(dock.focusTool("workspaces")).toBe(true);
  });
});
