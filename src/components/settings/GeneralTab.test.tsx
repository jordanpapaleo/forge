import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RELEASES_LATEST_API_URL } from "../../lib/updater-manifest.mjs";
import { useUIStore } from "../../store/ui";
import { onCheckForUpdatesMenu, useUpdatesStore } from "../../store/updates";
import { backend, handle } from "../../test/backend";
import { GeneralTab } from "./GeneralTab";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.1.0" }));
const updater = vi.hoisted(() => ({ check: vi.fn(async () => null) }));
vi.mock("@tauri-apps/plugin-updater", () => updater);
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn(async () => {}) }));

const release = (tag: string) => ({
  status: 200,
  body: JSON.stringify({
    tag_name: tag,
    html_url: `https://github.com/jordanpapaleo/forge/releases/tag/${tag}`,
  }),
});

beforeEach(() => {
  useUpdatesStore.getState().reset();
  useUIStore.getState().reset();
});

it("shows the app version", async () => {
  render(<GeneralTab />);
  expect(await screen.findByText("Forge 0.1.0")).toBeInTheDocument();
});

it("says you're up to date when the latest release is this version", async () => {
  handle("fetch_update_document", ({ url }) => {
    expect(url).toBe(RELEASES_LATEST_API_URL);
    return release("v0.1.0");
  });
  render(<GeneralTab />);
  await userEvent.click(screen.getByRole("button", { name: "Check for Updates" }));
  expect(await screen.findByText("You're up to date (v0.1.0).")).toBeInTheDocument();
});

it("shows a clear message when GitHub can't be reached", async () => {
  handle("fetch_update_document", () => {
    throw "Could not reach GitHub to check for updates.";
  });
  render(<GeneralTab />);
  await userEvent.click(screen.getByRole("button", { name: "Check for Updates" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not reach GitHub to check for updates. Check your network connection.",
  );
});

it("explains a newer release without an updater manifest", async () => {
  handle("fetch_update_document", ({ url }) =>
    url === RELEASES_LATEST_API_URL ? release("v0.2.0") : { status: 404, body: "Not Found" },
  );
  render(<GeneralTab />);
  await userEvent.click(screen.getByRole("button", { name: "Check for Updates" }));
  await userEvent.click(await screen.findByRole("button", { name: "Install and Relaunch" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("GitHub returned 404");
});

it("disables the button while a check runs", async () => {
  let finish: (v: unknown) => void = () => {};
  handle("fetch_update_document", () => new Promise((r) => (finish = r)));
  render(<GeneralTab />);
  await userEvent.click(screen.getByRole("button", { name: "Check for Updates" }));
  expect(screen.getByRole("button", { name: "Checking…" })).toBeDisabled();
  finish(release("v0.1.0"));
  expect(await screen.findByText("You're up to date (v0.1.0).")).toBeInTheDocument();
});

it("the app menu item opens Settings › General and starts a check", async () => {
  handle("fetch_update_document", () => release("v0.1.0"));
  await onCheckForUpdatesMenu();
  expect(useUIStore.getState().settingsOpen).toBe(true);
  expect(useUIStore.getState().settingsTab).toBe("general");
  expect(useUpdatesStore.getState().result).toEqual({
    status: "up-to-date",
    current: "0.1.0",
    latest: "0.1.0",
  });
});

it("asks before installing a newer release (installing quits running agents)", async () => {
  handle("fetch_update_document", ({ url }) =>
    url === RELEASES_LATEST_API_URL
      ? release("v0.2.0")
      : { status: 200, body: JSON.stringify({ version: "0.2.0" }) },
  );
  render(<GeneralTab />);
  await userEvent.click(screen.getByRole("button", { name: "Check for Updates" }));
  expect(
    await screen.findByText(
      "Forge v0.2.0 is available. Installing quits running agents and terminals.",
    ),
  ).toBeInTheDocument();
  expect(updater.check).not.toHaveBeenCalled();
  expect(backend.calls.map((c) => c.args.url)).toEqual([RELEASES_LATEST_API_URL]);

  await userEvent.click(screen.getByRole("button", { name: "Install and Relaunch" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "the updater did not offer a newer signed release",
  );
  expect(updater.check).toHaveBeenCalledTimes(1);
});

it("Run first-run setup again opens setup and closes Settings", async () => {
  useUIStore.getState().openSettings("general");
  render(<GeneralTab />);
  await userEvent.click(screen.getByRole("button", { name: "Run first-run setup again" }));
  expect(useUIStore.getState().setupOpen).toBe(true);
  expect(useUIStore.getState().settingsOpen).toBe(false);
});
