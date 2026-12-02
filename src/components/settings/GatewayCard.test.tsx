import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useGatewayStore } from "../../store/gateway";
import { backend, handle } from "../../test/backend";
import { GatewayCard } from "./GatewayCard";

const reachable = {
  reachable: true,
  models: [
    { id: "claude-opus-5-5", displayName: "Claude Opus 5.5" },
    { id: "claude-sonnet-5-5", displayName: "Claude Sonnet 5.5" },
  ],
  error: null,
};

beforeEach(() => {
  useGatewayStore.setState({ url: null, status: null });
  handle("settings_get", () => null);
  handle("settings_set", () => null);
});

async function openSetup() {
  await userEvent.click(await screen.findByRole("button", { name: "Set up gateway" }));
  return screen.getByRole("textbox", { name: "Gateway address" });
}

it("starts with a Set up gateway button and an empty address", async () => {
  render(<GatewayCard />);
  const card = await screen.findByRole("region", { name: "AI gateway" });
  expect(within(card).queryByRole("textbox")).not.toBeInTheDocument();
  const box = await openSetup();
  expect(box).toHaveValue("");
  expect(box).toHaveAttribute("placeholder", "https://your-gateway.example.com");
  expect(screen.getByRole("button", { name: "Test" })).toBeDisabled();
});

it("a successful test shows the model count and saves the address", async () => {
  handle("gateway_check", () => reachable);
  render(<GatewayCard />);
  await userEvent.type(await openSetup(), "https://gw.example.com");
  await userEvent.click(screen.getByRole("button", { name: "Test" }));
  expect(await screen.findByText("Reachable · 2 Claude models")).toBeInTheDocument();
  expect(backend.calls.find((c) => c.cmd === "gateway_check")?.args).toEqual({
    url: "https://gw.example.com",
  });
  expect(backend.calls.find((c) => c.cmd === "settings_set")?.args).toEqual({
    key: "gateway.url",
    value: "https://gw.example.com",
  });
});

it("a failed test shows the error and saves nothing", async () => {
  handle("gateway_check", () => ({
    reachable: false,
    models: [],
    error: "Couldn't reach https://gw.example.com. Check your network or VPN and the address.",
  }));
  render(<GatewayCard />);
  await userEvent.type(await openSetup(), "https://gw.example.com");
  await userEvent.click(screen.getByRole("button", { name: "Test" }));
  expect(await screen.findByText(/Couldn't reach https:\/\/gw.example.com/)).toBeInTheDocument();
  expect(backend.calls.some((c) => c.cmd === "settings_set")).toBe(false);
});

it("a saved address is checked on load and can be disconnected", async () => {
  handle("settings_get", ({ key }) => (key === "gateway.url" ? "https://gw.example.com" : null));
  handle("gateway_check", () => reachable);
  render(<GatewayCard />);
  expect(await screen.findByText("Reachable · 2 Claude models")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Gateway address" })).toHaveValue(
    "https://gw.example.com",
  );
  await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  expect(backend.calls.filter((c) => c.cmd === "settings_set").at(-1)?.args).toEqual({
    key: "gateway.url",
    value: "",
  });
  expect(await screen.findByRole("button", { name: "Set up gateway" })).toBeInTheDocument();
});
