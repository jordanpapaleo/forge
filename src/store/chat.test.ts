import { backend, handle } from "../test/backend";
import { useChatStore } from "./chat";

beforeEach(() => useChatStore.setState({ chats: {} }));

it("open loads stored events once and reduces them", async () => {
  handle("chat_events", () => [
    { seq: 1, at: "", event: { type: "userMessage", text: "hi", queued: false, attachments: [] } },
    { seq: 2, at: "", event: { type: "textDone", text: "hello" } },
  ]);
  await useChatStore.getState().open("c1");
  await useChatStore.getState().open("c1");
  expect(backend.calls.filter((c) => c.cmd === "chat_events")).toHaveLength(1);
  expect(useChatStore.getState().chats.c1.turns[0].text).toBe("hello");
});

it("live events apply in order and stale stored seqs are ignored", async () => {
  handle("chat_events", () => [
    { seq: 1, at: "", event: { type: "userMessage", text: "hi", queued: false, attachments: [] } },
  ]);
  await useChatStore.getState().open("c1");
  const { receive } = useChatStore.getState();
  receive("c1", {
    seq: 1,
    at: "",
    event: { type: "userMessage", text: "hi", queued: false, attachments: [] },
  });
  receive("c1", { seq: 0, at: "", event: { type: "textDelta", text: "he" } });
  receive("c1", { seq: 2, at: "", event: { type: "textDone", text: "hey" } });
  const turns = useChatStore.getState().chats.c1.turns;
  expect(turns).toHaveLength(1);
  expect(turns[0].text).toBe("hey");
});

it("records the session info from sessionStarted", async () => {
  handle("chat_events", () => []);
  await useChatStore.getState().open("c1");
  useChatStore.getState().receive("c1", {
    seq: 1,
    at: "",
    event: {
      type: "sessionStarted",
      runtimeSessionId: "s",
      model: "claude-opus-5-5",
      skills: ["a", "b"],
      mcpServers: [{ name: "helm", status: "connected" }],
      tools: [],
      runtimeVersion: "2.1.328",
      slashCommands: [],
    },
  });
  expect(useChatStore.getState().chats.c1.session?.skills).toEqual(["a", "b"]);
});

it("send passes text, attachments and options", async () => {
  handle("chat_send", () => null);
  const options = { model: null, mode: "agent", connection: null } as const;
  await useChatStore.getState().send("c1", "go", [], options);
  expect(backend.calls).toContainEqual({
    cmd: "chat_send",
    args: { chatId: "c1", text: "go", attachments: [], options },
  });
});

const msg = (seq: number, text: string) => ({
  seq,
  at: "",
  event: { type: "textDone" as const, text },
});

it("history still loads when live events arrived before the chat was opened", async () => {
  useChatStore.getState().receive("c9", msg(3, "live"));
  handle("chat_events", () => [
    { seq: 1, at: "", event: { type: "userMessage", text: "hi", queued: false, attachments: [] } },
    msg(2, "stored"),
  ]);
  await useChatStore.getState().open("c9");
  const turns = useChatStore.getState().chats.c9.turns;
  expect(turns).toHaveLength(1);
  expect(turns[0].text).toBe("stored\n\nlive");
});

it("events that arrive while loading are applied once", async () => {
  let release: (v: unknown) => void = () => {};
  handle(
    "chat_events",
    () =>
      new Promise((r) => {
        release = r;
      }),
  );
  const opening = useChatStore.getState().open("c8");
  await vi.waitFor(() => expect(backend.calls.some((c) => c.cmd === "chat_events")).toBe(true));
  useChatStore.getState().receive("c8", msg(2, "two"));
  useChatStore.getState().receive("c8", msg(3, "three"));
  release([
    { seq: 1, at: "", event: { type: "userMessage", text: "hi", queued: false, attachments: [] } },
    msg(2, "two"),
  ]);
  await opening;
  expect(useChatStore.getState().chats.c8.turns[0].text).toBe("two\n\nthree");
});

it("a finished turn refreshes its workspace's panel queries", async () => {
  const { useWorkspacesStore } = await import("./workspaces");
  const { chat } = await import("../test/fixtures");
  const scoped = await import("../lib/scoped-query");
  const spy = vi.spyOn(scoped, "emitRefresh");
  useWorkspacesStore.setState({ chatsByWorkspace: { w1: [chat({ id: "c5" })] } });
  handle("chat_events", () => []);
  await useChatStore.getState().open("c5");
  useChatStore.getState().receive("c5", {
    seq: 1,
    at: "",
    event: {
      type: "turnFinished",
      inputTokens: 1,
      outputTokens: 1,
      contextWindow: 10,
      costUsd: 0,
      stopped: false,
      requestInputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
  });
  expect(spy).toHaveBeenCalledWith("w1");
});

it("a finished forge to-do tool step refreshes its workspace at once", async () => {
  const { onRefresh } = await import("../lib/scoped-query");
  const { useWorkspacesStore } = await import("./workspaces");
  const { chat } = await import("../test/fixtures");
  useWorkspacesStore.setState({ chatsByWorkspace: { w1: [chat({ id: "c1" })] } });
  const seen: string[] = [];
  const off = onRefresh((id) => seen.push(id));
  const at = "";
  const receive = useChatStore.getState().receive;
  receive("c1", {
    seq: 1,
    at,
    event: { type: "userMessage", text: "go", queued: false, attachments: [] },
  });
  receive("c1", {
    seq: 2,
    at,
    event: { type: "stepStarted", stepId: "s1", kind: "Tool", target: "", toolName: "Bash" },
  });
  receive("c1", {
    seq: 3,
    at,
    event: {
      type: "stepFinished",
      stepId: "s1",
      status: "Done",
      linesAdded: 0,
      linesRemoved: 0,
      outputExcerpt: "",
    },
  });
  expect(seen).toEqual([]);
  receive("c1", {
    seq: 4,
    at,
    event: {
      type: "stepStarted",
      stepId: "s2",
      kind: "Tool",
      target: "",
      toolName: "mcp__forge__add_todo",
    },
  });
  receive("c1", {
    seq: 5,
    at,
    event: {
      type: "stepFinished",
      stepId: "s2",
      status: "Done",
      linesAdded: 0,
      linesRemoved: 0,
      outputExcerpt: "",
    },
  });
  expect(seen).toEqual(["w1"]);
  off();
});
