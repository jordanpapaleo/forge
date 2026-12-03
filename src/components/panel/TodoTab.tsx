// To do: what AI needs from you in this workspace — tasks only you can do or
// decide, and code review findings. Agents add and close items through
// Forge's tool server; here you resolve, dismiss, discuss or fix them.
import { useEffect, useState } from "react";
import type { AgentMode as Mode } from "../../bindings/AgentMode";
import type { Todo } from "../../bindings/Todo";
import type { TodoStatus } from "../../bindings/TodoStatus";
import { api } from "../../lib/api";
import { choiceFor } from "../../lib/choose";
import { toSendOptions } from "../../lib/models";
import { useChatStore } from "../../store/chat";
import { reportError, useToastStore } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";

const where = (t: Todo) => (t.file ? (t.line ? `${t.file}:${t.line}` : t.file) : null);

function describe(t: Todo) {
  return [`**${t.title}** (To do item ${t.id})`, where(t) ? `At ${where(t)}.` : "", t.detail]
    .filter(Boolean)
    .join("\n\n");
}

async function sendToChat(chatId: string | null, text: string, mode: Mode) {
  if (!chatId) {
    useToastStore.getState().showToast("Open a chat to send this to the agent.", "error");
    return;
  }
  const chat = Object.values(useWorkspacesStore.getState().chatsByWorkspace)
    .flat()
    .find((c) => c.id === chatId);
  try {
    await useChatStore
      .getState()
      .send(chatId, text, [], toSendOptions(choiceFor(chat, chat?.workspaceId ?? ""), mode));
  } catch (e) {
    reportError("Couldn't send to the agent", e);
  }
}

function Item({
  todo,
  chatId,
  onChange,
}: {
  todo: Todo;
  chatId: string | null;
  onChange: () => void;
}) {
  const [open, setOpen] = useState(false);
  const source = useWorkspacesStore((s) =>
    (s.chatsByWorkspace[todo.workspaceId] ?? []).find((c) => c.id === todo.chatId),
  );
  const closed = todo.status !== "open";

  async function setStatus(status: TodoStatus) {
    try {
      await api.todoSetStatus(todo.id, status, null);
      onChange();
    } catch (e) {
      reportError("Couldn't update the item", e);
    }
  }

  return (
    <li aria-label={todo.title} className="flex flex-col gap-1 px-3 py-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`text-left text-[13px] font-medium ${closed ? "text-muted line-through" : ""}`}
      >
        {todo.title}
      </button>
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
        {where(todo) && <code>{where(todo)}</code>}
        {todo.severity && (
          <span
            className={`rounded px-1 ${todo.severity === "important" ? "bg-warning/20 text-warning" : "bg-base-200"}`}
          >
            {todo.severity}
          </span>
        )}
        {source && (
          <button
            type="button"
            aria-label={`From ${source.title}`}
            className="hover:underline"
            onClick={() =>
              useUIStore
                .getState()
                .navigate({ view: "chat", workspaceId: todo.workspaceId, chatId: source.id })
            }
          >
            from {source.title}
          </button>
        )}
        {closed && (
          <span>
            {todo.status === "resolved" ? "Resolved" : "Dismissed"}
            {todo.note ? ` · ${todo.note}` : ""}
          </span>
        )}
      </div>
      {open && todo.detail && <p className="whitespace-pre-wrap text-[12px]">{todo.detail}</p>}
      <div className="flex flex-wrap gap-1">
        {closed ? (
          <button type="button" className="btn btn-xs" onClick={() => setStatus("open")}>
            Reopen
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-xs" onClick={() => setStatus("resolved")}>
              Resolve
            </button>
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={() => setStatus("dismissed")}
            >
              Dismiss
            </button>
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={() =>
                sendToChat(
                  chatId,
                  `Let's discuss this item from the To do list.\n\n${describe(todo)}`,
                  "ask",
                )
              }
            >
              Discuss
            </button>
            {todo.kind === "finding" && (
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() =>
                  sendToChat(
                    chatId,
                    `Please fix this review finding, then mark it done with the forge resolve_todo tool (id ${todo.id}).\n\n${describe(todo)}`,
                    "agent",
                  )
                }
              >
                Fix
              </button>
            )}
          </>
        )}
      </div>
    </li>
  );
}

function Section({
  title,
  items,
  chatId,
  onChange,
}: {
  title: string;
  items: Todo[];
  chatId: string | null;
  onChange: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="px-3 pt-2 text-[11px] font-semibold uppercase text-muted">
        {title} · {items.length}
      </h3>
      <ul className="divide-y divide-base-200">
        {items.map((t) => (
          <Item key={t.id} todo={t} chatId={chatId} onChange={onChange} />
        ))}
      </ul>
    </section>
  );
}

export function TodoTab({
  workspaceId,
  chatId,
  open,
  reload,
}: {
  workspaceId: string;
  /** The chat in view: where Discuss and Fix send. */
  chatId: string | null;
  /** Open items (the panel loads them, for the tab's count). */
  open: Todo[] | null;
  reload: () => void;
}) {
  const [showDone, setShowDone] = useState(false);
  const [closed, setClosed] = useState<Todo[]>([]);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [version, setVersion] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version re-lists after a change
  useEffect(() => {
    if (!showDone) return;
    api
      .todosList(workspaceId, true)
      .then((all) => setClosed(all.filter((t) => t.status !== "open")))
      .catch((e) => reportError("Couldn't load closed items", e));
  }, [workspaceId, showDone, version, open]);

  const changed = () => {
    reload();
    setVersion((v) => v + 1);
  };

  async function add() {
    try {
      await api.todoAdd(workspaceId, {
        kind: "task",
        title: title.trim(),
        detail: detail.trim(),
        file: null,
        line: null,
        severity: null,
      });
      setTitle("");
      setDetail("");
      setAdding(false);
      changed();
    } catch (e) {
      reportError("Couldn't add the item", e);
    }
  }

  const items = open ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex items-center gap-3 px-3 py-2 text-[12px]">
        <span className="text-muted">What AI needs from you</span>
        <span className="flex-1" />
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            className="checkbox checkbox-xs"
            checked={showDone}
            onChange={(e) => setShowDone(e.target.checked)}
          />
          Show done
        </label>
        <button type="button" className="btn btn-xs" onClick={() => setAdding(!adding)}>
          Add
        </button>
      </div>
      {adding && (
        <div className="flex flex-col gap-2 px-3 pb-2">
          <input
            aria-label="Title"
            className="input input-sm"
            placeholder="What needs doing"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            aria-label="Detail"
            className="textarea textarea-sm"
            placeholder="Details (optional)"
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-xs btn-primary self-start"
            disabled={!title.trim()}
            onClick={add}
          >
            Add item
          </button>
        </div>
      )}
      {items.length === 0 && !showDone && (
        <p className="p-4 text-[12px] text-muted">
          Nothing needs you right now. Agents add tasks only you can do or decide, and review
          findings, here.
        </p>
      )}
      <Section
        title="Findings"
        items={items.filter((t) => t.kind === "finding")}
        chatId={chatId}
        onChange={changed}
      />
      <Section
        title="Tasks"
        items={items.filter((t) => t.kind === "task")}
        chatId={chatId}
        onChange={changed}
      />
      {showDone && <Section title="Done" items={closed} chatId={chatId} onChange={changed} />}
    </div>
  );
}
