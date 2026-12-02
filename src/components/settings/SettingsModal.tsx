// Settings window in Helm's modal style: tabs on the left, content on the right.
import { Icon } from "@iconify/react";
import { useRef, useState } from "react";
import { THEMES } from "../../lib/themes";
import { CHAT_SIZE, MONO_FONTS, TERMINAL_SIZE, useSettingsStore } from "../../store/settings";
import { useThemeStore } from "../../store/theme";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { GitTab } from "./GitTab";
import { IntegrationsTab } from "./IntegrationsTab";
import { ModelsTab } from "./ModelsTab";

type Tab = "models" | "git" | "integrations" | "typography" | "themes" | "general";

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "models", label: "Models", icon: "uil:brackets-curly" },
  { id: "git", label: "Git", icon: "uil:code-branch" },
  { id: "integrations", label: "Integrations", icon: "uil:link" },
  { id: "typography", label: "Typography", icon: "uil:pen" },
  { id: "themes", label: "Themes", icon: "uil:star" },
  { id: "general", label: "General", icon: "uil:cog" },
];

function Placeholder({ text }: { text: string }) {
  return <p className="text-sm text-muted">{text}</p>;
}

function ThemesTab() {
  const themeId = useThemeStore((s) => s.themeId);
  const setTheme = useThemeStore((s) => s.setTheme);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        Shared with Helm and Judgement — pick one and all three match.
      </p>
      <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-3">
        {THEMES.map((t) => (
          <label
            key={t.id}
            data-theme={t.id}
            className={`flex cursor-pointer flex-col gap-2 rounded-lg border p-2 ${themeId === t.id ? "border-primary ring-2 ring-primary" : "border-base-300"}`}
          >
            <input
              type="radio"
              name="theme"
              className="sr-only"
              checked={themeId === t.id}
              aria-label={t.name}
              onChange={() =>
                setTheme(t.id).catch((e) => reportError("Couldn't save the theme", e))
              }
            />
            <span aria-hidden="true" className="flex h-12 overflow-hidden rounded bg-base-100">
              <span className="w-1/4 bg-base-200" />
              <span className="flex flex-1 flex-col justify-center gap-1 px-2">
                <span className="h-1.5 w-3/4 rounded bg-base-content/60" />
                <span className="h-2 w-8 rounded bg-primary" />
              </span>
            </span>
            <span className="text-[12px] font-medium">{t.name}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function TypographyTab() {
  const s = useSettingsStore();
  const onError = (e: unknown) => reportError("Couldn't save the setting", e);
  return (
    <div className="flex flex-col gap-5 text-sm">
      <label className="flex flex-col gap-1">
        <span className="font-medium">Chat text size · {s.chatTextSize}px</span>
        <input
          type="range"
          className="range range-sm range-primary"
          aria-label="Chat text size"
          min={CHAT_SIZE.min}
          max={CHAT_SIZE.max}
          value={s.chatTextSize}
          onChange={(e) => s.setChatTextSize(Number(e.target.value)).catch(onError)}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">Code & terminal font</span>
        <select
          className="select select-sm"
          value={s.monoFont}
          onChange={(e) => s.setMonoFont(e.target.value).catch(onError)}
        >
          {MONO_FONTS.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">Terminal text size · {s.terminalTextSize}px</span>
        <input
          type="range"
          className="range range-sm"
          aria-label="Terminal text size"
          min={TERMINAL_SIZE.min}
          max={TERMINAL_SIZE.max}
          value={s.terminalTextSize}
          onChange={(e) => s.setTerminalTextSize(Number(e.target.value)).catch(onError)}
        />
      </label>
    </div>
  );
}

export function SettingsModal() {
  const close = useUIStore((s) => s.closeSettings);
  const [tab, setTab] = useState<Tab>(() => {
    const asked = useUIStore.getState().settingsTab;
    return TABS.some((t) => t.id === asked) ? (asked as Tab) : "typography";
  });
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (delta: number) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(i + delta + TABS.length) % TABS.length];
    setTab(next.id);
    refs.current[next.id]?.focus();
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="flex h-[560px] max-h-full w-[780px] max-w-full overflow-hidden rounded-xl border border-subtle bg-base-100 shadow-2xl"
      >
        <div className="flex w-48 shrink-0 flex-col gap-1 border-r border-subtle bg-base-200/50 p-3">
          <h2 id="settings-title" className="px-2 pb-2 font-semibold">
            Settings
          </h2>
          <div
            role="tablist"
            aria-orientation="vertical"
            aria-label="Settings sections"
            className="flex flex-col gap-0.5"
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
                  if (e.key === "ArrowDown" || e.key === "ArrowRight") move(1);
                  if (e.key === "ArrowUp" || e.key === "ArrowLeft") move(-1);
                }}
                className="nav-row"
                aria-current={tab === t.id ? "page" : undefined}
              >
                <Icon icon={t.icon} className="h-4 w-4" aria-hidden="true" />
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div role="tabpanel" className="relative min-w-0 flex-1 overflow-y-auto p-6">
          <button
            type="button"
            className="workspace-toolbar-button absolute right-3 top-3"
            aria-label="Close settings"
            onClick={close}
          >
            <Icon icon="uil:times" className="h-5 w-5" aria-hidden="true" />
          </button>
          <h3 className="mb-4 text-base font-semibold">{TABS.find((t) => t.id === tab)?.label}</h3>
          {tab === "themes" && <ThemesTab />}
          {tab === "typography" && <TypographyTab />}
          {tab === "models" && <ModelsTab />}
          {tab === "git" && <GitTab />}
          {tab === "integrations" && <IntegrationsTab />}
          {tab === "general" && (
            <Placeholder text="General options arrive with the providers & setup plan." />
          )}
        </div>
      </div>
    </div>
  );
}
