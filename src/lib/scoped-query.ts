/**
 * Loads data for one workspace and keeps it fresh: reloads when that
 * workspace is refreshed (files changed, a turn finished) and drops any
 * response that arrives after the workspace changed (W6.6, W6.10).
 */
import { useCallback, useEffect, useRef, useState } from "react";

export interface RefreshOptions {
  /** Reload even a throttled query (e.g. right after signing in). */
  force?: boolean;
}

type Listener = (workspaceId: string, options?: RefreshOptions) => void;
const listeners = new Set<Listener>();

/** Tells every scoped query for this workspace to reload. */
export function emitRefresh(workspaceId: string, options?: RefreshOptions) {
  for (const l of listeners) l(workspaceId, options);
}

/** Subscribes to refreshes for any workspace (for views that manage their own loading). */
export function onRefresh(cb: Listener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useScopedQuery<T>(
  key: string,
  workspaceId: string | null,
  load: (workspaceId: string) => Promise<T>,
  options: { minRefreshMs?: number } = {},
) {
  // Data is tagged with the workspace and key it belongs to, and never shown
  // for another (another workspace, or another folder's query).
  const [state, setState] = useState<{ id: string | null; key: string; data: T | null }>({
    id: null,
    key,
    data: null,
  });
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const current = useRef(workspaceId);
  current.current = workspaceId;
  const currentKey = useRef(key);
  currentKey.current = key;
  const loadRef = useRef(load);
  loadRef.current = load;
  // Only the newest request may update the state.
  const latest = useRef(0);
  const lastLoad = useRef(0);
  const minRefreshMs = options.minRefreshMs ?? 0;

  const reload = useCallback(() => {
    const id = current.current;
    const k = currentKey.current;
    if (!id) return;
    const request = ++latest.current;
    lastLoad.current = Date.now();
    const isLatest = () =>
      request === latest.current && current.current === id && currentKey.current === k;
    setLoading(true);
    loadRef
      .current(id)
      .then((value) => {
        if (isLatest()) {
          setState({ id, key: k, data: value });
          setError(null);
        }
      })
      .catch((e) => {
        if (isLatest()) setError(e);
      })
      .finally(() => {
        if (isLatest()) setLoading(false);
      });
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload when the workspace or key changes
  useEffect(() => {
    setError(null);
    reload();
  }, [workspaceId, key, reload]);

  useEffect(
    () =>
      onRefresh((id, opts) => {
        if (id !== current.current) return;
        // Throttled queries (GitHub) skip refreshes inside their window.
        if (!opts?.force && Date.now() - lastLoad.current < minRefreshMs) return;
        reload();
      }),
    [reload, minRefreshMs],
  );

  const data = state.id === workspaceId && state.key === key ? state.data : null;
  return { data, error, loading, reload };
}
