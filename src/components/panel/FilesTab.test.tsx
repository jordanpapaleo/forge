import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FolderChangesView } from "../../bindings/FolderChangesView";
import { useChatStore } from "../../store/chat";
import { useUIStore } from "../../store/ui";
import { backend, handle } from "../../test/backend";
import { unsigned, workspace } from "../../test/fixtures";
import { FilesTab } from "./FilesTab";

const changes: FolderChangesView[] = [
  {
    folderId: "f1",
    name: "reno-fitness-lab",
    path: "/code/reno-fitness-lab",
    signing: unsigned,
    changes: {
      isRepo: true,
      branch: "main",
      ahead: 0,
      files: [
        {
          path: "src/app.ts",
          status: "Modified",
          oldPath: null,
          added: 1,
          removed: 0,
          binary: false,
        },
      ],
    },
  },
];

beforeEach(() => {
  useUIStore.getState().reset();
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  useChatStore.setState({
    chats: {
      c1: {
        loaded: true,
        buffer: [],
        lastSeq: 0,
        turns: [
          {
            status: "done",
            liveThinking: "",
            text: "",
            liveText: "",
            steps: [
              {
                id: "s",
                kind: "Edited",
                target: "/code/reno-fitness-lab/src/app.ts",
                toolName: "Edit",
                status: "Done",
                linesAdded: 1,
                linesRemoved: 0,
                output: "",
              },
            ],
          },
        ],
      },
    },
  });
  handle("files_list", ({ folderId, dir }) => {
    if (folderId === "f2")
      return [{ name: "main.tf", relPath: "main.tf", isDir: false, ignored: false }];
    if (!dir)
      return [
        { name: "src", relPath: "src", isDir: true, ignored: false },
        { name: "README.md", relPath: "README.md", isDir: false, ignored: false },
      ];
    return [{ name: "app.ts", relPath: "src/app.ts", isDir: false, ignored: false }];
  });
  handle("file_preview", ({ path }) =>
    path === "README.md"
      ? { text: "# Hello", binary: false, truncated: false }
      : { text: null, binary: true, truncated: false },
  );
});

it("shows one root per folder with its parent path", async () => {
  render(<FilesTab workspace={workspace()} changes={changes} />);
  expect(await screen.findByText("reno-fitness-lab")).toBeInTheDocument();
  expect(screen.getByText("rfl-infra")).toBeInTheDocument();
  expect(screen.getAllByText("/code").length).toBeGreaterThan(0);
});

it("expanding a directory loads its children once and shows markers", async () => {
  render(<FilesTab workspace={workspace()} changes={changes} />);
  const src = await screen.findByRole("treeitem", { name: /src/ });
  await userEvent.click(src);
  const file = await screen.findByRole("treeitem", { name: /app\.ts/ });
  expect(file).toHaveTextContent("M");
  expect(file).toHaveTextContent("this chat");
  await userEvent.click(src);
  await userEvent.click(src);
  expect(backend.calls.filter((c) => c.cmd === "files_list" && c.args.dir === "src")).toHaveLength(
    1,
  );
});

it("clicking a file previews it; binary files say so", async () => {
  render(<FilesTab workspace={workspace()} changes={changes} />);
  await userEvent.click(await screen.findByRole("treeitem", { name: /README\.md/ }));
  expect(await screen.findByText("# Hello")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("treeitem", { name: /src/ }));
  await userEvent.click(await screen.findByRole("treeitem", { name: /app\.ts/ }));
  expect(await screen.findByText("Binary file")).toBeInTheDocument();
});

it("a file's context menu opens in VS Code, reveals, and copies the path", async () => {
  handle("file_open_in_vscode", () => null);
  const writeText = vi.fn(async () => {});
  Object.assign(navigator, { clipboard: { writeText } });
  render(<FilesTab workspace={workspace()} changes={changes} />);
  const readme = await screen.findByRole("treeitem", { name: /README\.md/ });
  fireEvent.contextMenu(readme);
  await userEvent.click(screen.getByRole("menuitem", { name: "Open in VS Code" }));
  expect(backend.calls).toContainEqual({
    cmd: "file_open_in_vscode",
    args: { folderId: "f1", path: "README.md" },
  });
  fireEvent.contextMenu(readme);
  await userEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
  expect(revealItemInDir).toHaveBeenCalledWith("/code/reno-fitness-lab/README.md");
  fireEvent.contextMenu(readme);
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy path" }));
  expect(writeText).toHaveBeenCalledWith("/code/reno-fitness-lab/README.md");
});

it("has no Add folder to workspace button (that lives in Edit workspace)", async () => {
  render(<FilesTab workspace={workspace()} changes={changes} />);
  await screen.findByRole("treeitem", { name: /README\.md/ });
  expect(screen.queryByRole("button", { name: "Add folder to workspace" })).not.toBeInTheDocument();
});

it("re-lists folders when the workspace is refreshed (new files appear)", async () => {
  const { emitRefresh } = await import("../../lib/scoped-query");
  render(<FilesTab workspace={workspace()} changes={changes} />);
  await screen.findByRole("treeitem", { name: /README\.md/ });
  handle("files_list", ({ folderId, dir }) =>
    folderId === "f1" && !dir
      ? [
          { name: "src", relPath: "src", isDir: true },
          { name: "NEW.md", relPath: "NEW.md", isDir: false },
          { name: "README.md", relPath: "README.md", isDir: false },
        ]
      : [],
  );
  emitRefresh("w1");
  expect(await screen.findByRole("treeitem", { name: /NEW\.md/ })).toBeInTheDocument();
});

it("git-ignored entries and everything inside them are dimmed", async () => {
  handle("files_list", ({ dir }) =>
    !dir
      ? [
          { name: "node_modules", relPath: "node_modules", isDir: true, ignored: true },
          { name: ".github", relPath: ".github", isDir: true, ignored: false },
        ]
      : [{ name: "react", relPath: "node_modules/react", isDir: true, ignored: false }],
  );
  render(
    <FilesTab workspace={workspace({ folders: [workspace().folders[0]] })} changes={changes} />,
  );
  const nm = await screen.findByRole("treeitem", { name: /node_modules/ });
  expect(nm).toHaveAttribute("title", "Ignored by git");
  expect(screen.getByRole("treeitem", { name: /\.github/ })).not.toHaveAttribute("title");
  await userEvent.click(nm);
  expect(await screen.findByRole("treeitem", { name: /react/ })).toHaveAttribute(
    "title",
    "Ignored by git",
  );
});
