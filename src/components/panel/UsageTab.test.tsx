import { render, screen } from "@testing-library/react";
import { useChatStore } from "../../store/chat";
import { UsageTab } from "./UsageTab";

const usage = {
  inputTokens: 172_412,
  contextWindow: 1_000_000,
  requestInputTokens: 25_289_099,
  cacheReadTokens: 24_162_234,
  cacheWriteTokens: 1_088_575,
  outputTokens: 287_431,
  costUsd: 16.04719,
};

it("shows the context window and token usage", () => {
  useChatStore.setState({
    chats: {
      c1: {
        loaded: true,
        buffer: [],
        lastSeq: 0,
        turns: [{ status: "done", liveThinking: "", text: "", liveText: "", steps: [], usage }],
      },
    },
  });
  render(<UsageTab chatId="c1" />);
  expect(screen.getByText("17% used (83% left)")).toBeInTheDocument();
  expect(screen.getByText("172,412 / 1,000,000")).toBeInTheDocument();
  expect(screen.getByText("25,289,099")).toBeInTheDocument();
  expect(screen.getByText("24,162,234")).toBeInTheDocument();
  expect(screen.getByText("1,088,575")).toBeInTheDocument();
  expect(screen.getByText("287,431")).toBeInTheDocument();
  expect(screen.getByText("$16.0472")).toBeInTheDocument();
  expect(screen.getByRole("progressbar", { name: "Context window" })).toHaveAttribute(
    "value",
    "17",
  );
});

it("says so when there are no turns yet", () => {
  useChatStore.setState({ chats: {} });
  render(<UsageTab chatId="c1" />);
  expect(screen.getByText("No turns yet")).toBeInTheDocument();
});

describe("Compact conversation", () => {
  const setTurns = (status: "done" | "running") =>
    useChatStore.setState({
      chats: {
        c1: {
          loaded: true,
          buffer: [],
          lastSeq: 0,
          turns: [{ status, liveThinking: "", text: "", liveText: "", steps: [], usage }],
        },
      },
    });

  it("sends /compact to the chat's agent on its own model", async () => {
    const { handle, backend } = await import("../../test/backend");
    const { useWorkspacesStore } = await import("../../store/workspaces");
    const { chat } = await import("../../test/fixtures");
    const userEvent = (await import("@testing-library/user-event")).default;
    useWorkspacesStore.setState({
      chatsByWorkspace: { w1: [chat({ id: "c1", model: "m1", connection: "gw" })] },
    });
    handle("chat_send", () => null);
    setTurns("done");
    render(<UsageTab chatId="c1" />);
    await userEvent.click(screen.getByRole("button", { name: "Compact conversation" }));
    const sent = backend.calls.find((c) => c.cmd === "chat_send")?.args;
    expect(sent).toMatchObject({
      chatId: "c1",
      text: "/compact",
      options: { model: "m1", connection: "gw" },
    });
  });

  it("is disabled while the agent is working", () => {
    setTurns("running");
    render(<UsageTab chatId="c1" />);
    expect(screen.getByRole("button", { name: "Compact conversation" })).toBeDisabled();
  });
});
