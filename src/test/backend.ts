// Fake Tauri backend for tests. Tests register handlers per command and can
// inspect `calls`. Reset between tests by `resetBackend()` (called in setup).

type Handler = (args: Record<string, unknown>) => unknown;

export const backend: {
  calls: { cmd: string; args: Record<string, unknown> }[];
  handlers: Record<string, Handler>;
} = { calls: [], handlers: {} };

export function resetBackend() {
  backend.calls = [];
  backend.handlers = {};
}

export function handle(cmd: string, handler: Handler) {
  backend.handlers[cmd] = handler;
}
