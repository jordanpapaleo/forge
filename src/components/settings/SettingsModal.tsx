// Settings window: Voltron's SettingsDialog (sections on the left, content on
// the right): the tools' own sections (Models, Terminal), then Forge's, with the
// shared theme picker and typography controls.
import { Icon } from "@iconify/react";
import { SettingRange, SettingsDialog, ThemePicker } from "@jordanpapaleo/voltron-ui";
import { useMemo } from "react";
import { forgeToolSettings } from "../../lib/tool-settings";
import { CHAT_SIZE, useSettingsStore } from "../../store/settings";
import { useThemeStore } from "../../store/theme";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { GeneralTab } from "./GeneralTab";
import { GitTab } from "./GitTab";
import { IntegrationsTab } from "./IntegrationsTab";

const icon = (name: string) => <Icon icon={name} className="h-4 w-4" aria-hidden="true" />;

function ThemesTab() {
  const themeId = useThemeStore((s) => s.themeId);
  const setTheme = useThemeStore((s) => s.setTheme);
  return (
    <>
      <p className="text-sm text-muted">
        Shared with Helm and Judgement — pick one and all three match.
      </p>
      <ThemePicker
        value={themeId}
        onChange={(id) => setTheme(id).catch((e) => reportError("Couldn't save the theme", e))}
      />
    </>
  );
}

function TypographyTab() {
  const s = useSettingsStore();
  const onError = (e: unknown) => reportError("Couldn't save the setting", e);
  return (
    <SettingRange
      label="Chat text size"
      value={s.chatTextSize}
      min={CHAT_SIZE.min}
      max={CHAT_SIZE.max}
      onChange={(v) => s.setChatTextSize(v).catch(onError)}
    />
  );
}

export function SettingsModal() {
  const close = useUIStore((s) => s.closeSettings);
  // The tools' own sections: Chat's Models, Terminal's Terminal.
  const toolSections = useMemo(forgeToolSettings, []);
  return (
    <SettingsDialog
      onClose={close}
      defaultSection={useUIStore.getState().settingsTab ?? "typography"}
    >
      {toolSections.map((t) => (
        <SettingsDialog.Section key={t.id} id={t.id} label={t.label} icon={t.icon}>
          {t.render()}
        </SettingsDialog.Section>
      ))}
      <SettingsDialog.Section id="git" label="Git" icon={icon("uil:code-branch")}>
        <GitTab />
      </SettingsDialog.Section>
      <SettingsDialog.Section id="integrations" label="Integrations" icon={icon("uil:link")}>
        <IntegrationsTab />
      </SettingsDialog.Section>
      <SettingsDialog.Section id="typography" label="Typography" icon={icon("uil:pen")}>
        <TypographyTab />
      </SettingsDialog.Section>
      <SettingsDialog.Section id="themes" label="Themes" icon={icon("uil:star")}>
        <ThemesTab />
      </SettingsDialog.Section>
      <SettingsDialog.Section id="general" label="General" icon={icon("uil:cog")}>
        <GeneralTab />
      </SettingsDialog.Section>
    </SettingsDialog>
  );
}
