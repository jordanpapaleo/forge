import { backend, handle } from "../test/backend";
import { useSettingsStore } from "./settings";

beforeEach(() =>
  useSettingsStore.setState({ chatTextSize: 14, monoFont: "JetBrains Mono", terminalTextSize: 13 }),
);

it("load reads saved values and ignores bad ones", async () => {
  const saved: Record<string, string> = { chatTextSize: "16", terminalTextSize: "abc" };
  handle("settings_get", ({ key }) => saved[key as string] ?? null);
  await useSettingsStore.getState().load();
  expect(useSettingsStore.getState().chatTextSize).toBe(16);
  expect(useSettingsStore.getState().terminalTextSize).toBe(13);
});

it("chat text size clamps to 12–18 and is saved", async () => {
  handle("settings_set", () => null);
  await useSettingsStore.getState().setChatTextSize(30);
  expect(useSettingsStore.getState().chatTextSize).toBe(18);
  await useSettingsStore.getState().setChatTextSize(2);
  expect(useSettingsStore.getState().chatTextSize).toBe(12);
  expect(backend.calls.at(-1)).toEqual({
    cmd: "settings_set",
    args: { key: "chatTextSize", value: "12" },
  });
});

it("applies the chat size as a CSS variable", async () => {
  handle("settings_set", () => null);
  await useSettingsStore.getState().setChatTextSize(15);
  expect(document.documentElement.style.getPropertyValue("--chat-font-size")).toBe("15px");
});

it("the default model loads, and a pre-v0.3 defaultRuntime=codex maps to OpenAI's default", async () => {
  handle("settings_get", ({ key }) => (key === "defaultModel" ? "claude-code|m1|gw" : null));
  await useSettingsStore.getState().load();
  expect(useSettingsStore.getState().defaultModel).toBe("claude-code|m1|gw");
  handle("settings_get", ({ key }) => (key === "defaultRuntime" ? "codex" : null));
  await useSettingsStore.getState().load();
  expect(useSettingsStore.getState().defaultModel).toBe("codex||");
  handle("settings_get", () => null);
  await useSettingsStore.getState().load();
  expect(useSettingsStore.getState().defaultModel).toBe("claude-code||");
});
