import { readFileSync } from "node:fs";
import { applyTypography, TYPOGRAPHY_KEY } from "@jordanpapaleo/voltron-ui";
import { applyTerminalSettings, TERMINAL_SETTINGS_KEY } from "@jordanpapaleo/voltron-ui/terminal";
import { TYPOGRAPHY_DEFAULTS } from "./lib/typography";

const css = (name: string) => document.documentElement.style.getPropertyValue(name);

afterEach(() => {
  localStorage.clear();
  document.documentElement.style.removeProperty("--font-mono");
  document.documentElement.style.removeProperty("--terminal-font-size");
  document.documentElement.removeAttribute("data-vt-typography");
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

it("applies Typography before the app renders", () => {
  const main = readFileSync(`${process.cwd()}/src/main.tsx`, "utf8");
  const applyAt = main.indexOf("applyTypography({ defaults: TYPOGRAPHY_DEFAULTS });");
  expect(applyAt).toBeGreaterThanOrEqual(0);
  expect(applyAt).toBeLessThan(main.indexOf("createRoot"));
});

it("at boot, Forge's defaults reach :root so the chat looks as before", () => {
  applyTypography({ defaults: TYPOGRAPHY_DEFAULTS });
  expect(css("--vt-font-size")).toBe("14px");
  expect(css("--vt-line-height")).toBe("1.6");
  expect(document.documentElement).toHaveAttribute("data-vt-typography");
  expect(localStorage.getItem(TYPOGRAPHY_KEY)).toBeNull();
});

it("the chat's text size var follows the shared font size", () => {
  const styles = readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
  expect(styles).toMatch(/--chat-font-size:\s*var\(--vt-font-size,\s*14px\)/);
});
