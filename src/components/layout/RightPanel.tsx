// Right side panel: tab bar (Changes, Terminal, Browser, PR, Files). Tab
// contents arrive with the side-panel plan; for now each shows a placeholder.
import { useRef } from "react";
import { type RightTab, useLayoutStore } from "../../store/layout";

const TABS: { id: RightTab; label: string }[] = [
  { id: "changes", label: "Changes" },
  { id: "terminal", label: "Terminal" },
  { id: "browser", label: "Browser" },
  { id: "pr", label: "PR" },
  { id: "files", label: "Files" },
];

export function RightPanel() {
  const tab = useLayoutStore((s) => s.rightTab);
  const setTab = useLayoutStore((s) => s.setRightTab);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (delta: number) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(i + delta + TABS.length) % TABS.length];
    setTab(next.id);
    refs.current[next.id]?.focus();
  };
  return (
    <aside aria-label="Side panel" className="flex h-full min-w-0 flex-col">
      <div
        role="tablist"
        aria-label="Side panel tabs"
        className="flex h-10 shrink-0 items-end gap-4 border-b border-subtle px-3"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") move(1);
              if (e.key === "ArrowLeft") move(-1);
            }}
            className={`-mb-px border-b-2 pb-2 text-[13px] ${tab === t.id ? "border-primary font-semibold" : "border-transparent text-muted"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        className="flex flex-1 items-center justify-center p-6 text-sm text-muted"
      >
        {TABS.find((t) => t.id === tab)?.label} arrives with the side-panel plan.
      </div>
    </aside>
  );
}
