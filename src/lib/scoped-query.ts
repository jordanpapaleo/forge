/**
 * Loads data for one workspace and keeps it fresh: reloads when that
 * workspace is refreshed (files changed, a turn finished) and drops any
 * response that arrives after the workspace changed (W6.6, W6.10).
 */
import { useCallback, useEffect, useRef, useState } from "react";

type Listener = (workspaceId: string) => void;
const listeners = new Set<Listener>();

/** Tells every scoped query for this workspace to reload. */
export function emitRefresh(workspaceId: string) {
  for (const l of listeners) l(workspaceId);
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
) {
  // Data is tagged with the workspace it belongs to and never shown for another.
  const [state, setState] = useState<{ id: string | null; data: T | null }>({
    id: null,
    data: null,
  });
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const current = useRef(workspaceId);
  current.current = workspaceId;
  const loadRef = useRef(load);
  loadRef.current = load;
  // Only the newest request may update the state.
  const latest = useRef(0);

  const reload = useCallback(() => {
    const id = current.current;
    if (!id) return;
    const request = ++latest.current;
    const isLatest = () => request === latest.current && current.current === id;
    setLoading(true);
    loadRef
      .current(id)
      .then((value) => {
        if (isLatest()) {
          setState({ id, data: value });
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
      onRefresh((id) => {
        if (id === current.current) reload();
      }),
    [reload],
  );

  const data = state.id === workspaceId ? state.data : null;
  return { data, error, loading, reload };
}
