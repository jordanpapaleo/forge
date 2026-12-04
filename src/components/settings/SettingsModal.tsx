// Settings window: Voltron's SettingsDialog (sections on the left, content on
// the right): the library's common sections in their shared order (General,
// Typography, Themes, Models, Terminal), then Forge's (Git, Integrations).
import { Icon } from "@iconify/react";
import {
  orderSettingsSections,
  SettingsDialog,
  type ToolSettings,
  themesSettingsSection,
  typographySettingsSection,
} from "@jordanpapaleo/voltron-ui";
import { useMemo } from "react";
import { forgeToolSettings } from "../../lib/tool-settings";
import { TYPOGRAPHY_DEFAULTS } from "../../lib/typography";
import { useThemeStore } from "../../store/theme";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { GeneralTab } from "./GeneralTab";
import { GitTab } from "./GitTab";
import { IntegrationsTab } from "./IntegrationsTab";

const icon = (name: string) => <Icon icon={name} className="h-4 w-4" aria-hidden="true" />;

export function SettingsModal() {
  const close = useUIStore((s) => s.closeSettings);
  const themeId = useThemeStore((s) => s.themeId);
  const setTheme = useThemeStore((s) => s.setTheme);
  // The tools' own sections: Chat's Models, Terminal's Terminal.
  const toolSections = useMemo(forgeToolSettings, []);
  const sections: ToolSettings[] = orderSettingsSections([
    { id: "git", label: "Git", icon: icon("uil:code-branch"), render: () => <GitTab /> },
    {
      id: "integrations",
      label: "Integrations",
      icon: icon("uil:link"),
      render: () => <IntegrationsTab />,
    },
    ...toolSections,
    themesSettingsSection({
      value: themeId,
      onChange: (id) => setTheme(id).catch((e) => reportError("Couldn't save the theme", e)),
    }),
    typographySettingsSection({ defaults: TYPOGRAPHY_DEFAULTS }),
    { id: "general", label: "General", icon: icon("uil:cog"), render: () => <GeneralTab /> },
  ]);
  return (
    <SettingsDialog onClose={close} defaultSection={useUIStore.getState().settingsTab ?? "general"}>
      {sections.map((t) => (
        <SettingsDialog.Section key={t.id} id={t.id} label={t.label} icon={t.icon}>
          {t.render()}
        </SettingsDialog.Section>
      ))}
    </SettingsDialog>
  );
}
