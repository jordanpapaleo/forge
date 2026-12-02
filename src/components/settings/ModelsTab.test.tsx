import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { backend, handle } from "../../test/backend";
import { ModelsTab } from "./ModelsTab";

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
  expect(screen.getByText(/never sees your token/)).toBeInTheDocument();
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
  await screen.findByText(/Signed in/);
  await userEvent.click(screen.getByRole("button", { name: "Recheck" }));
  await vi.waitFor(() =>
    expect(backend.calls.filter((c) => c.cmd === "claude_status")).toHaveLength(2),
  );
});
