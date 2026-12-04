import { readFileSync } from "node:fs";
import { applyTerminalSettings, TERMINAL_SETTINGS_KEY } from "@jordanpapaleo/voltron-ui/terminal";

const css = (name: string) => document.documentElement.style.getPropertyValue(name);

afterEach(() => {
  localStorage.clear();
  document.documentElement.style.removeProperty("--font-mono");
  document.documentElement.style.removeProperty("--terminal-font-size");
});

it("applies the saved terminal settings before the app renders", () => {
  const main = readFileSync(`${process.cwd()}/src/main.tsx`, "utf8");
  const applyAt = main.indexOf("applyTerminalSettings();");
  expect(applyAt).toBeGreaterThanOrEqual(0);
  expect(applyAt).toBeLessThan(main.indexOf("createRoot"));
});

it("at boot, the saved font and size reach :root with no terminal or Settings loaded", () => {
  localStorage.setItem(TERMINAL_SETTINGS_KEY, JSON.stringify({ font: "Menlo", fontSize: 15 }));
  applyTerminalSettings();
  expect(css("--font-mono")).toBe('"Menlo", ui-monospace, monospace');
  expect(css("--terminal-font-size")).toBe("15px");
});

it("with nothing saved, the app's own mono font stays", () => {
  applyTerminalSettings();
  expect(css("--font-mono")).toBe("");
});
