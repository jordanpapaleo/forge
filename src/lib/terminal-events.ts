/**
 * Routes `term-output` / `term-exit` events from Rust to the views that care.
 * One Tauri listener for the app; views subscribe by session id.
 */
import { listen } from "@tauri-apps/api/event";

type Output = (data: string) => void;
const outputs = new Map<string, Set<Output>>();
const exits = new Set<(id: string, code: number | null) => void>();

export function subscribeTerm(id: string, onData: Output): () => void {
  const set = outputs.get(id) ?? new Set();
  set.add(onData);
  outputs.set(id, set);
  return () => {
    set.delete(onData);
  };
}

export function onTermExit(cb: (id: string, code: number | null) => void): () => void {
  exits.add(cb);
  return () => {
    exits.delete(cb);
  };
}

export function dispatchTermOutput(id: string, data: string) {
  for (const cb of outputs.get(id) ?? []) cb(data);
}

export function dispatchTermExit(id: string, code: number | null) {
  for (const cb of exits) cb(id, code);
}

let listening: Promise<() => void> | null = null;

/**
 * Subscribes once to terminal events from Rust. Safe to call repeatedly
 * (React StrictMode runs effects twice in dev): later calls share the first
 * registration, so each chunk of output is delivered exactly once.
 */
export function listenToTerminals(): Promise<() => void> {
  listening ??= (async () => {
    const offOut = await listen<{ id: string; data: string }>("term-output", ({ payload }) =>
      dispatchTermOutput(payload.id, payload.data),
    );
    const offExit = await listen<{ id: string; code: number | null }>("term-exit", ({ payload }) =>
      dispatchTermExit(payload.id, payload.code),
    );
    return () => {
      offOut();
      offExit();
      listening = null;
    };
  })();
  return listening;
}
