import { waitFor } from "@testing-library/react";
import { backend, handle } from "../test/backend";
import { useThemeStore } from "./theme";

it("falls back to dark when the shared theme file has no theme", async () => {
  handle("theme_get", () => null);
  await useThemeStore.getState().load();
  expect(useThemeStore.getState().themeId).toBe("dark");
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
});

it("loads the shared theme", async () => {
  handle("theme_get", () => "dracula");
  await useThemeStore.getState().load();
  expect(useThemeStore.getState().themeId).toBe("dracula");
});

it("ignores an unknown shared theme id", async () => {
  handle("theme_get", () => "not-a-theme");
  await useThemeStore.getState().load();
  expect(useThemeStore.getState().themeId).toBe("dark");
});

it("setTheme writes the shared file and applies the theme", async () => {
  handle("theme_set", () => null);
  await useThemeStore.getState().setTheme("nord");
  expect(backend.calls).toContainEqual({ cmd: "theme_set", args: { themeId: "nord" } });
  await waitFor(() => expect(document.documentElement.getAttribute("data-theme")).toBe("nord"));
});
