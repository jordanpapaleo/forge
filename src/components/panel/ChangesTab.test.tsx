import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FolderChangesView } from "../../bindings/FolderChangesView";
import { useChatStore } from "../../store/chat";
import { useToastStore } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { backend, handle } from "../../test/backend";
import { unsigned } from "../../test/fixtures";
import { ChangesTab } from "./ChangesTab";

const folders: FolderChangesView[] = [
  {
    folderId: "f1",
    name: "reno-fitness-lab",
    path: "/code/reno-fitness-lab",
    signing: unsigned,
    changes: {
      isRepo: true,
      branch: "feat/oauth",
      ahead: 2,
      files: [
        {
          path: "app/page.tsx",
          status: "Untracked",
          oldPath: null,
          added: 84,
          removed: 0,
          binary: false,
        },
        {
          path: "app/route.ts",
          status: "Modified",
          oldPath: null,
          added: 21,
          removed: 3,
          binary: false,
        },
      ],
    },
  },
  {
    folderId: "f2",
    name: "notes",
    path: "/code/notes",
    signing: unsigned,
    changes: { isRepo: false, branch: null, ahead: 0, files: [] },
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
                target: "/code/reno-fitness-lab/app/route.ts",
                toolName: "Edit",
                status: "Done",
                linesAdded: 21,
                linesRemoved: 3,
                output: "",
              },
            ],
          },
        ],
      },
    },
  });
  handle("git_file_diff", () => ({
    truncated: false,
    binary: false,
    hunks: [
      {
        header: "@@ -1,2 +1,2 @@",
        lines: [
          { kind: "Del", oldNo: 1, newNo: null, text: "old line" },
          { kind: "Add", oldNo: null, newNo: 1, text: "new line" },
        ],
      },
    ],
  }));
});

it("shows one section per folder with branch and totals", () => {
  render(<ChangesTab folders={folders} />);
  const section = screen.getByRole("region", { name: "reno-fitness-lab" });
  expect(within(section).getByText("feat/oauth")).toBeInTheDocument();
  expect(within(section).getByText("+105")).toBeInTheDocument();
  expect(within(section).getAllByText("−3")[0]).toBeInTheDocument();
  expect(within(section).getByText("A")).toBeInTheDocument();
  expect(within(section).getByText("M")).toBeInTheDocument();
  expect(
    within(screen.getByRole("region", { name: "notes" })).getByText("Not a git repository"),
  ).toBeInTheDocument();
});

it("selecting a file shows its diff with added lines tinted", async () => {
  render(<ChangesTab folders={folders} />);
  await userEvent.click(screen.getByRole("button", { name: /app\/route\.ts/ }));
  const added = await screen.findByText("new line");
  expect(added.closest("[data-kind]")).toHaveAttribute("data-kind", "Add");
  expect(backend.calls).toContainEqual({
    cmd: "git_file_diff",
    args: { folderId: "f1", path: "app/route.ts" },
  });
});

it("marks files this chat changed and can filter to them", async () => {
  render(<ChangesTab folders={folders} />);
  const row = screen.getByRole("button", { name: /app\/route\.ts/ });
  expect(within(row).getByText("this chat")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("checkbox", { name: "This chat only" }));
  expect(screen.queryByRole("button", { name: /app\/page\.tsx/ })).not.toBeInTheDocument();
});

it("Commit & Push needs a message, commits the listed files, and shows a push error", async () => {
  handle("git_commit_push", () => ({
    commit: "abc1234",
    pushed: false,
    pushError: "rejected: non-fast-forward",
  }));
  render(<ChangesTab folders={folders} />);
  const button = screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" });
  expect(button).toBeDisabled();
  await userEvent.type(
    screen.getByLabelText("Commit message for reno-fitness-lab"),
    "Add consent page",
  );
  await userEvent.click(button);
  expect(backend.calls).toContainEqual({
    cmd: "git_commit_push",
    args: { folderId: "f1", paths: ["app/page.tsx", "app/route.ts"], message: "Add consent page" },
  });
  expect(await screen.findByText(/rejected: non-fast-forward/)).toBeInTheDocument();
  expect(useToastStore.getState().toasts.at(-1)?.message).toMatch(/Committed abc1234/);
});

it("with This chat only, Commit & Push commits just the visible files", async () => {
  handle("git_commit_push", () => ({
    commit: "abc1234",
    pushed: true,
    pushError: null,
    signed: false,
  }));
  render(<ChangesTab folders={folders} />);
  await userEvent.click(screen.getByRole("checkbox", { name: "This chat only" }));
  await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "Route only");
  await userEvent.click(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" }));
  expect(backend.calls).toContainEqual({
    cmd: "git_commit_push",
    args: { folderId: "f1", paths: ["app/route.ts"], message: "Route only" },
  });
});

it("Commit & Push is disabled when the filter hides every file", async () => {
  useChatStore.setState({ chats: {} });
  render(<ChangesTab folders={folders} />);
  await userEvent.click(screen.getByRole("checkbox", { name: "This chat only" }));
  await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "x");
  expect(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" })).toBeDisabled();
});

it("a failed push stays visible after the folder is clean, and shows as an error", async () => {
  handle("git_commit_push", () => ({
    commit: "abc1234",
    pushed: false,
    pushError: "rejected: non-fast-forward",
  }));
  const { rerender } = render(<ChangesTab folders={folders} />);
  await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "x");
  await userEvent.click(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" }));
  await screen.findByText(/rejected: non-fast-forward/);
  const clean = [{ ...folders[0], changes: { ...folders[0].changes, files: [], ahead: 3 } }];
  rerender(<ChangesTab folders={clean} />);
  expect(screen.getByRole("alert")).toHaveTextContent("rejected: non-fast-forward");
  expect(screen.getByText("↑3 not pushed")).toBeInTheDocument();
  expect(
    useToastStore
      .getState()
      .toasts.some((t) => t.kind === "error" && /Push failed/.test(t.message)),
  ).toBe(true);
});

describe("signing", () => {
  const onePassword = {
    enabled: true,
    format: "Ssh" as const,
    program: "/Applications/1Password.app/Contents/MacOS/op-ssh-sign",
    keyConfigured: true,
    onePassword: true,
  };
  const signed = (s: FolderChangesView["signing"]) => [{ ...folders[0], signing: s }];

  it("shows how commits are signed", () => {
    const { rerender } = render(<ChangesTab folders={signed(onePassword)} />);
    expect(screen.getByText("Signed · 1Password")).toBeInTheDocument();
    rerender(
      <ChangesTab folders={signed({ ...onePassword, onePassword: false, program: null })} />,
    );
    expect(screen.getByText("Signed · SSH")).toBeInTheDocument();
    rerender(<ChangesTab folders={signed(unsigned)} />);
    expect(screen.getByText("Unsigned")).toBeInTheDocument();
  });

  it("a workspace that requires signing blocks unsigned commits with how to fix it", async () => {
    render(<ChangesTab folders={signed(unsigned)} requireSigned />);
    await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "x");
    expect(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" })).toBeDisabled();
    expect(screen.getByText(/Signing isn't set up for this repo/)).toBeInTheDocument();
  });

  it("the commit toast says whether it was signed", async () => {
    handle("git_commit_push", () => ({
      commit: "abc1234",
      pushed: true,
      pushError: null,
      signed: true,
    }));
    render(<ChangesTab folders={signed(onePassword)} requireSigned />);
    await userEvent.type(screen.getByLabelText("Commit message for reno-fitness-lab"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Commit & Push reno-fitness-lab" }));
    await vi.waitFor(() =>
      expect(useToastStore.getState().toasts.at(-1)?.message).toBe(
        "Committed abc1234 (signed) and pushed",
      ),
    );
  });
});

it("each folder offers a review by either model family", async () => {
  render(<ChangesTab folders={folders} />);
  const section = screen.getAllByRole("region")[0];
  await userEvent.click(within(section).getByRole("button", { name: "Review changes" }));
  expect(screen.getByRole("menuitem", { name: "Review with Claude…" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Review with OpenAI…" })).toBeInTheDocument();
});
