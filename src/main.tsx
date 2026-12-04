import { applyTypography } from "@jordanpapaleo/voltron-ui";
import { applyTerminalSettings } from "@jordanpapaleo/voltron-ui/terminal";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { registerBundledIcons } from "./lib/bundled-icons";
import { TYPOGRAPHY_DEFAULTS } from "./lib/typography";
import "./styles.css";

registerBundledIcons();
// The saved terminal font is also the app's mono font (`--font-mono`): apply
// it now, so mono text doesn't change font when the terminal or Settings loads.
applyTerminalSettings();
// Shared Typography (Settings › Typography): the chat text follows it.
applyTypography({ defaults: TYPOGRAPHY_DEFAULTS });

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
