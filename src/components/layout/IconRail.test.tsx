import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { leftDock } from "../../store/dock";
import { forgeLayout } from "../../store/layout";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { chat, workspace } from "../../test/fixtures";
import { IconRail } from "./IconRail";

beforeEach(() => {
  useUIStore.getState().reset();
  useWorkspacesStore.setState({
    workspaces: [workspace(), workspace({ id: "w2", name: "jp", folders: [] })],
    chatsByWorkspace: { w1: [chat()], w2: [] },
  });
});

it("shows one monogram tile per workspace", () => {
  render(<IconRail />);
  expect(screen.getByRole("button", { name: "reno-fitness-lab" })).toHaveTextContent("RE");
  expect(screen.getByRole("button", { name: "jp" })).toHaveTextContent("JP");
});

it("clicking a tile opens its flyout; choosing a chat closes it and navigates", async () => {
  render(<IconRail />);
  const tile = screen.getByRole("button", { name: "reno-fitness-lab" });
  await userEvent.click(tile);
  expect(tile).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("dialog", { name: "reno-fitness-lab" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /OAuth consent screen/ }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(useUIStore.getState().current()).toEqual({
    view: "chat",
    workspaceId: "w1",
    chatId: "c1",
  });
});

it("clicking the tile again closes the flyout", async () => {
  render(<IconRail />);
  const tile = screen.getByRole("button", { name: "reno-fitness-lab" });
  await userEvent.click(tile);
  await userEvent.click(tile);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("Expand reopens the left panel and focuses the Workspaces window", async () => {
  forgeLayout.setOpen("left", false);
  useUIStore.setState({ flyoutWorkspaceId: "w1" });
  const focus = vi.spyOn(leftDock, "focusTool");
  render(<IconRail />);
  await userEvent.click(screen.getByRole("button", { name: "Expand left panel" }));
  expect(forgeLayout.getState().left?.open).toBe(true);
  expect(focus).toHaveBeenCalledWith("workspaces");
  expect(useUIStore.getState().flyoutWorkspaceId).toBeNull();
  focus.mockRestore();
});

it("a workspace whose dev server is running shows it on its tile", async () => {
  const { useDevServers } = await import("../../store/dev-servers");
  useDevServers.setState({ running: { w2: "s1" } });
  render(<IconRail />);
  expect(screen.getByRole("button", { name: "jp" })).toHaveAttribute(
    "title",
    "jp · 0 folders · dev server running",
  );
  expect(screen.getByRole("button", { name: "reno-fitness-lab" })).toHaveAttribute(
    "title",
    "reno-fitness-lab · 2 folders",
  );
  useDevServers.setState({ running: {} });
});
