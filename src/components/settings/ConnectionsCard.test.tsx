import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ConnectionView } from "../../bindings/ConnectionView";
import { useConnectionsStore } from "../../store/connections";
import { backend, handle } from "../../test/backend";
import { ConnectionsCard } from "./ConnectionsCard";

const listing = {
  reachable: true,
  models: [
    { id: "x-ai/grok-5", label: "xAI: Grok 5", contextWindow: 256000 },
    { id: "google/gemini-3-pro", label: "Google: Gemini 3 Pro", contextWindow: 1048576 },
    { id: "meta/llama-5", label: "Meta: Llama 5", contextWindow: null },
  ],
  error: null,
};

const saved = (
  over: Partial<ConnectionView["connection"]> = {},
  hasKey = true,
): ConnectionView => ({
  connection: {
    id: "or1",
    name: "OpenRouter",
    style: "anthropic",
    baseUrl: "https://openrouter.ai/api",
    signIn: "bearer",
    models: [{ id: "x-ai/grok-5", label: "xAI: Grok 5", contextWindow: 256000 }],
    preset: "openrouter",
    ...over,
  },
  hasKey,
});

beforeEach(() => {
  useConnectionsStore.setState({ views: [], checks: {}, loaded: false });
  handle("connections_list", () => []);
  handle("connection_test", () => listing);
});

async function addOpenRouter() {
  render(<ConnectionsCard />);
  await userEvent.click(await screen.findByRole("button", { name: "Add connection" }));
  await userEvent.click(screen.getByRole("button", { name: "Provider: Choose…" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "OpenRouter" }));
}

it("a preset fills in the name, address and sign-in", async () => {
  await addOpenRouter();
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("OpenRouter");
  expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue("https://openrouter.ai/api");
  expect(screen.getByRole("button", { name: "Sign-in: Bearer token" })).toBeInTheDocument();
  expect(screen.getByText(/Runs in Claude chats/)).toBeInTheDocument();
});

it("Test lists the endpoint's models and the filter narrows them", async () => {
  await addOpenRouter();
  await userEvent.type(screen.getByLabelText("API key"), "sk-or-1");
  await userEvent.click(screen.getByRole("button", { name: "Test" }));
  expect(await screen.findByText("Reachable · 3 models")).toBeInTheDocument();
  expect(backend.calls.find((c) => c.cmd === "connection_test")?.args.draft).toEqual({
    id: null,
    style: "anthropic",
    baseUrl: "https://openrouter.ai/api",
    signIn: "bearer",
    key: "sk-or-1",
  });
  await userEvent.type(screen.getByRole("textbox", { name: "Filter models" }), "gem");
  const list = screen.getByRole("group", { name: "Models to offer" });
  expect(within(list).getAllByRole("checkbox")).toHaveLength(1);
  expect(within(list).getByRole("checkbox", { name: "Google: Gemini 3 Pro" })).toBeInTheDocument();
});

it("Save sends the chosen models and the typed key", async () => {
  handle("connection_save", ({ connection }) => ({
    connection: { ...(connection as object), id: "new1" },
    hasKey: true,
  }));
  await addOpenRouter();
  await userEvent.type(screen.getByLabelText("API key"), "sk-or-1");
  await userEvent.click(screen.getByRole("button", { name: "Test" }));
  await userEvent.click(await screen.findByRole("checkbox", { name: "xAI: Grok 5" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  const call = backend.calls.find((c) => c.cmd === "connection_save");
  expect(call?.args).toEqual({
    connection: {
      id: "",
      name: "OpenRouter",
      style: "anthropic",
      baseUrl: "https://openrouter.ai/api",
      signIn: "bearer",
      models: [{ id: "x-ai/grok-5", label: "xAI: Grok 5", contextWindow: 256000 }],
      preset: "openrouter",
    },
    key: "sk-or-1",
  });
  expect(await screen.findByText("OpenRouter")).toBeInTheDocument();
});

it("a model ID can be added by hand with a context window", async () => {
  handle("connection_save", ({ connection }) => ({ connection, hasKey: false }));
  render(<ConnectionsCard />);
  await userEvent.click(await screen.findByRole("button", { name: "Add connection" }));
  await userEvent.click(screen.getByRole("button", { name: "Provider: Choose…" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "LM Studio" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Model ID" }), "qwen3-coder-30b");
  await userEvent.type(
    screen.getByRole("spinbutton", { name: "Context window (tokens)" }),
    "131072",
  );
  await userEvent.click(screen.getByRole("button", { name: "Add model" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  const call = backend.calls.find((c) => c.cmd === "connection_save");
  expect((call?.args.connection as { models: unknown }).models).toEqual([
    { id: "qwen3-coder-30b", label: "qwen3-coder-30b", contextWindow: 131072 },
  ]);
  expect(call?.args.key).toBeNull();
});

it("rows show the agent and status; a saved key is never shown", async () => {
  handle("connections_list", () => [saved()]);
  render(<ConnectionsCard />);
  const row = await screen.findByRole("listitem", { name: "OpenRouter" });
  expect(within(row).getByText("via Claude Code")).toBeInTheDocument();
  expect(await within(row).findByText("Reachable · 3 models")).toBeInTheDocument();
  await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
  const key = screen.getByLabelText("API key");
  expect(key).toHaveValue("");
  expect(key).toHaveAttribute("placeholder", "Saved in Keychain");
  expect(screen.getByRole("checkbox", { name: "xAI: Grok 5" })).toBeChecked();
});

it("an unreachable connection shows its error", async () => {
  handle("connections_list", () => [saved()]);
  handle("connection_test", () => ({ reachable: false, models: [], error: "Couldn't reach it." }));
  render(<ConnectionsCard />);
  expect(await screen.findByText("Couldn't reach it.")).toBeInTheDocument();
});

it("Delete asks first, then removes the connection", async () => {
  handle("connections_list", () => [saved()]);
  handle("connection_delete", () => null);
  render(<ConnectionsCard />);
  const row = await screen.findByRole("listitem", { name: "OpenRouter" });
  await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(backend.calls.some((c) => c.cmd === "connection_delete")).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "Delete OpenRouter" }));
  expect(backend.calls.find((c) => c.cmd === "connection_delete")?.args).toEqual({ id: "or1" });
  expect(screen.queryByRole("listitem", { name: "OpenRouter" })).not.toBeInTheDocument();
});
