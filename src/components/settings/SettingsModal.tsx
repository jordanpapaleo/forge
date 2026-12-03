// Settings window: Voltron's SettingsDialog (sections on the left, content on
// the right), with the shared theme picker and typography controls.
import { Icon } from "@iconify/react";
import {
  SettingRange,
  SettingSelect,
  SettingsDialog,
  ThemePicker,
} from "@jordanpapaleo/voltron-ui";
import { CHAT_SIZE, MONO_FONTS, TERMINAL_SIZE, useSettingsStore } from "../../store/settings";
import { useThemeStore } from "../../store/theme";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { GeneralTab } from "./GeneralTab";
import { GitTab } from "./GitTab";
import { IntegrationsTab } from "./IntegrationsTab";
import { ModelsTab } from "./ModelsTab";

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
    <>
      <SettingRange
        label="Chat text size"
        value={s.chatTextSize}
        min={CHAT_SIZE.min}
        max={CHAT_SIZE.max}
        onChange={(v) => s.setChatTextSize(v).catch(onError)}
      />
      <SettingSelect
        label="Code & terminal font"
        value={s.monoFont}
        options={[...MONO_FONTS]}
        onChange={(v) => s.setMonoFont(v).catch(onError)}
      />
      <SettingRange
        label="Terminal text size"
        value={s.terminalTextSize}
        min={TERMINAL_SIZE.min}
        max={TERMINAL_SIZE.max}
        onChange={(v) => s.setTerminalTextSize(v).catch(onError)}
      />
    </>
  );
}

export function SettingsModal() {
  const close = useUIStore((s) => s.closeSettings);
  return (
    <SettingsDialog
      onClose={close}
      defaultSection={useUIStore.getState().settingsTab ?? "typography"}
    >
      <SettingsDialog.Section id="models" label="Models" icon={icon("uil:brackets-curly")}>
        <ModelsTab />
      </SettingsDialog.Section>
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
