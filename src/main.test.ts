import { readFileSync } from "node:fs";
import { applyTypography, TYPOGRAPHY_KEY } from "@jordanpapaleo/voltron-ui";
import { applyTerminalSettings, TERMINAL_SETTINGS_KEY } from "@jordanpapaleo/voltron-ui/terminal";

// Boot order, recorded through the calls main.tsx makes (not its source text).
const boot = vi.hoisted(() => ({ order: [] as string[], typographyArgs: [] as unknown[] }));

vi.mock("@jordanpapaleo/voltron-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@jordanpapaleo/voltron-ui")>();
  return {
    ...actual,
    applyTypography: (...args: Parameters<typeof actual.applyTypography>) => {
      boot.order.push("applyTypography");
      boot.typographyArgs.push(args[0]);
      return actual.applyTypography(...args);
    },
  };
});
vi.mock("@jordanpapaleo/voltron-ui/terminal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@jordanpapaleo/voltron-ui/terminal")>();
  return {
    ...actual,
    applyTerminalSettings: (...args: Parameters<typeof actual.applyTerminalSettings>) => {
      boot.order.push("applyTerminalSettings");
      return actual.applyTerminalSettings(...args);
    },
  };
});
vi.mock("react-dom/client", () => ({
  default: {
    createRoot: () => {
      boot.order.push("createRoot");
      return { render: () => boot.order.push("render") };
    },
  },
}));
vi.mock("./App", () => ({ default: () => null }));

const css = (name: string) => document.documentElement.style.getPropertyValue(name);

afterEach(() => {
  localStorage.clear();
  document.documentElement.style.removeProperty("--font-mono");
  document.documentElement.style.removeProperty("--terminal-font-size");
  document.documentElement.style.removeProperty("--vt-font-size");
  document.documentElement.style.removeProperty("--vt-line-height");
  document.documentElement.removeAttribute("data-vt-typography");
});

it("boot applies terminal settings and typography before createRoot", async () => {
  document.body.innerHTML = '<div id="root"></div>';
  boot.order.length = 0;
  boot.typographyArgs.length = 0;
  await import("./main");
  expect(boot.order).toEqual(["applyTerminalSettings", "applyTypography", "createRoot", "render"]);
  // Forge uses the library's Typography defaults (14px / 1.6 / system).
  expect(boot.typographyArgs).toEqual([undefined]);
  expect(css("--vt-font-size")).toBe("14px");
  expect(css("--vt-line-height")).toBe("1.6");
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

it("at boot, the library defaults reach :root so the chat looks as before", () => {
  applyTypography();
  expect(css("--vt-font-size")).toBe("14px");
  expect(css("--vt-line-height")).toBe("1.6");
  expect(document.documentElement).toHaveAttribute("data-vt-typography");
  expect(localStorage.getItem(TYPOGRAPHY_KEY)).toBeNull();
});

it("the chat's text size var follows the shared font size", () => {
  const styles = readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
  expect(styles).toMatch(/--chat-font-size:\s*var\(--vt-font-size,\s*14px\)/);
});
