// Fake Tauri backend for tests. Tests register handlers per command and can
// inspect `calls`; `emit` delivers a window event to whoever `listen`ed for it.
// Reset between tests by `resetBackend()` (called in setup).

type Handler = (args: Record<string, unknown>) => unknown;
type Listener = (event: { payload: unknown }) => void;

export const backend: {
  calls: { cmd: string; args: Record<string, unknown> }[];
  handlers: Record<string, Handler>;
  listeners: Record<string, Set<Listener>>;
} = { calls: [], handlers: {}, listeners: {} };

export function resetBackend() {
  backend.calls = [];
  backend.handlers = {};
  backend.listeners = {};
}

export function handle(cmd: string, handler: Handler) {
  backend.handlers[cmd] = handler;
}

/** The chat plugin's commands are `plugin:voltron-chat|<name>`. */
export const chatCmd = (name: string) => `plugin:voltron-chat|${name}`;

/** Handles a chat plugin command. */
export function handleChat(name: string, handler: Handler) {
  handle(chatCmd(name), handler);
}

/** Calls of one command (chat plugin names via `chatCmd`). */
export const callsOf = (cmd: string) => backend.calls.filter((c) => c.cmd === cmd);

export function listenFor(name: string, listener: Listener): () => void {
  let set = backend.listeners[name];
  if (!set) {
    set = new Set();
    backend.listeners[name] = set;
  }
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

/** Delivers a window event (as Rust's `emit` would). */
export function emit(name: string, payload: unknown) {
  for (const l of backend.listeners[name] ?? []) l({ payload });
}
