import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Todo } from "../../bindings/Todo";
import { useSettingsStore } from "../../store/settings";
import { useToastStore } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";
import { backend, handle } from "../../test/backend";
import { chat, workspace } from "../../test/fixtures";
import { TodoTab } from "./TodoTab";

const todo = (over: Partial<Todo> = {}): Todo => ({
  id: "t1",
  workspaceId: "w1",
  chatId: "c1",
  kind: "task",
  title: "Add STRIPE_KEY to .env",
  detail: "Checkout needs it.",
  file: null,
  line: null,
  severity: null,
  status: "open",
  note: null,
  createdAt: "2026-12-02T10:00:00Z",
  updatedAt: "2026-12-02T10:00:00Z",
  ...over,
});
const finding = todo({
  id: "f1",
  kind: "finding",
  title: "Unchecked unwrap",
  detail: "Panics on empty input.",
  file: "src/lib.rs",
  line: 42,
  severity: "important",
});

const reload = vi.fn();
function setup(items: Todo[] = [todo(), finding], chatId: string | null = "c2") {
  render(<TodoTab workspaceId="w1" chatId={chatId} open={items} reload={reload} />);
}

beforeEach(() => {
  reload.mockReset();
  useUIStore.getState().reset();
  useSettingsStore.setState({ defaultModel: "claude-code||" });
  useWorkspacesStore.setState({
    workspaces: [workspace()],
    chatsByWorkspace: {
      w1: [chat({ id: "c1", title: "OAuth" }), chat({ id: "c2", title: "Now" })],
    },
  });
  handle("todo_set_status", ({ id, status }) =>
    todo({ id: id as string, status: status as never }),
  );
  handle("chat_send", () => null);
});

it("lists findings and tasks in their own sections", () => {
  setup();
  const findings = screen.getByRole("region", { name: "Findings" });
  expect(within(findings).getByText("Unchecked unwrap")).toBeInTheDocument();
  expect(within(findings).getByText("src/lib.rs:42")).toBeInTheDocument();
  expect(within(findings).getByText("important")).toBeInTheDocument();
  const tasks = screen.getByRole("region", { name: "Tasks" });
  expect(within(tasks).getByText("Add STRIPE_KEY to .env")).toBeInTheDocument();
});

it("an empty list says so", () => {
  setup([]);
  expect(screen.getByText(/Nothing needs you right now/)).toBeInTheDocument();
});

it("Resolve and Dismiss close an item and reload", async () => {
  setup();
  const item = screen.getByRole("listitem", { name: "Add STRIPE_KEY to .env" });
  await userEvent.click(within(item).getByRole("button", { name: "Resolve" }));
  expect(backend.calls.find((c) => c.cmd === "todo_set_status")?.args).toEqual({
    id: "t1",
    status: "resolved",
    note: null,
  });
  await userEvent.click(within(item).getByRole("button", { name: "Dismiss" }));
  expect(backend.calls.filter((c) => c.cmd === "todo_set_status").at(-1)?.args.status).toBe(
    "dismissed",
  );
  expect(reload).toHaveBeenCalledTimes(2);
});

it("Discuss sends the item to the current chat in Ask mode", async () => {
  setup();
  const item = screen.getByRole("listitem", { name: "Add STRIPE_KEY to .env" });
  await userEvent.click(within(item).getByRole("button", { name: "Discuss" }));
  const sent = backend.calls.find((c) => c.cmd === "chat_send")?.args;
  expect(sent?.chatId).toBe("c2");
  expect(sent?.text).toContain("Add STRIPE_KEY to .env");
  expect(sent?.text).toContain("t1");
  expect(sent?.options).toMatchObject({ mode: "ask" });
});

it("Fix asks the current chat to fix a finding and resolve it", async () => {
  setup();
  const item = screen.getByRole("listitem", { name: "Unchecked unwrap" });
  expect(
    within(screen.getByRole("listitem", { name: "Add STRIPE_KEY to .env" })).queryByRole("button", {
      name: "Fix",
    }),
  ).not.toBeInTheDocument();
  await userEvent.click(within(item).getByRole("button", { name: "Fix" }));
  const sent = backend.calls.find((c) => c.cmd === "chat_send")?.args;
  expect(sent?.text).toMatch(/fix this review finding/i);
  expect(sent?.text).toContain("src/lib.rs:42");
  expect(sent?.text).toContain("resolve_todo");
  expect(sent?.options).toMatchObject({ mode: "agent" });
});

it("without an open chat, Discuss explains instead of sending", async () => {
  setup([todo()], null);
  await userEvent.click(screen.getByRole("button", { name: "Discuss" }));
  expect(backend.calls.some((c) => c.cmd === "chat_send")).toBe(false);
  expect(useToastStore.getState().toasts.at(-1)?.message).toMatch(/Open a chat/);
});

it("Open chat goes to the chat that raised it", async () => {
  setup();
  const item = screen.getByRole("listitem", { name: "Add STRIPE_KEY to .env" });
  await userEvent.click(within(item).getByRole("button", { name: "From OAuth" }));
  expect(useUIStore.getState().current()).toEqual({
    view: "chat",
    workspaceId: "w1",
    chatId: "c1",
  });
});

it("an item can be added by hand", async () => {
  handle("todo_add", ({ item }) => todo({ id: "t9", ...(item as object) }));
  setup([]);
  await userEvent.click(screen.getByRole("button", { name: "Add" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "Call the bank");
  await userEvent.click(screen.getByRole("button", { name: "Add item" }));
  expect(backend.calls.find((c) => c.cmd === "todo_add")?.args).toEqual({
    workspaceId: "w1",
    item: {
      kind: "task",
      title: "Call the bank",
      detail: "",
      file: null,
      line: null,
      severity: null,
    },
  });
  expect(reload).toHaveBeenCalled();
});

it("Show done lists closed items with their note, and Reopen brings one back", async () => {
  handle("todos_list", ({ includeClosed }) =>
    includeClosed ? [todo({ id: "d1", title: "Old", status: "resolved", note: "Done it" })] : [],
  );
  setup([]);
  await userEvent.click(screen.getByRole("checkbox", { name: "Show done" }));
  const item = await screen.findByRole("listitem", { name: "Old" });
  expect(within(item).getByText("Resolved · Done it")).toBeInTheDocument();
  await userEvent.click(within(item).getByRole("button", { name: "Reopen" }));
  expect(backend.calls.filter((c) => c.cmd === "todo_set_status").at(-1)?.args).toEqual({
    id: "d1",
    status: "open",
    note: null,
  });
});
