import { getTypography, setTypography, TYPOGRAPHY_KEY } from "@jordanpapaleo/voltron-ui";
import {
  getTerminalSettings,
  setTerminalSettings,
  TERMINAL_SETTINGS_KEY,
} from "@jordanpapaleo/voltron-ui/terminal";
import { handle } from "../test/backend";
import { useSettingsStore } from "./settings";

describe("the old chat text size becomes the shared Typography font size, once", () => {
  it("is copied when Typography has nothing saved", async () => {
    handle("settings_get", ({ key }) => (key === "chatTextSize" ? "16" : null));
    await useSettingsStore.getState().load();
    expect(JSON.parse(localStorage.getItem(TYPOGRAPHY_KEY) ?? "null")).toEqual({ fontSize: 16 });
    expect(getTypography().fontSize).toBe(16);
    expect(document.documentElement.style.getPropertyValue("--vt-font-size")).toBe("16px");
  });

  it("is not copied again once the user changed Typography", async () => {
    handle("settings_get", ({ key }) => (key === "chatTextSize" ? "16" : null));
    await useSettingsStore.getState().load();
    setTypography({ fontSize: 20 });
    await useSettingsStore.getState().load();
    expect(getTypography().fontSize).toBe(20);
  });

  it("is not copied over a saved Typography, even an empty one (after Restore Defaults)", async () => {
    localStorage.setItem(TYPOGRAPHY_KEY, "{}");
    handle("settings_get", ({ key }) => (key === "chatTextSize" ? "16" : null));
    await useSettingsStore.getState().load();
    expect(localStorage.getItem(TYPOGRAPHY_KEY)).toBe("{}");
  });

  it("ignores a missing or bad old value", async () => {
    handle("settings_get", ({ key }) => (key === "chatTextSize" ? "abc" : null));
    await useSettingsStore.getState().load();
    expect(localStorage.getItem(TYPOGRAPHY_KEY)).toBeNull();
  });
});

describe("the terminal's font and size move to the Terminal tool's settings", () => {
  it("are copied from Forge's saved values once", async () => {
    const saved: Record<string, string> = { monoFont: "Menlo", terminalTextSize: "15" };
    handle("settings_get", ({ key }) => saved[key as string] ?? null);
    await useSettingsStore.getState().load();
    expect(getTerminalSettings()).toEqual({ font: "Menlo", fontSize: 15 });
    expect(document.documentElement.style.getPropertyValue("--terminal-font-size")).toBe("15px");
    expect(document.documentElement.style.getPropertyValue("--font-mono")).toContain("Menlo");
    // Changed in Settings › Terminal later: the next launch keeps that.
    setTerminalSettings({ fontSize: 11 });
    await useSettingsStore.getState().load();
    expect(getTerminalSettings()).toEqual({ font: "Menlo", fontSize: 11 });
  });

  it("with nothing saved, the terminal keeps Forge's defaults (JetBrains Mono, 13)", async () => {
    handle("settings_get", () => null);
    await useSettingsStore.getState().load();
    expect(JSON.parse(localStorage.getItem(TERMINAL_SETTINGS_KEY) ?? "null")).toEqual({
      font: "JetBrains Mono",
      fontSize: 13,
    });
  });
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
