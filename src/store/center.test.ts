import { emptyDock, openTab } from "@jordanpapaleo/voltron-ui";
import {
  CENTER_DOCK_PREFIX,
  CURRENT_TAB,
  centerDockFor,
  centerDocks,
  showCurrentView,
} from "./center";
import { activeTool, FORGE_TOOL_CONFIG } from "./dock";
import { useUIStore } from "./ui";

const toolsOf = (dock: ReturnType<typeof centerDockFor>) =>
  Object.values(dock.getState().groups).flatMap((g) => g.tabs.map((t) => t.tool));

beforeEach(() => {
  localStorage.clear();
  centerDocks.clear();
  useUIStore.getState().reset();
});

it("the center offers the current chat (pinned) and Terminal", () => {
  expect(FORGE_TOOL_CONFIG.center).toEqual(["current", "terminal"]);
});

it("a workspace's center starts with only the current view, pinned", () => {
  const dock = centerDockFor("w1");
  expect(toolsOf(dock)).toEqual(["current"]);
  expect(dock.isPinned(CURRENT_TAB.tool)).toBe(true);
  dock.closeTab(CURRENT_TAB.id);
  dock.closeGroup(dock.getState().layout.activeId);
  expect(toolsOf(dock)).toEqual(["current"]);
});

it("each workspace keeps its own center, saved apart from the right panel's dock", () => {
  centerDockFor("w1").openTool({ id: "terminal", multiple: true });
  expect(CENTER_DOCK_PREFIX.startsWith("forge.dock.")).toBe(false);
  expect(localStorage.getItem(`${CENTER_DOCK_PREFIX}w1`)).not.toBeNull();
  expect(localStorage.getItem("forge.dock.w1")).toBeNull();
  centerDocks.clear();
  expect(toolsOf(centerDockFor("w1"))).toEqual(["current", "terminal"]);
  expect(toolsOf(centerDockFor("w2"))).toEqual(["current"]);
});

it("a saved center with unknown tools and no current view loads cleanly", () => {
  const saved = ["files", "terminal", "browser"].reduce(
    (d, tool) => openTab(d, { id: `${tool}-1`, tool }),
    emptyDock("main"),
  );
  localStorage.setItem(`${CENTER_DOCK_PREFIX}w9`, JSON.stringify(saved));
  expect(toolsOf(centerDockFor("w9"))).toEqual(["current", "terminal"]);
});

it("an unreadable saved center loads the default", () => {
  localStorage.setItem(`${CENTER_DOCK_PREFIX}w9`, "{nope");
  expect(toolsOf(centerDockFor("w9"))).toEqual(["current"]);
});

it("showCurrentView brings the current view's tab to the front of the current workspace", () => {
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  const dock = centerDockFor("w1");
  dock.openTool({ id: "terminal", multiple: true });
  expect(activeTool(dock)).toBe("terminal");
  showCurrentView();
  expect(activeTool(dock)).toBe("current");
});

it("selecting the chat that is already open shows it again over a terminal", () => {
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  const dock = centerDockFor("w1");
  dock.openTool({ id: "terminal", multiple: true });
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  expect(activeTool(dock)).toBe("current");
});

it("Home uses its own center", () => {
  showCurrentView();
  expect(centerDocks.has("_")).toBe(true);
});
