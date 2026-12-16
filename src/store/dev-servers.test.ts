import { workspace } from "../test/fixtures";
import { useToastStore } from "./toast";
import { useWorkspacesStore } from "./workspaces";

const term = vi.hoisted(() => {
  let exit: (id: string, code: number | null) => void = () => {};
  let next = 0;
  const live = new Set<string>();
  return {
    live,
    backend: {
      open: vi.fn(async () => {
        const id = `s${++next}`;
        live.add(id);
        return { id };
      }),
      close: vi.fn(async (id: string) => {
        live.delete(id);
      }),
      exists: vi.fn(async (id: string) => live.has(id)),
      onExit: (cb: (id: string, code: number | null) => void) => {
        exit = cb;
        return () => {};
      },
    },
    exit: (id: string, code: number | null = 0) => exit(id, code),
    openTerminalTab: vi.fn(),
  };
});
vi.mock("../lib/terminal", () => ({
  forgeTerminalBackend: term.backend,
  openTerminalTab: term.openTerminalTab,
}));

const { useDevServers, startDevServer, stopDevServer, restoreDevServers, DEV_SERVERS_KEY } =
  await import("./dev-servers");

beforeEach(() => {
  localStorage.clear();
  term.live.clear();
  term.backend.open.mockClear();
  term.backend.close.mockClear();
  term.openTerminalTab.mockClear();
  useDevServers.setState({ running: {} });
  useWorkspacesStore.setState({
    workspaces: [
      workspace({ devCommand: "npm run dev" }),
      workspace({ id: "w2", name: "api", devCommand: "cargo run" }),
      workspace({ id: "w3", name: "none" }),
    ],
  });
});

it("starts the workspace's dev command in its primary folder and shows it in a Terminal tab", async () => {
  await startDevServer("w1");
  expect(term.backend.open).toHaveBeenCalledWith({
    scope: "w1",
    cwd: "/code/reno-fitness-lab",
    command: "npm run dev",
  });
  const id = useDevServers.getState().running.w1;
  expect(id).toBeTruthy();
  expect(term.openTerminalTab).toHaveBeenCalledWith("w1", {
    sessionId: id,
    title: "Dev server",
  });
  expect(JSON.parse(localStorage.getItem(DEV_SERVERS_KEY) ?? "{}")).toEqual({ w1: id });
});

it("several workspaces can run at once; Stop ends only that one", async () => {
  await startDevServer("w1");
  await startDevServer("w2");
  const { w1, w2 } = useDevServers.getState().running;
  await stopDevServer("w1");
  expect(term.backend.close).toHaveBeenCalledWith(w1);
  expect(useDevServers.getState().running).toEqual({ w2 });
});

it("starting one that is already running does nothing; no command, nothing starts", async () => {
  await startDevServer("w1");
  await startDevServer("w1");
  await startDevServer("w3");
  expect(term.backend.open).toHaveBeenCalledTimes(1);
});

it("a server that exits on its own is no longer running", async () => {
  await startDevServer("w1");
  term.exit(useDevServers.getState().running.w1);
  expect(useDevServers.getState().running).toEqual({});
  expect(localStorage.getItem(DEV_SERVERS_KEY)).toBe("{}");
});

it("after a reload, keeps the servers still alive and forgets the rest", async () => {
  term.live.add("alive");
  localStorage.setItem(DEV_SERVERS_KEY, JSON.stringify({ w1: "alive", w2: "gone" }));
  await restoreDevServers();
  expect(useDevServers.getState().running).toEqual({ w1: "alive" });
});

it("starting says so; a server that exits by itself says how", async () => {
  useToastStore.setState({ toasts: [] });
  await startDevServer("w2");
  expect(useToastStore.getState().toasts.at(-1)?.message).toBe(
    "Dev server started: api · cargo run",
  );
  term.exit(useDevServers.getState().running.w2, 127);
  const last = useToastStore.getState().toasts.at(-1);
  expect(last?.kind).toBe("error");
  expect(last?.message).toBe("Dev server for api stopped (exit 127). Its Terminal tab shows why.");
});

it("Stop doesn't report an exit", async () => {
  await startDevServer("w1");
  const id = useDevServers.getState().running.w1;
  await stopDevServer("w1");
  useToastStore.setState({ toasts: [] });
  term.exit(id, null);
  expect(useToastStore.getState().toasts).toEqual([]);
});
