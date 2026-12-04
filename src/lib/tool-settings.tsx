// Settings sections that come with Voltron's tools: the Chat tool brings
// Models, the Terminal tool brings Terminal. Forge's chat lives in the main
// area rather than a dock, but its settings are the Chat tool's, so Models
// keeps Forge's own default model (saved in Forge's settings, not the tool's).

import { Icon } from "@iconify/react";
import {
  type ToolDefinition,
  type ToolSettings,
  toolSettingsSections,
} from "@jordanpapaleo/voltron-ui";
import { chatTool, ModelsSection } from "@jordanpapaleo/voltron-ui/chat";
import { terminalTool } from "@jordanpapaleo/voltron-ui/terminal";
import { chatBackend, chatStore } from "../store/chats";
import { NO_WORKSPACE } from "../store/panel";
import { useSettingsStore } from "../store/settings";
import { reportError } from "../store/toast";
import { forgeTerminalBackend } from "./terminal";

const icon = (name: string) => <Icon icon={name} className="h-4 w-4" aria-hidden="true" />;

/** Settings › Models: agents, Codex sign-in, connections and the app's default model. */
function ForgeModelsSection() {
  const defaultModel = useSettingsStore((s) => s.defaultModel);
  const setDefaultModel = useSettingsStore((s) => s.setDefaultModel);
  return (
    <ModelsSection
      backend={chatBackend()}
      appName="Forge"
      defaultModel={defaultModel}
      onDefaultModelChange={(key) =>
        setDefaultModel(key).catch((e) => reportError("Couldn't save", e))
      }
      defaultModelNote="A workspace can use its own default (Edit workspace). A chat keeps the model it last used."
      onError={reportError}
    />
  );
}

/** The tools whose settings Forge shows (Chat and Terminal). */
export function forgeSettingsTools(): ToolDefinition[] {
  const chat = chatTool({
    backend: chatBackend(),
    store: chatStore(),
    scope: NO_WORKSPACE,
    appName: "Forge",
    onError: reportError,
  });
  const terminal = terminalTool({ backend: forgeTerminalBackend, scope: NO_WORKSPACE });
  return [
    {
      ...chat,
      settings: {
        id: "models",
        label: "Models",
        icon: icon("uil:brackets-curly"),
        render: () => <ForgeModelsSection />,
      },
    },
    {
      ...terminal,
      settings: terminal.settings && { ...terminal.settings, icon: icon("uil:window") },
    },
  ];
}

/** The tools' sections, in order; render each as a `<SettingsDialog.Section>`. */
export function forgeToolSettings(): ToolSettings[] {
  return toolSettingsSections(forgeSettingsTools());
}
