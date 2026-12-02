// The Codex CLI's status and the account's OpenAI models. Loaded once and
// shared by Settings › Models and the composer's model picker.
import { create } from "zustand";
import type { CodexStatus } from "../bindings/CodexStatus";
import { api } from "../lib/api";
import { reportError } from "./toast";

interface CodexState {
  status: CodexStatus | null;
  signingIn: boolean;
  /** The sign-in page, once Codex printed it (in case the browser didn't open). */
  signInUrl: string | null;
  cancelSignIn: () => Promise<void>;
  /** Loads the status once; `force` asks Codex again. */
  load: (force?: boolean) => Promise<CodexStatus | null>;
  /** Runs `codex login` (browser) and refreshes the status. */
  signIn: () => Promise<void>;
}

let inflight: Promise<CodexStatus | null> | null = null;

export const useCodexStore = create<CodexState>((set, get) => ({
  status: null,
  signingIn: false,
  signInUrl: null,
  cancelSignIn: async () => {
    await api.codexSignInCancel().catch(() => {});
  },
  load: async (force = false) => {
    if (!force && get().status) return get().status;
    if (!force && inflight) return inflight;
    inflight = api
      .codexStatus()
      .then((status) => {
        set({ status });
        return status;
      })
      .catch((e) => {
        reportError("Couldn't check Codex", e);
        return null;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  },
  signIn: async () => {
    set({ signingIn: true, signInUrl: null });
    const poll = setInterval(() => {
      api
        .codexSignInUrl()
        .then((url) => url && set({ signInUrl: url }))
        .catch(() => {});
    }, 500);
    try {
      set({ status: await api.codexSignIn() });
    } catch (e) {
      if (String(e) !== "Sign-in cancelled.") reportError("Couldn't sign in with ChatGPT", e);
    } finally {
      clearInterval(poll);
      set({ signingIn: false, signInUrl: null });
    }
  },
}));
