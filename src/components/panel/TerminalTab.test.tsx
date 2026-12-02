import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { dispatchTermOutput } from "../../lib/terminal-events";
import { useChatStore } from "../../store/chat";
import { usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { backend, handle } from "../../test/backend";
import { AgentTurn } from "../chat/AgentTurn";
import { TerminalTab } from "./TerminalTab";

const { terms, FakeTerminal } = vi.hoisted(() => {
  const terms: {
    writes: string[];
    onDataCb: (d: string) => void;
  }[] = [];
  class FakeTerminal {
    writes: string[] = [];
    onDataCb: (d: string) => void = () => {};
    cols = 80;
    rows = 24;
    constructor() {
      terms.push(this);
    }
    loadAddon() {}
    open() {}
    write(d: string) {
      this.writes.push(d);
    }
    onData(cb: (d: string) => void) {
      this.onDataCb = cb;
      return { dispose() {} };
    }
    dispose() {}
  }
  return { terms, FakeTerminal };
});
vi.mock("@xterm/xterm", () => ({ Terminal: FakeTerminal }));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  },
}));

const session = (id: string, kind: "User" | "Dev", title: string, running = true) => ({
  id,
  workspaceId: "w1",
  title,
  kind,
  cwd: "/code/app",
  running,
  pid: 1,
});

beforeEach(() => {
  terms.length = 0;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  useUIStore.getState().reset();
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  usePanelStore.setState({ byWorkspace: {} });
  useChatStore.setState({
    chats: {
      c1: {
        loaded: true,
        buffer: [],
        lastSeq: 0,
        turns: [
          {
            status: "done",
            liveThinking: "",
            text: "",
            liveText: "",
            steps: [
              {
                id: "b1",
                kind: "Terminal",
                target: "pnpm test",
                toolName: "Bash",
                status: "Failed",
                linesAdded: 0,
                linesRemoved: 0,
                output: "1 failing",
              },
            ],
          },
        ],
      },
    },
  });
  handle("term_list", () => [session("t1", "User", "zsh")]);
  handle("term_buffer", () => "OLD");
  handle("term_write", () => null);
  handle("term_resize", () => null);
});

it("lists the agent session first, badged, then the user's sessions and cwd", async () => {
  render(<TerminalTab workspaceId="w1" devCommand={null} />);
  await screen.findByRole("tab", { name: "zsh" });
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["agentagent", "zsh"]);
  expect(screen.getByText("/code/app")).toBeInTheDocument();
});

it("the agent session shows this chat's commands and output", async () => {
  usePanelStore.getState().setTerminal("w1", "agent");
  render(<TerminalTab workspaceId="w1" devCommand={null} />);
  expect(await screen.findByText("$ pnpm test")).toBeInTheDocument();
  expect(screen.getByText("1 failing")).toBeInTheDocument();
});

it("+ opens a new terminal and selects it", async () => {
  handle("term_open", () => session("t2", "User", "zsh"));
  render(<TerminalTab workspaceId="w1" devCommand={null} />);
  await userEvent.click(await screen.findByRole("button", { name: "New terminal" }));
  expect(backend.calls).toContainEqual({
    cmd: "term_open",
    args: { workspaceId: "w1", kind: "User" },
  });
  expect(usePanelStore.getState().forWorkspace("w1").terminal).toBe("t2");
});

it("offers to start the dev server when the workspace has one", async () => {
  handle("term_open", () => session("t3", "Dev", "pnpm dev"));
  render(<TerminalTab workspaceId="w1" devCommand="pnpm dev" />);
  await userEvent.click(await screen.findByRole("button", { name: "Start dev server" }));
  expect(backend.calls).toContainEqual({
    cmd: "term_open",
    args: { workspaceId: "w1", kind: "Dev" },
  });
});

it("replays the buffer before live output and sends keystrokes", async () => {
  usePanelStore.getState().setTerminal("w1", "t1");
  render(<TerminalTab workspaceId="w1" devCommand={null} />);
  await vi.waitFor(() => expect(terms[0]?.writes).toEqual(["OLD"]));
  act(() => dispatchTermOutput("t1", "NEW"));
  act(() => dispatchTermOutput("other", "NOPE"));
  expect(terms[0].writes).toEqual(["OLD", "NEW"]);
  terms[0].onDataCb("l");
  await vi.waitFor(() =>
    expect(backend.calls).toContainEqual({ cmd: "term_write", args: { id: "t1", data: "l" } }),
  );
});

it("a Terminal step's Open link shows the agent session", async () => {
  render(<AgentTurn turn={useChatStore.getState().chats.c1.turns[0]} onRetry={() => {}} />);
  await userEvent.click(screen.getByRole("button", { name: "Open pnpm test in Terminal" }));
  expect(usePanelStore.getState().forWorkspace("w1")).toMatchObject({
    tab: "terminal",
    open: true,
    terminal: "agent",
  });
});

it("a saved terminal that no longer exists falls back to a live one", async () => {
  useChatStore.setState({ chats: {} });
  usePanelStore.getState().setTerminal("w1", "dead-session");
  render(<TerminalTab workspaceId="w1" devCommand={null} />);
  expect(await screen.findByRole("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true");
  expect(backend.calls.some((c) => c.args.id === "dead-session")).toBe(false);
});

it("a terminal can be closed", async () => {
  handle("term_close", () => null);
  render(<TerminalTab workspaceId="w1" devCommand={null} />);
  await userEvent.click(await screen.findByRole("button", { name: "Close zsh" }));
  expect(backend.calls).toContainEqual({ cmd: "term_close", args: { id: "t1" } });
});
