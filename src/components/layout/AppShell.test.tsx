import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutStore } from "../../store/layout";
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
  useLayoutStore.setState({ leftOpen: true, rightOpen: true });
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
