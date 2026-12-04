import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useThemeStore } from "../../store/theme";
import { useUIStore } from "../../store/ui";
import { handle } from "../../test/backend";
import { SettingsModal } from "./SettingsModal";

beforeEach(() => {
  useUIStore.getState().reset();
  useUIStore.getState().openSettings();
  handle("theme_set", () => null);
  handle("settings_set", () => null);
});

it("is a dialog titled Settings that closes with ×", async () => {
  render(<SettingsModal />);
  expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Close settings" }));
  expect(useUIStore.getState().settingsOpen).toBe(false);
});

it("has the common sections in the shared order, then Forge's, and arrow keys move between them", async () => {
  render(<SettingsModal />);
  const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
  expect(tabs).toEqual([
    "General",
    "Typography",
    "Themes",
    "Models",
    "Terminal",
    "Git",
    "Integrations",
  ]);
  await userEvent.click(screen.getByRole("tab", { name: "Typography" }));
  await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByRole("tab", { name: "Themes" })).toHaveAttribute("aria-selected", "true");
});

it("themes tab marks the selected theme and previews on click", async () => {
  useThemeStore.setState({ themeId: "dark" });
  render(<SettingsModal />);
  await userEvent.click(screen.getByRole("tab", { name: "Themes" }));
  expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
  await userEvent.click(screen.getByRole("radio", { name: "Nord" }));
  expect(useThemeStore.getState().themeId).toBe("nord");
  expect(document.documentElement.getAttribute("data-theme")).toBe("nord");
});

it("Typography is the shared section: font, size, line height, restore", async () => {
  render(<SettingsModal />);
  await userEvent.click(screen.getByRole("tab", { name: "Typography" }));
  expect(screen.getByRole("slider", { name: "Font size" })).toBeInTheDocument();
  expect(screen.getByRole("slider", { name: "Line height" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Restore Defaults" })).toBeInTheDocument();
  expect(screen.queryByRole("slider", { name: "Chat text size" })).not.toBeInTheDocument();
});
