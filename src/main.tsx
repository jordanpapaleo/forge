import { applyTypography } from "@jordanpapaleo/voltron-ui";
import { applyTerminalSettings } from "@jordanpapaleo/voltron-ui/terminal";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { registerBundledIcons } from "./lib/bundled-icons";
import "./styles.css";

registerBundledIcons();
// The saved terminal font is also the app's mono font (`--font-mono`): apply
// it now, so mono text doesn't change font when the terminal or Settings loads.
applyTerminalSettings();
// Shared Typography (Settings › Typography), on the library's defaults
// (14px / 1.6 / system): the chat text follows it.
applyTypography();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
