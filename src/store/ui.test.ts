import { useUIStore } from "./ui";

const chatA = { view: "chat", workspaceId: "w1", chatId: "a" } as const;
const chatB = { view: "chat", workspaceId: "w1", chatId: "b" } as const;

beforeEach(() => useUIStore.getState().reset());

it("starts with nowhere to go back or forward", () => {
  const s = useUIStore.getState();
  expect(s.canGoBack()).toBe(false);
  expect(s.canGoForward()).toBe(false);
});

it("navigate pushes history; back and forward move through it", () => {
  const s = useUIStore.getState();
  s.navigate(chatA);
  s.navigate(chatB);
  expect(useUIStore.getState().current()).toEqual(chatB);
  useUIStore.getState().goBack();
  expect(useUIStore.getState().current()).toEqual(chatA);
  expect(useUIStore.getState().canGoForward()).toBe(true);
  useUIStore.getState().goForward();
  expect(useUIStore.getState().current()).toEqual(chatB);
});

it("navigating to the current entry does not duplicate it", () => {
  const s = useUIStore.getState();
  s.navigate(chatA);
  s.navigate(chatA);
  useUIStore.getState().goBack();
  expect(useUIStore.getState().current()).toEqual({ view: "home" });
});

it("navigating after going back drops the forward entries", () => {
  const s = useUIStore.getState();
  s.navigate(chatA);
  s.navigate(chatB);
  useUIStore.getState().goBack();
  useUIStore.getState().navigate({ view: "workspace", workspaceId: "w2" });
  expect(useUIStore.getState().canGoForward()).toBe(false);
});
