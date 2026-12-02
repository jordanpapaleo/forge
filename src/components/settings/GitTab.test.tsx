import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { backend, handle } from "../../test/backend";
import { unsigned, workspace } from "../../test/fixtures";
import { GitTab } from "./GitTab";

const onePassword = {
  enabled: true,
  format: "Ssh",
  program: "/Applications/1Password.app/Contents/MacOS/op-ssh-sign",
  keyConfigured: true,
  onePassword: true,
};

beforeEach(() => {
  useUIStore.getState().reset();
  useUIStore.getState().navigate({ view: "workspace", workspaceId: "w1" });
  useWorkspacesStore.setState({ workspaces: [workspace()] });
  handle("git_changes", () => [
    {
      folderId: "f1",
      name: "reno-fitness-lab",
      path: "/code/reno-fitness-lab",
      signing: onePassword,
      changes: { isRepo: true, branch: "main", ahead: 0, files: [] },
    },
    {
      folderId: "f2",
      name: "rfl-infra",
      path: "/code/rfl-infra",
      signing: unsigned,
      changes: { isRepo: true, branch: "main", ahead: 0, files: [] },
    },
  ]);
  handle("gh_status", ({ folderId }) =>
    folderId === "f1"
      ? {
          installed: true,
          host: "github.com",
          loggedIn: true,
          repo: "o/r",
          reason: null,
          knownHost: true,
        }
      : {
          installed: true,
          host: "ghe.corp.com",
          loggedIn: false,
          repo: "t/infra",
          reason: null,
          knownHost: true,
        },
  );
});

it("shows signing and GitHub sign-in per folder", async () => {
  render(<GitTab />);
  const app = await screen.findByRole("region", { name: "reno-fitness-lab" });
  expect(await within(app).findByText("Signed · 1Password")).toBeInTheDocument();
  expect(await within(app).findByText("Signed in to github.com")).toBeInTheDocument();
  const infra = screen.getByRole("region", { name: "rfl-infra" });
  expect(await within(infra).findByText("Unsigned")).toBeInTheDocument();
  expect(await within(infra).findByText("Not signed in to ghe.corp.com")).toBeInTheDocument();
});

it("Sign in starts gh sign-in for that host", async () => {
  handle("gh_sign_in", () => ({
    id: "t1",
    workspaceId: "w1",
    title: "gh",
    kind: "Dev",
    cwd: "/",
    running: true,
    pid: 1,
  }));
  render(<GitTab />);
  const infra = await screen.findByRole("region", { name: "rfl-infra" });
  await userEvent.click(await within(infra).findByRole("button", { name: "Sign in" }));
  expect(backend.calls).toContainEqual({
    cmd: "gh_sign_in",
    args: { workspaceId: "w1", host: "ghe.corp.com" },
  });
});

it("explains 1Password signing when a folder is unsigned", async () => {
  render(<GitTab />);
  expect(await screen.findByText(/Sign Git commits/)).toBeInTheDocument();
});

it("asks for a workspace on Home", async () => {
  useUIStore.getState().reset();
  render(<GitTab />);
  expect(screen.getByText(/Open a workspace/)).toBeInTheDocument();
});

it("doesn't promise the agent's own commits are signed in sandboxed workspaces", async () => {
  render(<GitTab />);
  expect(await screen.findByText(/read-only folders/)).toBeInTheDocument();
});
