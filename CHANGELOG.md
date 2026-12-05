## v2.0.0 — 2026-12-05

- chore(release): accept an exact version (./release.sh X.Y.Z)
- chore(brand): new app icon and favicon
- feat(center): main area is a Dock with Terminal under +; .md files open in MarkdownEditor
- feat(code): library To do, Files and Editor tools; safe file saving; no main-panel controls
- feat(nav): shared back/forward history; content fills its container
- feat(settings): shared Typography and Settings order; New workspace icon
- feat(layout): left panel is a Voltron Dock
- refactor(panel): side-panel tools come from Voltron; drop Agent, Browser, Dev server
- feat(chat): use Voltron's shared chat plugin and Chat view
- feat(terminal): use Voltron's shared Terminal tool and plugin
- feat(layout): right panel Dock per workspace, shared status, flexible panels
- refactor(settings): build Settings from Voltron's SettingsDialog
- feat(panes): show the main area as a Voltron pane
- refactor(nav): show the Forge name with Voltron's Nav.Title
- feat(layout): adopt Voltron UI frame, side panels and nav

## v0.4.0 — 2026-12-02

- feat: Compact conversation from the Usage tab
- feat: steer a running chat without interrupting it
- feat: the Forge anvil app icon
- feat: a New chat button on every workspace

## v0.3.2 — 2026-12-02

- feat: To do — what AI needs from you, editable by agents

## v0.3.1 — 2026-12-02

- feat: link a workspace to its project notes (a Helm project or any folder)

## v0.3.0 — 2026-12-02

- fix: the GitHub pill opens the workspace's repository and explains its dot
- feat: chat rows show Idle, Working or Needs attention at the far right
- feat: branch name under the chat box; context meter opens Usage
- fix: Files tab shows hidden and git-ignored files (ignored ones dimmed)
- fix: remove Add folder to workspace from the Files tab
- fix: side panel tab order — Terminal, Files, Browser, Usage, Changes, PR
- feat: model connections for any provider, default models, first-run setup

## v0.2.0 — 2026-12-02

- feat: AI gateway connection for Claude chats; confirm before updating

## v0.1.0 — 2026-12-02

- feat: Check for Updates (updater wiring, same as Helm)
- chore: release tooling — release.sh, cask, Linux CI, docs
- feat: OpenAI models via Codex, and cross-model review
- feat: GitHub & git — PR tab, signed commits, gh sign-in
- feat: / menu in the composer for commands and skills
- feat: side panel (changes, terminal, files, usage) and ~/.agents loading
- feat: Forge Phase 1 — app shell, workspaces, Claude Code chat
- docs: add Forge design mocks

# Changelog
