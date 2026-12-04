import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { centerDockFor, centerDocks } from "../../store/center";
import { leftDock } from "../../store/dock";
import { forgeLayout } from "../../store/layout";
import { NO_WORKSPACE, usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { callsOf } from "../../test/backend";
import { chat, workspace } from "../../test/fixtures";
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
  centerDocks.clear();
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

describe("the main area is a Dock", () => {
  const center = () => document.querySelector("main") as HTMLElement;
  const centerButtons = () =>
    within(center())
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));

  it("shows the current screen as its one tab, with only + in the header", () => {
    setWidth(1440);
    render(<AppShell>main</AppShell>);
    const pane = within(center()).getByRole("region", { name: "Home" });
    expect(within(pane).getByRole("tab", { name: "Home" })).toBeInTheDocument();
    expect(within(center()).getByText("main")).toBeInTheDocument();
    // Hidden, not disabled: nothing to close, split, expand or move yet.
    expect(centerButtons()).toEqual(["Add tool"]);
  });

  it("titles the tab after the selected chat", () => {
    setWidth(1440);
    useWorkspacesStore.setState({
      workspaces: [workspace()],
      chatsByWorkspace: { w1: [chat()] },
    });
    useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
    render(<AppShell>main</AppShell>);
    expect(within(center()).getByRole("tab", { name: "OAuth consent screen" })).toBeInTheDocument();
  });

  it("+ offers Terminal; a terminal brings close, and the chat tab still can't close", async () => {
    setWidth(1440);
    render(<AppShell>main</AppShell>);
    await userEvent.click(within(center()).getByRole("button", { name: "Add tool" }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Terminal"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Terminal" }));
    expect(within(center()).getAllByRole("tab")).toHaveLength(2);
    const names = centerButtons();
    expect(names).toEqual(expect.arrayContaining(["Close Terminal", "Close group", "Split right"]));
    expect(names).not.toContain("Close Home");
    await userEvent.click(within(center()).getByRole("button", { name: "Close group" }));
    expect(
      within(center())
        .getAllByRole("tab")
        .map((t) => t.textContent),
    ).toEqual(["Home"]);
    expect(centerButtons()).toEqual(["Add tool"]);
  });

  it("selecting a chat brings the chat tab back to the front", async () => {
    setWidth(1440);
    useWorkspacesStore.setState({
      workspaces: [workspace()],
      chatsByWorkspace: { w1: [chat(), chat({ id: "c2", title: "Second" })] },
    });
    useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
    centerDockFor("w1").openTool({ id: "terminal", multiple: true });
    render(<AppShell>main</AppShell>);
    // Opening the app (or the workspace) shows the chat first.
    expect(within(center()).getByRole("tab", { name: "OAuth consent screen" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await userEvent.click(within(center()).getByRole("tab", { name: "Terminal" }));
    expect(within(center()).getByRole("tab", { name: "Terminal" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    act(() => useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c2" }));
    expect(within(center()).getByRole("tab", { name: "Second" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("a workspace's saved terminals start only once that workspace is shown", async () => {
    setWidth(1440);
    useWorkspacesStore.setState({
      workspaces: [workspace(), workspace({ id: "w2", name: "other" })],
      chatsByWorkspace: { w1: [], w2: [] },
    });
    useUIStore.getState().navigate({ view: "workspace", workspaceId: "w1" });
    centerDockFor("w2").openTool({ id: "terminal", multiple: true });
    usePanelStore.getState().setOpen("w1", false);
    usePanelStore.getState().setOpen("w2", false);
    render(<AppShell>main</AppShell>);
    const opens = () => callsOf("plugin:voltron-terminal|open");
    expect(opens()).toHaveLength(0);
    act(() => useUIStore.getState().navigate({ view: "workspace", workspaceId: "w2" }));
    expect(within(center()).getByRole("tab", { name: "Terminal" })).toBeInTheDocument();
    await waitFor(() => expect(opens()).toHaveLength(1));
  });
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
