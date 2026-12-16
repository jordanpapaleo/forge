/// <reference types="vitest" />

import voltronDevReload from "@jordanpapaleo/voltron-ui/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  // voltronDevReload: one copy of each package Forge shares with the linked
  // Voltron UI (React, TipTap, ProseMirror…; `resolve.dedupe`, dev and build),
  // and a reload when its stylesheet changes (dev only).
  plugins: [react(), tailwindcss(), voltronDevReload()],
  // Tauri expects a fixed port and must see Rust errors.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: {
      ignored: ["**/src-tauri/**", "**/.history/**", "**/.claude/**"],
    },
  },
  test: {
    // Run the linked Voltron UI through Vite so mocks and dedupe apply to it too.
    server: { deps: { inline: [/@jordanpapaleo\/voltron-ui/, /voltron-ui\/dist/] } },
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    globals: true,
  },
}));
