import { render, screen } from "@testing-library/react";
import { chat, loadChat, turnDone, userMsg } from "../../test/fixtures";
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

it("shows the context window and token usage", async () => {
  await loadChat(chat(), [userMsg("go", 1), turnDone(2, usage)]);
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
  render(<UsageTab chatId="c1" />);
  expect(screen.getByText("No turns yet")).toBeInTheDocument();
});

describe("Compact conversation", () => {
  const setTurns = (status: "done" | "running", c = chat()) =>
    loadChat(
      c,
      status === "done"
        ? [userMsg("go", 1), turnDone(2, usage)]
        : [userMsg("go", 1), turnDone(2, usage), userMsg("more", 3)],
    );

  it("sends /compact to the chat's agent on its own model", async () => {
    const { handleChat, callsOf, chatCmd } = await import("../../test/backend");
    const userEvent = (await import("@testing-library/user-event")).default;
    handleChat("chat_send", () => null);
    await setTurns("done", chat({ id: "c1", model: "m1", connection: "gw" }));
    render(<UsageTab chatId="c1" />);
    await userEvent.click(screen.getByRole("button", { name: "Compact conversation" }));
    expect(callsOf(chatCmd("chat_send"))[0]?.args).toMatchObject({
      id: "c1",
      text: "/compact",
      opts: { model: "m1", connection: "gw" },
    });
  });

  it("is disabled while the agent is working", async () => {
    await setTurns("running");
    render(<UsageTab chatId="c1" />);
    expect(screen.getByRole("button", { name: "Compact conversation" })).toBeDisabled();
  });
});
