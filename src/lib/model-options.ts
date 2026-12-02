// Every model Forge can run, for the composer, "New chats use" and a
// workspace's default: Claude, OpenAI (Codex), and each connection's models
// under "<name> · Claude Code" or "<name> · Codex".
import { useEffect } from "react";
import type { MenuOption } from "../components/menu/MenuButton";
import { useCodexStore } from "../store/codex";
import { offeredModels, useConnectionsStore } from "../store/connections";
import { useUIStore } from "../store/ui";
import { choiceKey, type Runtime } from "./models";
import { agentFor } from "./presets";

export const CLAUDE_MODELS: { id: string | null; label: string }[] = [
  { id: null, label: "Default model" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
];

export const SIGN_IN = "sign-in";

/** Options valued by choice key. `only` limits them to one agent (a started chat). */
export function useModelOptions(only?: Runtime): MenuOption<string>[] {
  const codex = useCodexStore((s) => s.status);
  const loadCodex = useCodexStore((s) => s.load);
  const views = useConnectionsStore((s) => s.views);
  const checks = useConnectionsStore((s) => s.checks);
  const openSettings = useUIStore((s) => s.openSettings);
  useEffect(() => {
    loadCodex();
  }, [loadCodex]);
  useEffect(() => {
    if (!useConnectionsStore.getState().loaded) void useConnectionsStore.getState().load();
  }, []);

  const connectionGroups = (runtime: Runtime) => {
    const out: MenuOption<string>[] = [];
    const style = runtime === "claude-code" ? "anthropic" : "openai";
    for (const v of views.filter((v) => v.connection.style === style)) {
      const group = `${v.connection.name} · ${agentFor(style)}`;
      for (const m of offeredModels(v, checks[v.connection.id])) {
        out.push({
          value: choiceKey({ runtime, model: m.id, connection: v.connection.id }),
          label: m.label,
          group,
        });
      }
    }
    return out;
  };

  const options: MenuOption<string>[] = [];
  if (!only || only === "claude-code") {
    for (const m of CLAUDE_MODELS) {
      options.push({
        value: choiceKey({ runtime: "claude-code", model: m.id, connection: null }),
        label: m.label,
        group: "Claude",
      });
    }
    options.push(...connectionGroups("claude-code"));
  }
  if ((!only || only === "codex") && codex) {
    if (!codex.installed || !codex.signedIn) {
      options.push({
        value: SIGN_IN,
        label: "Sign in with ChatGPT…",
        group: "OpenAI",
        onSelect: () => openSettings("models"),
      });
    } else {
      const def = codex.models.find((m) => m.isDefault);
      options.push({
        value: choiceKey({ runtime: "codex", model: null, connection: null }),
        label: def ? `Default (${def.label})` : "Default model",
        group: "OpenAI",
      });
      for (const m of codex.models) {
        options.push({
          value: choiceKey({ runtime: "codex", model: m.id, connection: null }),
          label: m.label,
          group: "OpenAI",
        });
      }
    }
  }
  if (!only || only === "codex") options.push(...connectionGroups("codex"));
  return options;
}
