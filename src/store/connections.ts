// Model connections (Settings › Models): the saved list, and what each
// endpoint offered when last checked. Keys never come back from Rust; a
// view only says whether one is saved.
import { create } from "zustand";
import type { Connection } from "../bindings/Connection";
import type { ConnectionCheck } from "../bindings/ConnectionCheck";
import type { ConnectionDraft } from "../bindings/ConnectionDraft";
import type { ConnectionModel } from "../bindings/ConnectionModel";
import type { ConnectionView } from "../bindings/ConnectionView";
import { api } from "../lib/api";
import { reportError } from "./toast";

interface ConnectionsState {
  views: ConnectionView[];
  loaded: boolean;
  /** The last check of each saved connection, by id. */
  checks: Record<string, ConnectionCheck>;
  /** Reads the list and checks each connection in the background. */
  load: () => Promise<void>;
  check: (id: string) => Promise<void>;
  test: (draft: ConnectionDraft) => Promise<ConnectionCheck | null>;
  save: (connection: Connection, key: string | null) => Promise<ConnectionView | null>;
  remove: (id: string) => Promise<boolean>;
}

const draftOf = (c: Connection): ConnectionDraft => ({
  id: c.id,
  style: c.style,
  baseUrl: c.baseUrl,
  signIn: c.signIn,
  key: null,
});

export const useConnectionsStore = create<ConnectionsState>((set, get) => ({
  views: [],
  loaded: false,
  checks: {},
  load: async () => {
    try {
      const views = await api.connectionsList();
      set({ views, loaded: true });
      for (const v of views) void get().check(v.connection.id);
    } catch (e) {
      reportError("Couldn't load model connections", e);
    }
  },
  check: async (id) => {
    const view = get().views.find((v) => v.connection.id === id);
    if (!view) return;
    try {
      const result = await api.connectionTest(draftOf(view.connection));
      set({ checks: { ...get().checks, [id]: result } });
    } catch (e) {
      reportError(`Couldn't check ${view.connection.name}`, e);
    }
  },
  test: async (draft) => {
    try {
      return await api.connectionTest(draft);
    } catch (e) {
      reportError("Couldn't test the connection", e);
      return null;
    }
  },
  save: async (connection, key) => {
    try {
      const view = await api.connectionSave(connection, key);
      const others = get().views.filter((v) => v.connection.id !== view.connection.id);
      const at = get().views.findIndex((v) => v.connection.id === view.connection.id);
      const views = at < 0 ? [...others, view] : get().views.map((v, i) => (i === at ? view : v));
      set({ views });
      void get().check(view.connection.id);
      return view;
    } catch (e) {
      reportError("Couldn't save the connection", e);
      return null;
    }
  },
  remove: async (id) => {
    try {
      await api.connectionDelete(id);
      const { [id]: _gone, ...checks } = get().checks;
      set({ views: get().views.filter((v) => v.connection.id !== id), checks });
      return true;
    } catch (e) {
      reportError("Couldn't remove the connection", e);
      return false;
    }
  },
}));

/** The models a connection offers: the chosen ones, else all it listed. */
export function offeredModels(
  view: ConnectionView,
  check: ConnectionCheck | undefined,
): ConnectionModel[] {
  if (view.connection.models.length > 0) return view.connection.models;
  return check?.reachable ? check.models : [];
}
