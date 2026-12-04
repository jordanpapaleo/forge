import { openUrl } from "@tauri-apps/plugin-opener";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { dockFor, forgeDocks } from "../../store/dock";

// Capture the shared terminal's event listeners so a test can end a session.
const events = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, cb: (event: { payload: unknown }) => void) => {
    events.set(name, cb);
    return () => {};
  },
}));

import { findChat, prOf } from "../../store/chats";
import { usePanelStore } from "../../store/panel";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { backend, callsOf, chatCmd, handle, handleChat } from "../../test/backend";
import { prChat, seedChats, workspace } from "../../test/fixtures";
import { PrTab } from "./PrTab";

const signedIn = {
  installed: true,
  host: "github.com",
  loggedIn: true,
  repo: "o/r",
  reason: null,
  knownHost: true,
};
const branch = { branch: "feat/oauth", base: "main", ahead: 2, hasUpstream: true };
const pr = {
  number: 142,
  title: "OAuth consent screen",
  url: "https://github.com/o/r/pull/142",
  state: "Open",
  head: "feat/oauth",
  base: "main",
  author: "jp",
  additions: 105,
  deletions: 3,
  changedFiles: 4,
  reviewDecision: "CHANGES_REQUESTED",
  updatedAt: new Date().toISOString(),
  checks: [
    { name: "test", bucket: "pass", link: "https://ci/1", durationSecs: 125 },
    { name: "lint", bucket: "fail", link: "https://ci/2", durationSecs: 40 },
  ],
  reviews: [{ author: "sam", state: "CHANGES_REQUESTED" }],
};
const comments = [
  {
    id: 7,
    author: "sam",
    path: "app/route.ts",
    line: 12,
    body: "Use the shared client",
    url: "https://github.com/o/r/pull/142#discussion_r7",
  },
];

beforeEach(() => {
  forgeDocks.clear();
  useUIStore.getState().reset();
  useUIStore.getState().navigate({ view: "chat", workspaceId: "w1", chatId: "c1" });
  usePanelStore.setState({ byWorkspace: {} });
  useWorkspacesStore.setState({ workspaces: [workspace()] });
  seedChats(prChat({ prNumber: 142, prUrl: pr.url, prState: "Open" }));
  handle("gh_status", () => signedIn);
  handle("git_branch_info", () => branch);
  handle("gh_pr", () => pr);
  handle("gh_recent_prs", () => [
    { number: 139, title: "Older", url: "u", state: "Merged", updatedAt: "x" },
  ]);
  handle("gh_review_comments", () => comments);
  handleChat("chat_send", () => null);
});

const renderTab = () => render(<PrTab workspace={workspace()} />);

it("tells you to install gh when it's missing", async () => {
  handle("gh_status", () => ({ ...signedIn, installed: false, loggedIn: false }));
  renderTab();
  expect(await screen.findByText(/Install the GitHub CLI/)).toBeInTheDocument();
});

it("names the host to sign in to and opens a terminal sign-in", async () => {
  handle("gh_status", () => ({ ...signedIn, host: "ghe.corp.com", loggedIn: false }));
  handle("gh_sign_in", () => ({
    id: "t9",
    workspaceId: "w1",
    title: "gh auth login",
    kind: "Dev",
    cwd: "/",
    running: true,
    pid: 1,
  }));
  renderTab();
  expect(await screen.findByText(/Sign in to ghe\.corp\.com/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(backend.calls).toContainEqual({
    cmd: "gh_sign_in",
    args: { workspaceId: "w1", host: "ghe.corp.com" },
  });
  // It opens a shared Terminal tab on the sign-in session.
  await vi.waitFor(() =>
    expect(dockFor("w1").getState().groups.main.tabs.at(-1)).toMatchObject({
      tool: "terminal",
      data: { sessionId: "t9", title: "gh auth login" },
    }),
  );
  expect(usePanelStore.getState().forWorkspace("w1").open).toBe(true);
});

it("explains a repo with no GitHub remote", async () => {
  handle("gh_status", () => ({ ...signedIn, host: null, repo: null, reason: "No remote" }));
  renderTab();
  expect(await screen.findByText(/No remote/)).toBeInTheDocument();
});

it("shows the branch line, PR card, checks and review state", async () => {
  renderTab();
  expect(await screen.findByText("feat/oauth → main")).toBeInTheDocument();
  expect(screen.getByText("2 not pushed")).toBeInTheDocument();
  const card = await screen.findByRole("region", { name: "Pull request #142" });
  expect(within(card).getByText("Open")).toBeInTheDocument();
  expect(within(card).getByText("1 of 2 passed")).toBeInTheDocument();
  expect(within(card).getByText("Changes requested")).toBeInTheDocument();
  expect(within(card).getByText(/from chat “OAuth consent screen”/)).toBeInTheDocument();
  await userEvent.click(within(card).getAllByRole("button", { name: /Logs/ })[1]);
  expect(openUrl).toHaveBeenCalledWith("https://ci/2");
});

it("Send to agent puts a review comment into the chat", async () => {
  renderTab();
  await userEvent.click(await screen.findByRole("button", { name: "Send to agent" }));
  const sent = callsOf(chatCmd("chat_send"))[0];
  expect(sent?.args).toMatchObject({
    id: "c1",
    text: "Address this review comment from sam on app/route.ts:12:\n\nUse the shared client",
  });
});

it("Send to agent uses the chat's own model and connection", async () => {
  seedChats(
    prChat({ prNumber: 142, prUrl: pr.url, prState: "Open" }, { model: "m1", connection: "gw" }),
  );
  renderTab();
  await userEvent.click(await screen.findByRole("button", { name: "Send to agent" }));
  const sent = callsOf(chatCmd("chat_send"))[0];
  expect(sent?.args.opts).toEqual({ model: "m1", mode: "agent", connection: "gw" });
});

it("failing checks can be sent to the agent", async () => {
  renderTab();
  await userEvent.click(await screen.findByRole("button", { name: "Ask agent to fix checks" }));
  const sent = callsOf(chatCmd("chat_send"))[0];
  expect(sent?.args.text).toMatch(/lint.*https:\/\/ci\/2/s);
});

it("Push N commits pushes", async () => {
  handle("git_push", () => true);
  renderTab();
  await userEvent.click(await screen.findByRole("button", { name: "Push 2 commits" }));
  expect(backend.calls.some((c) => c.cmd === "git_push")).toBe(true);
});

it("with no PR, offers a prefilled form and creates a draft linked to the chat", async () => {
  handle("gh_pr", () => null);
  handle("git_commits_since", () => ["Add consent page", "Wire route"]);
  handle("gh_create_pr", () => pr);
  renderTab();
  expect(await screen.findByText("No pull request for this branch")).toBeInTheDocument();
  expect(await screen.findByDisplayValue("Add consent page")).toBeInTheDocument();
  expect(screen.getByLabelText("Description")).toHaveValue("- Add consent page\n- Wire route");
  await userEvent.click(screen.getByRole("button", { name: "Create as draft" }));
  expect(backend.calls).toContainEqual({
    cmd: "gh_create_pr",
    args: {
      folderId: "f1",
      title: "Add consent page",
      body: "- Add consent page\n- Wire route",
      draft: true,
      base: "main",
      chatId: "c1",
    },
  });
});

it("the repo switcher shows each folder", async () => {
  renderTab();
  await screen.findByRole("region", { name: "Pull request #142" });
  await userEvent.click(screen.getByRole("button", { name: "rfl-infra" }));
  await vi.waitFor(() =>
    expect(backend.calls.some((c) => c.cmd === "gh_status" && c.args.folderId === "f2")).toBe(true),
  );
});

it("a gh error shows a message with Retry, and the branch line still shows", async () => {
  handle("gh_pr", () => {
    throw "Your GitHub token isn't authorized for this organization's SSO.";
  });
  renderTab();
  expect(await screen.findByText(/authorized for this organization's SSO/)).toBeInTheDocument();
  expect(screen.getByText("feat/oauth → main")).toBeInTheDocument();
  handle("gh_pr", () => pr);
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("region", { name: "Pull request #142" })).toBeInTheDocument();
});

it("a detached HEAD says so and offers no PR form", async () => {
  handle("git_branch_info", () => ({ branch: null, base: "main", ahead: 0, hasUpstream: false }));
  handle("gh_pr", () => null);
  renderTab();
  expect(await screen.findByText("Detached HEAD")).toBeInTheDocument();
  expect(screen.queryByText("No pull request for this branch")).not.toBeInTheDocument();
});

it("keeps the chat's PR badge in step with the PR's real state", async () => {
  handle("gh_pr", () => ({ ...pr, state: "Merged" }));
  // chat_set_extra replaces `extra` whole: other keys are kept.
  seedChats(
    prChat(
      { prNumber: 142, prUrl: pr.url, prState: "Open" },
      { extra: { prNumber: 142, prUrl: pr.url, prState: "Open", note: "keep" } },
    ),
  );
  handleChat("chat_set_extra", ({ extra }) => ({ ...findChat("c1"), extra }));
  renderTab();
  await screen.findByRole("region", { name: "Pull request #142" });
  await vi.waitFor(() =>
    expect(callsOf(chatCmd("chat_set_extra"))[0]?.args).toEqual({
      id: "c1",
      extra: { prNumber: 142, prUrl: pr.url, prState: "Merged", note: "keep" },
    }),
  );
  await vi.waitFor(() => expect(prOf(findChat("c1"))?.state).toBe("Merged"));
  expect(prOf(useWorkspacesStore.getState().chatsByWorkspace.w1[0])?.state).toBe("Merged");
});

it("switching folders resets the create form", async () => {
  handle("gh_pr", () => null);
  handle("git_commits_since", ({ folderId }) => (folderId === "f1" ? ["From A"] : ["From B"]));
  renderTab();
  expect(await screen.findByDisplayValue("From A")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "rfl-infra" }));
  expect(await screen.findByDisplayValue("From B")).toBeInTheDocument();
  expect(screen.queryByDisplayValue("From A")).not.toBeInTheDocument();
});

it("an unknown host explains itself and offers Sign in anyway", async () => {
  handle("gh_status", () => ({
    ...signedIn,
    host: "git.corp.com",
    loggedIn: false,
    knownHost: false,
    reason: "Not a known GitHub host (git.corp.com) — if it's GitHub Enterprise, sign in with gh",
  }));
  renderTab();
  expect(await screen.findByText(/Not a known GitHub host/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Sign in anyway" })).toBeInTheDocument();
});

it("re-checks after the sign-in session finishes", async () => {
  handle("gh_status", () => ({ ...signedIn, loggedIn: false }));
  handle("gh_sign_in", () => ({
    id: "t9",
    workspaceId: "w1",
    title: "gh",
    kind: "User",
    cwd: "/",
    running: true,
    pid: 1,
  }));
  renderTab();
  await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  await vi.waitFor(() => expect(backend.calls.some((c) => c.cmd === "gh_sign_in")).toBe(true));
  const before = backend.calls.filter((c) => c.cmd === "gh_status").length;
  handle("gh_status", () => signedIn);
  await act(async () =>
    events.get("voltron-terminal://exit")?.({ payload: { id: "t9", code: 0 } }),
  );
  await vi.waitFor(() =>
    expect(backend.calls.filter((c) => c.cmd === "gh_status").length).toBeGreaterThan(before),
  );
});
