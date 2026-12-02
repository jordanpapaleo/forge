import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCodexStore } from "../../store/codex";
import { useConnectionsStore } from "../../store/connections";
import { useSettingsStore } from "../../store/settings";
import { backend, handle } from "../../test/backend";
import { ModelsTab } from "./ModelsTab";

const codexSignedIn = {
  installed: true,
  version: "0.169.0",
  signedIn: true,
  plan: "plus",
  models: [
    { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true },
    { id: "gpt-6.2-astra", label: "GPT-6.2-Astra", isDefault: false },
  ],
};

beforeEach(() => {
  useCodexStore.setState({ status: null, signingIn: false });
  handle("codex_status", () => codexSignedIn);
  handle("settings_get", () => null);
  handle("connections_list", () => []);
  useConnectionsStore.setState({ views: [], checks: {}, loaded: false });
  useSettingsStore.setState({ defaultModel: "claude-code||" });
});

const base = {
  installed: true,
  path: "/opt/homebrew/bin/claude",
  version: "2.1.328",
  loggedIn: true,
  authMethod: "claude.ai",
  email: "me@example.com",
  plan: "pro",
  loginExpiresAt: null,
};

it("shows a signed-in subscription with plan, account, version and path", async () => {
  handle("claude_status", () => base);
  render(<ModelsTab />);
  expect(await screen.findByText(/Signed in · Pro plan · me@example.com/)).toBeInTheDocument();
  expect(screen.getByText(/2\.1\.328/)).toBeInTheDocument();
  expect(screen.getByText(/\/opt\/homebrew\/bin\/claude/)).toBeInTheDocument();
  const claude = screen.getByRole("region", { name: "Claude Code" });
  expect(within(claude).getByText(/never sees your token/)).toBeInTheDocument();
});

it("explains how to sign in when signed out", async () => {
  handle("claude_status", () => ({ ...base, loggedIn: false, email: null, plan: null }));
  render(<ModelsTab />);
  expect(await screen.findByText("Not signed in")).toBeInTheDocument();
  expect(screen.getByText("claude auth login")).toBeInTheDocument();
});

it("explains how to install when missing", async () => {
  handle("claude_status", () => ({
    ...base,
    installed: false,
    loggedIn: false,
    path: null,
    version: null,
  }));
  render(<ModelsTab />);
  expect(await screen.findByText("Claude Code not found")).toBeInTheDocument();
});

it("Recheck runs the check again", async () => {
  handle("claude_status", () => base);
  render(<ModelsTab />);
  const claude = await screen.findByRole("region", { name: "Claude Code" });
  await within(claude).findByText(/Signed in/);
  await userEvent.click(within(claude).getByRole("button", { name: "Recheck" }));
  await vi.waitFor(() =>
    expect(backend.calls.filter((c) => c.cmd === "claude_status")).toHaveLength(2),
  );
});

describe("OpenAI (Codex)", () => {
  beforeEach(() => handle("claude_status", () => base));

  it("shows a signed-in ChatGPT plan, version and model count", async () => {
    render(<ModelsTab />);
    const card = await screen.findByRole("region", { name: "OpenAI (Codex)" });
    expect(await within(card).findByText("Signed in · Plus plan")).toBeInTheDocument();
    expect(within(card).getByText(/0\.169\.0 · 2 models/)).toBeInTheDocument();
  });

  it("explains how to install Codex when it's missing", async () => {
    handle("codex_status", () => ({
      installed: false,
      version: null,
      signedIn: false,
      plan: null,
      models: [],
    }));
    render(<ModelsTab />);
    const card = await screen.findByRole("region", { name: "OpenAI (Codex)" });
    expect(await within(card).findByText("brew install codex")).toBeInTheDocument();
  });

  it("signs in with ChatGPT and shows the result", async () => {
    handle("codex_status", () => ({ ...codexSignedIn, signedIn: false, plan: null, models: [] }));
    handle("codex_sign_in", () => codexSignedIn);
    render(<ModelsTab />);
    const card = await screen.findByRole("region", { name: "OpenAI (Codex)" });
    await userEvent.click(
      await within(card).findByRole("button", { name: "Sign in with ChatGPT" }),
    );
    expect(backend.calls.some((c) => c.cmd === "codex_sign_in")).toBe(true);
    expect(await within(card).findByText("Signed in · Plus plan")).toBeInTheDocument();
  });

  it("while signing in, shows the sign-in link and can cancel", async () => {
    handle("codex_status", () => ({ ...codexSignedIn, signedIn: false, plan: null, models: [] }));
    let finish: (v: unknown) => void = () => {};
    handle("codex_sign_in", () => new Promise((r) => (finish = r)));
    handle("codex_sign_in_url", () => "https://auth.openai.com/oauth/authorize?x=1");
    handle("codex_sign_in_cancel", () => {
      finish(Promise.reject("Sign-in cancelled."));
      return null;
    });
    render(<ModelsTab />);
    const card = await screen.findByRole("region", { name: "OpenAI (Codex)" });
    await userEvent.click(
      await within(card).findByRole("button", { name: "Sign in with ChatGPT" }),
    );
    const link = await within(card).findByRole("link", { name: "Open the sign-in page" });
    expect(link).toHaveAttribute("href", "https://auth.openai.com/oauth/authorize?x=1");
    await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(backend.calls.some((c) => c.cmd === "codex_sign_in_cancel")).toBe(true);
    expect(await within(card).findByRole("button", { name: "Sign in with ChatGPT" })).toBeEnabled();
  });

  it("Recheck asks Codex again, bypassing the cache", async () => {
    render(<ModelsTab />);
    const card = await screen.findByRole("region", { name: "OpenAI (Codex)" });
    await within(card).findByText("Signed in · Plus plan");
    await userEvent.click(within(card).getByRole("button", { name: "Recheck" }));
    await vi.waitFor(() =>
      expect(backend.calls.filter((c) => c.cmd === "codex_status").length).toBe(2),
    );
  });
});

it("sets the model new chats use", async () => {
  handle("claude_status", () => base);
  handle("settings_set", () => null);
  render(<ModelsTab />);
  await userEvent.click(
    await screen.findByRole("button", { name: "New chats use: Default model" }),
  );
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Claude Sonnet 5.5" }));
  expect(backend.calls).toContainEqual({
    cmd: "settings_set",
    args: { key: "defaultModel", value: "claude-code|claude-sonnet-5-5|" },
  });
  expect(
    screen.getByRole("button", { name: "New chats use: Claude Sonnet 5.5" }),
  ).toBeInTheDocument();
});
