import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useChatStore } from "../../store/chat";
import { usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { chat, workspace } from "../../test/fixtures";
import { ChatMenu } from "./ChatMenu";

const ask = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: (...a: unknown[]) => ask(...a),
  open: vi.fn(),
}));
const deleteChat = vi.fn(async () => {});

beforeEach(() => {
  useUIStore.getState().reset();
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  usePanelStore.setState({ byWorkspace: {} });
  useWorkspacesStore.setState({
    workspaces: [workspace()],
    chatsByWorkspace: { w1: [chat()] },
    deleteChat,
  });
  useChatStore.setState({
    chats: {
      c1: {
        loaded: true,
        buffer: [],
        lastSeq: 0,
        turns: [],
        session: {
          model: "claude-opus-5-5",
          skills: ["helm-notes", "judgement"],
          mcpServers: [{ name: "helm", status: "connected" }],
          runtimeVersion: "2.1.328",
          slashCommands: [],
        },
      },
    },
  });
});

it("lists the chat actions", async () => {
  render(<ChatMenu chatId="c1" />);
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
    "Rename",
    "Skills & MCP servers",
    "Usage & cost",
    "Open in VS Code",
    "Review with OpenAI…",
    "Delete chat…",
  ]);
});

it("an OpenAI chat offers a review by Claude", async () => {
  useWorkspacesStore.setState({ chatsByWorkspace: { w1: [chat({ runtime: "codex" })] } });
  render(<ChatMenu chatId="c1" />);
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  expect(screen.getByRole("menuitem", { name: "Review with Claude…" })).toBeInTheDocument();
});

it("Usage & cost opens the Usage tab", async () => {
  render(<ChatMenu chatId="c1" />);
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Usage & cost" }));
  expect(usePanelStore.getState().forWorkspace("w1")).toMatchObject({ tab: "usage", open: true });
});

it("Skills & MCP servers lists them", async () => {
  render(<ChatMenu chatId="c1" />);
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Skills & MCP servers" }));
  const dialog = screen.getByRole("dialog", { name: "Skills & MCP servers" });
  expect(dialog).toHaveTextContent("helm-notes");
  expect(dialog).toHaveTextContent("judgement");
  expect(dialog).toHaveTextContent("helm · connected");
});

it("Delete chat asks first", async () => {
  ask.mockResolvedValueOnce(true);
  render(<ChatMenu chatId="c1" />);
  await userEvent.click(screen.getByRole("button", { name: "Chat menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete chat…" }));
  await vi.waitFor(() => expect(deleteChat).toHaveBeenCalledWith("w1", "c1"));
});
