import { act, renderHook } from "@testing-library/react";
import { useUIStore } from "../store/ui";
import { backend, handle } from "../test/backend";
import { useWorkspaceWatch } from "./useWorkspaceWatch";

beforeEach(() => {
  useUIStore.getState().reset();
  handle("workspace_watch", () => null);
  handle("workspace_unwatch", () => null);
});

it("watches the current workspace and unwatches the previous one", async () => {
  renderHook(() => useWorkspaceWatch());
  act(() => useUIStore.getState().navigate({ view: "workspace", workspaceId: "w1" }));
  await vi.waitFor(() =>
    expect(backend.calls).toContainEqual({ cmd: "workspace_watch", args: { workspaceId: "w1" } }),
  );
  act(() => useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c" }));
  act(() => useUIStore.getState().navigate({ view: "workspace", workspaceId: "w2" }));
  await vi.waitFor(() =>
    expect(backend.calls).toContainEqual({ cmd: "workspace_watch", args: { workspaceId: "w2" } }),
  );
  expect(backend.calls).toContainEqual({ cmd: "workspace_unwatch", args: { workspaceId: "w1" } });
  expect(
    backend.calls.filter((c) => c.cmd === "workspace_watch" && c.args.workspaceId === "w1"),
  ).toHaveLength(1);
});
