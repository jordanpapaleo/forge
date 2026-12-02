# Forge — UI mocks

Exported from the Forge design canvas: https://claude.ai/artifact/8bEUcHS2jFBQ5XyFkDoUEm
Companion to `forge/thinking/forge-master-plan.md` (workflow IDs W1–W15 below refer to it).

## Folders

- `screenshots/` — PNGs at 2× (2880×1800) of every screen and key state.
- `html/` — standalone, clickable versions of each screen. Open any file in a browser; no server or network needed (fonts fall back to system fonts offline). Links between screens work (gear → Settings, + → Setup, Open workspace → Main).
- `source/` — the original canvas files (`*.dc.html` + `canvas.json`) for re-importing or editing.

## Screens

| Screenshot | Screen | Workflows |
|---|---|---|
| 01-workspace-terminal | Workspace, Terminal tab | W1, W5, W6, W7 |
| 02-workspace-changes | Workspace, Changes tab | W9 |
| 03-workspace-files | Workspace, Files tab (multi-root) | W11 |
| 04-workspace-browser | Workspace, Browser tab (agent testing) | W8 |
| 05-workspace-pull-request | Workspace, PR tab — open PR #142 | W10 |
| 06-workspace-no-pull-request | PR tab — rfl-infra, no PR yet | W10 |
| 07-chat-sent-message | Sent follow-up, right-aligned and queued | W5 |
| 08-left-panel-closed | Left panel collapsed to the icon rail | W1 |
| 09-left-panel-closed-flyout | Rail workspace flyout | W1, W4 |
| 10–12-setup-* | First-run setup, steps 1–3 | W2, W3, W4, W12, W13 |
| 13–17-settings-* | Settings: Models, Integrations, Typography, Themes, General | W14, W3, W12, W13, W15 |
| 18-settings-themes-light | Themes tab with Light selected (live preview) | W15 |

## Interactive bits in `html/`

- Right panel tabs, left/right panel toggles, rail flyouts.
- Chat composer: Enter sends, Shift+Enter newline; sent messages persist in browser storage.
- PR repo switcher; Setup stepper (Continue / Back); Settings tabs and live theme switching.

Mock data (repos, PRs, reviewers, terminal output) is illustrative only.
