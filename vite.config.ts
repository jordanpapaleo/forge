/// <reference types="vitest" />

import voltronDevReload from "@jordanpapaleo/voltron-ui/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  // voltronDevReload: reload when the linked Voltron UI stylesheet changes (dev only).
  plugins: [react(), tailwindcss(), voltronDevReload()],
  // Voltron UI is linked from ../voltron-ui during development; use one React,
  // and one TipTap/ProseMirror for the Editor's markdown files (the library's
  // `markdown` entry; its packages are peers installed here).
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "@tauri-apps/api",
      "@tiptap/core",
      "@tiptap/pm",
      "@tiptap/react",
      "@tiptap/starter-kit",
      "@tiptap/extension-code-block-lowlight",
      "@tiptap/extension-highlight",
      "@tiptap/extension-image",
      "@tiptap/extension-paragraph",
      "@tiptap/extension-placeholder",
      "@tiptap/extension-table",
      "@tiptap/extension-table-cell",
      "@tiptap/extension-table-header",
      "@tiptap/extension-table-row",
      "@tiptap/extension-task-item",
      "@tiptap/extension-task-list",
      "tiptap-markdown",
      "markdown-it",
      "markdown-it-task-lists",
      "lowlight",
      "mermaid",
      "dompurify",
      "prosemirror-model",
      "prosemirror-state",
      "prosemirror-view",
      "prosemirror-transform",
      "prosemirror-markdown",
    ],
  },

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
