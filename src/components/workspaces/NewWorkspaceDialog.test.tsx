import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useToastStore } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { handle } from "../../test/backend";
import { NewWorkspaceDialog } from "./NewWorkspaceDialog";

const pick = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: (...args: unknown[]) => pick(...args) }));

const createWorkspace = vi.fn();

beforeEach(() => {
  handle("connections_list", () => []);
  handle("codex_status", () => ({
    installed: false,
    version: null,
    signedIn: false,
    plan: null,
    models: [],
  }));
  pick.mockReset();
  createWorkspace.mockReset();
  useUIStore.getState().reset();
  useUIStore.getState().setNewWorkspaceOpen(true);
  useWorkspacesStore.setState({ createWorkspace });
});

async function addFolders(paths: string[]) {
  pick.mockResolvedValueOnce(paths);
  await userEvent.click(screen.getByRole("button", { name: "Add folder…" }));
}

it("Create is disabled until there is a name and a folder", async () => {
  render(<NewWorkspaceDialog />);
  const create = screen.getByRole("button", { name: "Create" });
  expect(create).toBeDisabled();
  await userEvent.type(screen.getByLabelText("Name"), "RFL");
  expect(create).toBeDisabled();
  await addFolders(["/code/app"]);
  expect(create).toBeEnabled();
});

it("opens a multi-select folder picker and marks the first folder Primary", async () => {
  render(<NewWorkspaceDialog />);
  await addFolders(["/code/app", "/code/infra"]);
  expect(pick).toHaveBeenCalledWith(expect.objectContaining({ directory: true, multiple: true }));
  const rows = screen.getAllByRole("listitem");
  expect(within(rows[0]).getByText("Primary")).toBeInTheDocument();
  expect(within(rows[1]).queryByText("Primary")).not.toBeInTheDocument();
  expect(
    screen.getByText("Agents can only read and write inside these folders."),
  ).toBeInTheDocument();
});

it("a cancelled picker adds nothing; duplicates are ignored", async () => {
  render(<NewWorkspaceDialog />);
  pick.mockResolvedValueOnce(null);
  await userEvent.click(screen.getByRole("button", { name: "Add folder…" }));
  expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  await addFolders(["/code/app"]);
  await addFolders(["/code/app"]);
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});

it("read-only and remove work per folder; create sends them", async () => {
  createWorkspace.mockResolvedValue({ id: "w1" });
  render(<NewWorkspaceDialog />);
  await userEvent.type(screen.getByLabelText("Name"), "  RFL ");
  await addFolders(["/code/app", "/code/docs", "/code/tmp"]);
  await userEvent.click(screen.getByRole("checkbox", { name: "Read-only: docs" }));
  await userEvent.click(screen.getByRole("button", { name: "Remove tmp" }));
  await userEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(createWorkspace).toHaveBeenCalledWith({
    name: "RFL",
    folders: [
      { path: "/code/app", readOnly: false },
      { path: "/code/docs", readOnly: true },
    ],
    modelOverride: null,
    devCommand: null,
    requireSigned: false,
    notes: [],
  });
  expect(useUIStore.getState().newWorkspaceOpen).toBe(false);
});

it("a backend error is reported and the dialog stays open", async () => {
  createWorkspace.mockRejectedValue(new Error("Folder path must be absolute"));
  render(<NewWorkspaceDialog />);
  await userEvent.type(screen.getByLabelText("Name"), "RFL");
  await addFolders(["/code/app"]);
  await userEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(useUIStore.getState().newWorkspaceOpen).toBe(true);
  expect(useToastStore.getState().toasts.at(-1)?.message).toMatch(/Folder path must be absolute/);
});

it("Cancel closes the dialog", async () => {
  render(<NewWorkspaceDialog />);
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(useUIStore.getState().newWorkspaceOpen).toBe(false);
});

describe("editing an existing workspace", () => {
  const updateWorkspace = vi.fn();
  beforeEach(async () => {
    const { workspace } = await import("../../test/fixtures");
    const w = workspace();
    w.folders[1].readOnly = true;
    updateWorkspace.mockReset();
    useUIStore.getState().reset();
    useUIStore.getState().editWorkspace("w1");
    useWorkspacesStore.setState({ workspaces: [w], updateWorkspace });
  });

  it("is prefilled with the name and folders", () => {
    render(<NewWorkspaceDialog />);
    expect(screen.getByRole("heading", { name: "Edit workspace" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("reno-fitness-lab");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("checkbox", { name: "Read-only: rfl-infra" })).toBeChecked();
  });

  it("Save sends the edited workspace and closes", async () => {
    updateWorkspace.mockResolvedValue(true);
    render(<NewWorkspaceDialog />);
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "RFL");
    await userEvent.click(screen.getByRole("button", { name: "Remove rfl-infra" }));
    await addFolders(["/code/docs"]);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateWorkspace).toHaveBeenCalledWith("w1", {
      name: "RFL",
      folders: [
        { path: "/code/reno-fitness-lab", readOnly: false },
        { path: "/code/docs", readOnly: false },
      ],
      modelOverride: null,
      devCommand: null,
      requireSigned: false,
      notes: [],
    });
    expect(useUIStore.getState().editingWorkspaceId).toBeNull();
  });

  it("Save stays open when the user keeps unsaved edits in a dropped folder", async () => {
    updateWorkspace.mockResolvedValue(false);
    render(<NewWorkspaceDialog />);
    await userEvent.click(screen.getByRole("button", { name: "Remove rfl-infra" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateWorkspace).toHaveBeenCalled();
    expect(useUIStore.getState().editingWorkspaceId).toBe("w1");
    expect(screen.getByRole("button", { name: "Save" })).toBeVisible();
  });

  it("a workspace can pick its own default model", async () => {
    updateWorkspace.mockResolvedValue(true);
    render(<NewWorkspaceDialog />);
    await userEvent.click(screen.getByRole("button", { name: "Default model: App default" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Claude Sonnet 5.5" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateWorkspace).toHaveBeenCalledWith(
      "w1",
      expect.objectContaining({ modelOverride: "claude-code|claude-sonnet-5-5|" }),
    );
  });

  it("Cancel leaves it unchanged", async () => {
    render(<NewWorkspaceDialog />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(updateWorkspace).not.toHaveBeenCalled();
    expect(useUIStore.getState().editingWorkspaceId).toBeNull();
  });
});

describe("dev server command", () => {
  it("editing shows the saved command and saves a change, trimmed", async () => {
    const { workspace } = await import("../../test/fixtures");
    const updateWorkspace = vi.fn().mockResolvedValue(true);
    useUIStore.getState().reset();
    useUIStore.getState().editWorkspace("w1");
    useWorkspacesStore.setState({
      workspaces: [workspace({ devCommand: "npm run dev" })],
      updateWorkspace,
    });
    render(<NewWorkspaceDialog />);
    const field = screen.getByLabelText("Dev server command");
    expect(field).toHaveValue("npm run dev");
    await userEvent.clear(field);
    await userEvent.type(field, "  npm start ");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateWorkspace).toHaveBeenCalledWith(
      "w1",
      expect.objectContaining({ devCommand: "npm start" }),
    );
  });

  it("an empty command is saved as none", async () => {
    createWorkspace.mockResolvedValue({ id: "w1" });
    render(<NewWorkspaceDialog />);
    await userEvent.type(screen.getByLabelText("Name"), "RFL");
    await addFolders(["/code/app"]);
    await userEvent.type(screen.getByLabelText("Dev server command"), "   ");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ devCommand: null }));
  });
});

it("Require signed commits is saved with the workspace", async () => {
  createWorkspace.mockResolvedValue({ id: "w1" });
  useUIStore.getState().reset();
  useUIStore.getState().setNewWorkspaceOpen(true);
  useWorkspacesStore.setState({ createWorkspace });
  render(<NewWorkspaceDialog />);
  await userEvent.type(screen.getByLabelText("Name"), "Work");
  await addFolders(["/code/app"]);
  await userEvent.click(screen.getByRole("checkbox", { name: "Require signed commits" }));
  await userEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ requireSigned: true }));
});

describe("project notes", () => {
  async function fill() {
    render(<NewWorkspaceDialog />);
    await userEvent.type(screen.getByLabelText("Name"), "Forge");
    await addFolders(["/code/forge"]);
  }

  it("a Helm project folder is detected, ticked, named and saved", async () => {
    createWorkspace.mockResolvedValue({ id: "w1" });
    handle("notes_inspect", ({ path }) => {
      expect(path).toBe("/notes/forge");
      return { exists: true, helmName: "Forge" };
    });
    await fill();
    pick.mockResolvedValueOnce("/notes/forge");
    await userEvent.click(screen.getByRole("button", { name: "Add notes folder…" }));
    expect(await screen.findByText("Helm · Forge")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Helm project: forge" })).toBeChecked();
    expect(pick).toHaveBeenLastCalledWith(
      expect.objectContaining({ directory: true, multiple: true }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ notes: [{ path: "/notes/forge", helm: true }] }),
    );
  });

  it("any folder works; the Helm box can be ticked or unticked", async () => {
    createWorkspace.mockResolvedValue({ id: "w1" });
    handle("notes_inspect", () => ({ exists: true, helmName: null }));
    await fill();
    pick.mockResolvedValueOnce("/notes/plain");
    await userEvent.click(screen.getByRole("button", { name: "Add notes folder…" }));
    const box = await screen.findByRole("checkbox", { name: "Helm project: plain" });
    expect(box).not.toBeChecked();
    expect(screen.getByText("/notes/plain")).toBeInTheDocument();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ notes: [{ path: "/notes/plain", helm: true }] }),
    );
  });

  it("several notes folders can be linked; a repeat is ignored", async () => {
    createWorkspace.mockResolvedValue({ id: "w1" });
    handle("notes_inspect", ({ path }) => ({
      exists: true,
      helmName: path === "/notes/forge" ? "Forge" : null,
    }));
    await fill();
    pick.mockResolvedValueOnce(["/notes/forge", "/docs/specs"]);
    await userEvent.click(screen.getByRole("button", { name: "Add notes folder…" }));
    await screen.findByText("Helm · Forge");
    pick.mockResolvedValueOnce(["/docs/specs"]);
    await userEvent.click(screen.getByRole("button", { name: "Add notes folder…" }));
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        notes: [
          { path: "/notes/forge", helm: true },
          { path: "/docs/specs", helm: false },
        ],
      }),
    );
  });

  it("Remove unlinks one notes folder", async () => {
    createWorkspace.mockResolvedValue({ id: "w1" });
    handle("notes_inspect", () => ({ exists: true, helmName: "Forge" }));
    await fill();
    pick.mockResolvedValueOnce("/notes/forge");
    await userEvent.click(screen.getByRole("button", { name: "Add notes folder…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove notes folder forge" }));
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ notes: [] }));
  });

  it("editing keeps the linked notes folders", async () => {
    const { workspace } = await import("../../test/fixtures");
    const updateWorkspace = vi.fn().mockResolvedValue(true);
    useUIStore.getState().reset();
    useUIStore.getState().editWorkspace("w1");
    useWorkspacesStore.setState({
      workspaces: [
        workspace({
          notes: [
            { path: "/notes/forge", exists: true, helm: true, name: "Forge" },
            { path: "/docs/specs", exists: true, helm: false, name: "specs" },
          ],
        }),
      ],
      updateWorkspace,
    });
    render(<NewWorkspaceDialog />);
    expect(screen.getByText("Helm · Forge")).toBeInTheDocument();
    expect(screen.getByText("specs")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateWorkspace).toHaveBeenCalledWith(
      "w1",
      expect.objectContaining({
        notes: [
          { path: "/notes/forge", helm: true },
          { path: "/docs/specs", helm: false },
        ],
      }),
    );
  });
});
