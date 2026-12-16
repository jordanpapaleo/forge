import { act, renderHook } from "@testing-library/react";
import { chatStore } from "../store/chats";
import { chat, editStep, loadChat, stored, userMsg } from "../test/fixtures";
import { useChatTouchedPaths } from "./useChatTouchedPaths";

const text = (seq: number, delta: string) => stored(seq, { type: "textDelta", text: delta });

it("useChatTouchedPaths returns the same Set across textDelta events", async () => {
  await loadChat(chat(), [userMsg("go", 1), ...editStep(2, "/code/app.ts")]);
  let renders = 0;
  const { result } = renderHook(() => {
    renders += 1;
    return useChatTouchedPaths("c1");
  });
  const first = result.current;
  expect([...first]).toEqual(["/code/app.ts"]);
  const rendersBefore = renders;
  act(() => {
    chatStore().receive("c1", text(4, "Working"));
    chatStore().receive("c1", text(5, " on it"));
  });
  // Same Set, and the text-only events didn't even re-render the caller.
  expect(result.current).toBe(first);
  expect(renders).toBe(rendersBefore);

  // A new edit target gives a new Set.
  act(() => {
    for (const e of editStep(6, "/code/new.ts")) chatStore().receive("c1", e);
  });
  expect(result.current).not.toBe(first);
  expect([...result.current]).toEqual(["/code/app.ts", "/code/new.ts"]);
});

it("is empty without a chat", () => {
  const { result } = renderHook(() => useChatTouchedPaths(null));
  expect(result.current.size).toBe(0);
});
