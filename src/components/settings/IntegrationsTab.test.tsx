import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { backend, chatCmd, handleChat } from "../../test/backend";
import { IntegrationsTab } from "./IntegrationsTab";

const config = {
  root: "/Users/me/.agents",
  exists: true,
  skills: [
    { name: "helm-notes", path: "/Users/me/.agents/skills/helm-notes", source: "ClaudeLink" },
    { name: "research-plan", path: "/Users/me/.agents/skills/research-plan", source: "Forge" },
  ],
  agents: [{ name: "principal-architect", path: "/a.md", source: "ClaudeLink" }],
  commands: [{ name: "code-review", path: "/c.md", source: "ClaudeLink" }],
  agentsMd: { path: "/Users/me/.agents/AGENTS.md", imported: true },
};

it("lists ~/.agents skills, sub-agents and commands with how each is loaded", async () => {
  handleChat("agents_config", () => config);
  render(<IntegrationsTab />);
  const section = await screen.findByRole("region", { name: "Your agent config" });
  expect(within(section).getByText("/Users/me/.agents")).toBeInTheDocument();
  const helm = within(section).getByText("helm-notes").closest("li") as HTMLElement;
  expect(helm).toHaveTextContent("via ~/.claude");
  const research = within(section).getByText("research-plan").closest("li") as HTMLElement;
  expect(research).toHaveTextContent("loaded by Forge");
  expect(within(section).getByText("principal-architect")).toBeInTheDocument();
  expect(within(section).getByText("code-review")).toBeInTheDocument();
  expect(
    within(section).getByText(/AGENTS\.md.*imported by ~\/\.claude\/CLAUDE\.md/),
  ).toBeInTheDocument();
});

it("Reload restarts idle chats and refreshes the list", async () => {
  handleChat("agents_config", () => config);
  handleChat("agents_reload", () => ({
    ...config,
    skills: [...config.skills, { name: "brand-new", path: "/n", source: "Forge" }],
  }));
  render(<IntegrationsTab />);
  await screen.findByText("research-plan");
  await userEvent.click(screen.getByRole("button", { name: "Reload skills" }));
  expect(backend.calls.some((c) => c.cmd === chatCmd("agents_reload"))).toBe(true);
  expect(await screen.findByText("brand-new")).toBeInTheDocument();
});

it("explains when ~/.agents doesn't exist", async () => {
  handleChat("agents_config", () => ({
    ...config,
    exists: false,
    skills: [],
    agents: [],
    commands: [],
    agentsMd: null,
  }));
  render(<IntegrationsTab />);
  expect(await screen.findByText(/No ~\/\.agents folder/)).toBeInTheDocument();
});
