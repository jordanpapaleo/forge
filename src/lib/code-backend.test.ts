import { isFileChangedError } from "@jordanpapaleo/voltron-ui/code";
import { ask } from "@tauri-apps/plugin-dialog";
import { backend, handle } from "../test/backend";
import { workspace } from "../test/fixtures";
import { CHANGED_ON_DISK, codeScope, forgeCodeBackend } from "./code-backend";

vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));

it("fileWrite saves through file_write with the workspace and version", async () => {
  handle("file_write", () => "2-abc");
  await expect(forgeCodeBackend.fileWrite("w1", "f1", "src/app.ts", "x", "1-def")).resolves.toBe(
    "2-abc",
  );
  expect(backend.calls).toContainEqual({
    cmd: "file_write",
    args: {
      workspaceId: "w1",
      folderId: "f1",
      path: "src/app.ts",
      contents: "x",
      expectedVersion: "1-def",
    },
  });
});

it("a file changed on disk rejects with the library's FileChangedError", async () => {
  handle("file_write", () => {
    throw CHANGED_ON_DISK;
  });
  const e = await forgeCodeBackend.fileWrite("w1", "f1", "a.ts", "x", "1-def").catch((e) => e);
  expect(isFileChangedError(e)).toBe(true);
});

it("a refused write rejects with Rust's message", async () => {
  handle("file_write", () => {
    throw "That path is outside the folder.";
  });
  await expect(forgeCodeBackend.fileWrite("w1", "f1", "../x", "x", null)).rejects.toThrow(
    "That path is outside the folder.",
  );
});

it("confirm asks with a native warning dialog", async () => {
  vi.mocked(ask).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await expect(forgeCodeBackend.confirm("Discard unsaved changes to a.ts?")).resolves.toBe(true);
  expect(ask).toHaveBeenCalledWith(
    "Discard unsaved changes to a.ts?",
    expect.objectContaining({ kind: "warning" }),
  );
  await expect(forgeCodeBackend.confirm("Discard?")).resolves.toBe(false);
});

it("the scope carries each folder's read-only flag", () => {
  const ws = workspace({ folders: [{ ...workspace().folders[0], readOnly: true }] });
  expect(codeScope(ws)?.folders[0]).toMatchObject({ id: "f1", readOnly: true });
});

it("code backend maps an absolute path to an asset URL", () => {
  // Forge's workspace-file scheme, which serves images from workspace folders only.
  expect(forgeCodeBackend.fileAssetUrl?.("/Users/me/repo/docs/a b.png")).toBe(
    `forge-file://localhost/${encodeURIComponent("/Users/me/repo/docs/a b.png")}`,
  );
});
