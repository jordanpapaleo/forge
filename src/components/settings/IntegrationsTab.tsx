// Settings › Integrations: the user's ~/.agents config (skills, sub-agents,
// commands, AGENTS.md) and how each reaches Claude Code. Helm, Judgement and
// MCP servers arrive with the integrations plan.
import type { AgentsConfig, AgentsItem as Item } from "@jordanpapaleo/voltron-ui/chat";
import { useCallback, useEffect, useState } from "react";
import { chatBackend } from "../../store/chats";
import { reportError, useToastStore } from "../../store/toast";

function ItemList({ title, items }: { title: string; items: Item[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="mb-1 text-[12px] font-medium">
        {title} ({items.length})
      </p>
      <ul className="flex flex-col gap-0.5">
        {items.map((i) => (
          <li key={i.name} className="flex items-center justify-between gap-2 text-[12px]">
            <span className="truncate font-mono" title={i.path}>
              {i.name}
            </span>
            <span className={i.source === "Forge" ? "text-primary" : "text-muted"}>
              {i.source === "Forge" ? "loaded by Forge" : "via ~/.claude"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AgentsConfigSection() {
  const [cfg, setCfg] = useState<AgentsConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    chatBackend()
      .agentsConfig()
      .then(setCfg)
      .catch((e) => reportError("Couldn't read ~/.agents", e));
  }, []);
  useEffect(load, [load]);

  async function reload() {
    setBusy(true);
    try {
      setCfg(await chatBackend().agentsReload());
      useToastStore
        .getState()
        .showToast("Skills reloaded — chats pick them up on their next message", "info");
    } catch (e) {
      reportError("Couldn't reload skills", e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Your agent config"
      className="flex flex-col gap-3 rounded-lg border border-subtle p-4"
    >
      <div className="flex items-center justify-between">
        <div>
          <div className="font-semibold">Your agent config</div>
          <div className="font-mono text-[11px] text-muted">{cfg?.root ?? "~/.agents"}</div>
        </div>
        <button type="button" className="btn btn-xs" disabled={busy} onClick={reload}>
          Reload skills
        </button>
      </div>
      {!cfg ? (
        <span role="status" aria-label="Loading" className="loading loading-spinner loading-sm" />
      ) : !cfg.exists ? (
        <p className="text-[12px] text-muted">
          No ~/.agents folder. Put skills in ~/.agents/skills and Forge loads them into every chat.
        </p>
      ) : (
        <>
          <ItemList title="Skills" items={cfg.skills} />
          <ItemList title="Sub-agents" items={cfg.agents} />
          <ItemList title="Commands" items={cfg.commands} />
          {cfg.agentsMd && (
            <p className="text-[12px] text-muted">
              AGENTS.md —{" "}
              {cfg.agentsMd.imported
                ? "imported by ~/.claude/CLAUDE.md"
                : "loaded by Forge into every chat"}
            </p>
          )}
          <p className="text-[11px] text-muted">
            Items not linked into ~/.claude are added by Forge (named <code>agents:…</code>). Forge
            never changes ~/.agents or ~/.claude.
          </p>
        </>
      )}
    </section>
  );
}

export function IntegrationsTab() {
  return (
    <div className="flex flex-col gap-4 text-sm">
      <AgentsConfigSection />
      <p className="text-[12px] text-muted">
        Helm, Judgement and MCP servers arrive with the integrations plan.
      </p>
    </div>
  );
}
