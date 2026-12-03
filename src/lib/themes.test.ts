import { applyTheme, injectThemeStyles, THEMES } from "./themes";

it("ships Helm's 15 themes", () => {
  expect(THEMES.map((t) => t.id)).toEqual([
    "light",
    "dark",
    "cyberpunk",
    "synthwave",
    "lofi",
    "cmyk",
    "garden",
    "nord",
    "dracula",
    "abyss",
    "corporate",
    "retro",
    "dim",
    "sunset",
    "winter",
  ]);
});

it("derives muted at 64% and border at 10% of base-content", () => {
  injectThemeStyles();
  const css = document.getElementById("voltron-themes")?.textContent ?? "";
  expect(css).toContain(
    "--color-muted: color-mix(in oklch, var(--color-base-content) 64%, transparent)",
  );
  expect(css).toContain(
    "--color-border: color-mix(in oklch, var(--color-base-content) 10%, transparent)",
  );
});

it("applyTheme sets data-theme on the root element", () => {
  applyTheme(THEMES[7]);
  expect(document.documentElement.getAttribute("data-theme")).toBe("nord");
});
