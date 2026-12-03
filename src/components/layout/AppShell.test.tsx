import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forgeLayout } from "../../store/layout";
import { usePanelStore } from "../../store/panel";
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
});

it("shows both side panels on a wide window", () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
  expect(screen.getByRole("complementary", { name: "Side panel" })).toBeInTheDocument();
});

it("hides both side panels below 900px", () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  act(() => setWidth(899));
  expect(screen.queryByRole("navigation", { name: "Workspaces" })).not.toBeInTheDocument();
  expect(screen.queryByRole("complementary", { name: "Side panel" })).not.toBeInTheDocument();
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

it("brings both panels back at their widths when the window widens again", () => {
  setWidth(1440);
  forgeLayout.resize("left", 300);
  render(<AppShell>main</AppShell>);
  act(() => setWidth(899));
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

it("keeps the workspace rail below 900px so navigation stays reachable", () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  act(() => setWidth(899));
  expect(screen.getByRole("navigation", { name: "Workspace rail" })).toBeInTheDocument();
});

it("shows the app name at the top of the left nav", () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  const nav = screen.getByRole("navigation", { name: "Workspaces" });
  expect(within(nav).getByText("Forge")).toHaveClass("font-semibold", "px-2", "py-2");
});

it("shows the main area as one pane titled after the current screen, with its actions off", () => {
  setWidth(1440);
  render(<AppShell>main</AppShell>);
  const pane = screen.getByRole("region", { name: "Home" });
  expect(within(pane).getByText("main")).toBeInTheDocument();
  for (const name of ["Split right", "Split down", "Expand pane", "Close pane"]) {
    expect(within(pane).getByRole("button", { name })).toBeDisabled();
  }
});

it("shows a side panel narrower when the main area would drop below 320px, keeping its saved width", () => {
  setWidth(900);
  forgeLayout.resize("left", 300);
  render(<AppShell>main</AppShell>);
  const left = Number.parseFloat(document.getElementById("vt-panel-left")?.style.width ?? "");
  expect(left).toBeLessThan(300);
  expect(forgeLayout.getState().left?.width).toBe(300);
});
