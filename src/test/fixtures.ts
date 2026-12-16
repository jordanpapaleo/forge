import type { Chat, StoredEvent } from "@jordanpapaleo/voltron-ui/chat";
import type { WorkspaceView } from "../bindings/WorkspaceView";
import { chatStore } from "../store/chats";
import { handleChat } from "./backend";

export function workspace(overrides: Partial<WorkspaceView> = {}): WorkspaceView {
  return {
    id: "w1",
    name: "reno-fitness-lab",
    modelOverride: null,
    devCommand: null,
    requireSigned: false,
    notes: [],
    pinned: false,
    folders: [
      {
        id: "f1",
        path: "/code/reno-fitness-lab",
        readOnly: false,
        isPrimary: true,
        exists: true,
        gitBranch: "main",
      },
      {
        id: "f2",
        path: "/code/rfl-infra",
        readOnly: false,
        isPrimary: false,
        exists: true,
        gitBranch: null,
      },
    ],
    ...overrides,
  };
}

export function chat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: "c1",
    scope: "w1",
    title: "OAuth consent screen",
    runtime: "claude-code",
    runtimeSessionId: null,
    model: null,
    connection: null,
    status: "idle",
    primaryFolder: null,
    folders: [],
    updatedAt: new Date().toISOString(),
    extra: null,
    ...overrides,
  };
}

/** A chat linked to a pull request (Forge keeps the link in `extra`). */
export function prChat(
  pr: { prNumber: number; prUrl?: string | null; prState?: string | null },
  overrides: Partial<Chat> = {},
): Chat {
  return chat({
    extra: { prNumber: pr.prNumber, prUrl: pr.prUrl ?? null, prState: pr.prState ?? null },
    ...overrides,
  });
}

/**
 * Puts chat records in the shared chat store (as the workspace load does), so
 * the left nav, the panels and the chat view all see them.
 */
export function seedChats(...chats: Chat[]) {
  for (const c of chats) chatStore().upsertChat(c);
}

/** A stored chat event. */
export const stored = (seq: number, event: StoredEvent["event"]): StoredEvent => ({
  seq,
  at: "2026-12-03T10:00:00Z",
  event,
});

export const userMsg = (text: string, seq: number) =>
  stored(seq, { type: "userMessage", text, queued: false, attachments: [] });

export const unsigned = {
  enabled: false,
  format: "Gpg" as const,
  program: null,
  keyConfigured: false,
  onePassword: false,
};

export const turnDone = (seq: number, usage: Partial<Record<string, number>> = {}) =>
  stored(seq, {
    type: "turnFinished",
    inputTokens: 1,
    outputTokens: 1,
    contextWindow: 10,
    costUsd: 0,
    stopped: false,
    requestInputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...usage,
  });

/** An edit step the agent made (started and finished). */
export const editStep = (seq: number, target: string, linesAdded = 1, linesRemoved = 0) => [
  stored(seq, { type: "stepStarted", stepId: `s${seq}`, kind: "Edited", target, toolName: "Edit" }),
  stored(seq + 1, {
    type: "stepFinished",
    stepId: `s${seq}`,
    status: "Done",
    linesAdded,
    linesRemoved,
    outputExcerpt: "",
  }),
];

const histories = new Map<string, { chat: Chat; events: StoredEvent[] }>();

/**
 * Loads a chat with its history into the shared chat store through the fake
 * engine (`chat_get`, `chat_events`, `chat_pending_access`).
 */
export async function loadChat(c: Chat, events: StoredEvent[] = []) {
  histories.set(c.id, { chat: c, events });
  const of = (args: Record<string, unknown>) => histories.get(args.id as string);
  handleChat("chat_get", (args) => of(args)?.chat);
  handleChat("chat_events", (args) => of(args)?.events ?? []);
  handleChat("chat_pending_access", () => []);
  await chatStore().load(c.id);
}
