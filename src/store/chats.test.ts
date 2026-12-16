import { onRefresh } from "../lib/scoped-query";
import { emit } from "../test/backend";
import { chat, prChat, seedChats, stored, turnDone } from "../test/fixtures";
import { findChat, listenToChats, prOf, prToExtra, setChatPr } from "./chats";

const chatEvent = (chatId: string, event: ReturnType<typeof stored>) =>
  emit("voltron-chat://event", { chatId, event });

function refreshes() {
  const seen: string[] = [];
  const off = onRefresh((id) => seen.push(id));
  return { seen, off };
}

it("a finished turn refreshes its workspace's panel queries", async () => {
  await listenToChats();
  seedChats(chat({ id: "c5", scope: "w1" }));
  const { seen, off } = refreshes();
  chatEvent("c5", turnDone(1));
  expect(seen).toEqual(["w1"]);
  off();
});

it("a finished Forge To do tool step refreshes its workspace at once; other tools wait", async () => {
  await listenToChats();
  seedChats(chat({ id: "c1", scope: "w1" }));
  const { seen, off } = refreshes();
  const step = (seq: number, stepId: string, toolName: string) => [
    stored(seq, { type: "stepStarted", stepId, kind: "Tool", target: "", toolName }),
    stored(seq + 1, {
      type: "stepFinished",
      stepId,
      status: "Done",
      linesAdded: 0,
      linesRemoved: 0,
      outputExcerpt: "",
    }),
  ];
  for (const e of step(1, "s1", "Bash")) chatEvent("c1", e);
  expect(seen).toEqual([]);
  for (const e of step(3, "s2", "mcp__forge__add_todo")) chatEvent("c1", e);
  expect(seen).toEqual(["w1"]);
  off();
});

it("an engine update reaches a chat the store hasn't opened (the left nav's rows)", async () => {
  await listenToChats();
  seedChats(chat({ id: "c1", title: "Old" }));
  emit("voltron-chat://updated", { chat: chat({ id: "c1", title: "Renamed by the agent" }) });
  expect(findChat("c1")?.title).toBe("Renamed by the agent");
  emit("voltron-chat://updated", { chat: chat({ id: "c9", title: "Made elsewhere" }) });
  expect(findChat("c9")?.title).toBe("Made elsewhere");
});

it("a chat's PR lives in its extra; linking one keeps the other keys", async () => {
  const { handleChat, callsOf, chatCmd } = await import("../test/backend");
  expect(prOf(chat())).toBeNull();
  const linked = prChat({ prNumber: 7, prUrl: "u", prState: "Open" });
  expect(prOf(linked)).toEqual({ number: 7, url: "u", state: "Open" });
  const c = chat({ extra: { other: 1 } });
  seedChats(c);
  handleChat("chat_set_extra", ({ extra }) => ({ ...c, extra }));
  await setChatPr(c, { number: 8, url: "v", state: "Draft" });
  expect(callsOf(chatCmd("chat_set_extra"))[0]?.args).toEqual({
    id: "c1",
    extra: { other: 1, prNumber: 8, prUrl: "v", prState: "Draft" },
  });
  expect(prOf(findChat("c1"))).toEqual({ number: 8, url: "v", state: "Draft" });
});

it("prOf rejects unknown prState", () => {
  // Persisted metadata is untrusted: a state that isn't a PrState reads as unknown.
  expect(prOf(prChat({ prNumber: 7, prUrl: "u", prState: "Reopened" }))?.state).toBeNull();
  expect(prOf(chat({ extra: { prNumber: 7, prState: 3 } }))?.state).toBeNull();
  for (const state of ["Open", "Draft", "Merged", "Closed"]) {
    expect(prOf(prChat({ prNumber: 7, prUrl: "u", prState: state }))?.state).toBe(state);
  }
});

it("prToExtra round-trips through prOf and keeps the other keys", () => {
  const pr = { number: 9, url: "https://x/pull/9", state: "Merged" as const };
  const extra = prToExtra({ review: true }, pr);
  expect(extra).toEqual({
    review: true,
    prNumber: 9,
    prUrl: "https://x/pull/9",
    prState: "Merged",
  });
  expect(prOf(chat({ extra }))).toEqual(pr);
  expect(prToExtra(null, { ...pr, url: null, state: null })).toEqual({
    prNumber: 9,
    prUrl: null,
    prState: null,
  });
});

it("PR_STATES lists every PrState (checked at compile time too)", async () => {
  const { PR_STATES } = await import("./chats");
  expect([...PR_STATES].sort()).toEqual(["Closed", "Draft", "Merged", "Open"]);
});
