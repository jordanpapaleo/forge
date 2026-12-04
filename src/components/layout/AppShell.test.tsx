import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { leftDock } from "../../store/dock";
import { forgeLayout } from "../../store/layout";
import { NO_WORKSPACE, usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { AppShell } from "./AppShell";

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

beforeEach(() => {
  useUIStore.getState().reset();
  useWorkspacesStore.setState({ workspaces: [], chatsByWorkspace: {}, expanded: {} });
  localStorage.clear();
  forgeLayout.setOpen("left", true);
  forgeLayout.resize("left", 264);
  usePanelStore.setState({ byWorkspace: {} });
  leftDock.openTool({ id: "workspaces" });
});

it("shows both side panels on a wide window", () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
  expect(screen.getByRole("complementary", { name: "Side panel" })).toBeInTheDocument();
});

it("a narrow window never collapses either side panel by itself", () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  act(() => setWidth(600));
  expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
  expect(screen.getByRole("complementary", { name: "Side panel" })).toBeInTheDocument();
  expect(screen.queryByRole("navigation", { name: "Workspace rail" })).not.toBeInTheDocument();
  expect(forgeLayout.getState().left?.open).toBe(true);
  expect(screen.getByText("main")).toBeInTheDocument();
});

it("closing the left panel shows the rail and closes any flyout", async () => {
  setWidth(1440);
  useUIStore.setState({ flyoutWorkspaceId: "w1" });
  render(<AppShell>main</AppShell>);
  await userEvent.click(screen.getByRole("button", { name: "Toggle left panel" }));
  expect(screen.getByRole("navigation", { name: "Workspace rail" })).toBeInTheDocument();
  expect(useUIStore.getState().flyoutWorkspaceId).toBeNull();
});

it("keeps both panels at their widths through a narrow spell", () => {
  setWidth(1440);
  forgeLayout.resize("left", 300);
  render(<AppShell>main</AppShell>);
  act(() => setWidth(600));
  act(() => setWidth(1440));
  expect(document.getElementById("vt-panel-left")).toHaveStyle({ width: "300px" });
  expect(screen.getByRole("complementary", { name: "Side panel" })).toBeInTheDocument();
});

it("sizes the right panel from the current workspace's saved width", () => {
  setWidth(1440);
  usePanelStore.getState().setWidth("_", 640);
  render(<AppShell>main</AppShell>);
  expect(document.getElementById("vt-panel-right")).toHaveStyle({ width: "640px" });
  expect(screen.getByRole("separator", { name: "Resize right panel" })).toHaveAttribute(
    "aria-valuenow",
    "640",
  );
});

it("uses the shared toolbar and left nav", () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  expect(screen.getByRole("toolbar", { name: "Workspace" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Toggle left panel" })).toHaveAttribute(
    "aria-controls",
    "vt-panel-left",
  );
  expect(screen.getByRole("button", { name: /^New chat/ })).toHaveClass("vt-nav-row");
});

it("shows the workspace rail in a narrow window only once the user closes the left panel", async () => {
  setWidth(600);
  render(<AppShell>main</AppShell>);
  expect(screen.queryByRole("navigation", { name: "Workspace rail" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Toggle left panel" }));
  expect(screen.getByRole("navigation", { name: "Workspace rail" })).toBeInTheDocument();
});

it("the left panel is a Dock: the locked Forge header above Workspaces", () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  const panel = document.getElementById("vt-panel-left") as HTMLElement;
  const header = within(panel).getByRole("navigation", { name: "Forge" });
  const workspaces = within(panel).getByRole("navigation", { name: "Workspaces" });
  expect(within(header).getByText("Forge")).toHaveClass("font-semibold", "px-2", "py-2");
  expect(within(header).getByRole("button", { name: /^New chat/ })).toBeInTheDocument();
  // The header is locked: no drops, no tab or close control. Workspaces has both.
  expect(header.closest("[data-vt-no-drop]")).not.toBeNull();
  expect(workspaces.closest("[data-vt-no-drop]")).toBeNull();
  expect(within(panel).queryByRole("button", { name: "Close Forge" })).not.toBeInTheDocument();
  expect(within(panel).getByRole("button", { name: "Close Workspaces" })).toBeInTheDocument();
  // New workspace is a window-header action (outside the nav body), and the header window has none.
  expect(within(panel).getAllByRole("button", { name: "New workspace" })).toHaveLength(1);
  expect(
    within(workspaces).queryByRole("button", { name: "New workspace" }),
  ).not.toBeInTheDocument();
  expect(within(header).queryByRole("button", { name: "New workspace" })).not.toBeInTheDocument();
  // Settings is in the panel footer, not in the closable window.
  expect(within(workspaces).queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
  expect(within(panel).getByRole("button", { name: "Settings" })).toBeInTheDocument();
  // The window label names it; the section does not repeat the word.
  expect(within(workspaces).queryByText("Workspaces")).not.toBeInTheDocument();
});

it("Settings stays reachable after closing the Workspaces window, and in the rail", async () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  await userEvent.click(screen.getByRole("button", { name: "Close Workspaces" }));
  expect(screen.queryByRole("navigation", { name: "Workspaces" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(useUIStore.getState().settingsOpen).toBe(true);
  useUIStore.setState({ settingsOpen: false });
  await userEvent.click(screen.getByRole("button", { name: "Toggle left panel" }));
  const rail = screen.getByRole("navigation", { name: "Workspace rail" });
  await userEvent.click(within(rail).getByRole("button", { name: "Settings" }));
  expect(useUIStore.getState().settingsOpen).toBe(true);
});

it("shows the main area as one pane titled after the current screen, with its actions off", () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  const pane = screen.getByRole("region", { name: "Home" });
  expect(within(pane).getByText("main")).toBeInTheDocument();
  // Hidden, not disabled: the main panel header keeps its title and no controls.
  expect(within(pane.querySelector("header") as HTMLElement).queryAllByRole("button")).toHaveLength(
    0,
  );
});

it("shows a side panel narrower when the main area would drop below 320px, keeping its saved width", () => {
  setWidth(900);
  forgeLayout.resize("left", 300);
  render(<AppShell>main</AppShell>);
  const left = Number.parseFloat(document.getElementById("vt-panel-left")?.style.width ?? "");
  expect(left).toBeLessThan(300);
  expect(forgeLayout.getState().left?.width).toBe(300);
});

it("the right panel mounts on first open, then stays mounted while closed", () => {
  setWidth(1440);
  act(() => usePanelStore.getState().setOpen(NO_WORKSPACE, false));
  render(<AppShell>main</AppShell>);
  // Never opened: nothing in it runs yet (no terminals, no queries).
  expect(document.getElementById("vt-panel-right")).toBeNull();
  act(() => usePanelStore.getState().setOpen(NO_WORKSPACE, true));
  const panel = document.getElementById("vt-panel-right");
  expect(panel).not.toBeNull();
  // Closed again: hidden, but still mounted (unsaved Editor edits survive).
  act(() => usePanelStore.getState().setOpen(NO_WORKSPACE, false));
  expect(document.getElementById("vt-panel-right")).toBe(panel);
  expect(panel).toHaveAttribute("hidden");
});
