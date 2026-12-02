# Forge

Forge is a desktop workspace for coding agents. It doesn't run its own agent: it
drives the coding-agent CLIs you already use (Claude Code, and OpenAI models
through the Codex CLI) and shows what they do, with chats per workspace, a
changes panel, a terminal, and pull requests.

## Install

**macOS (Apple Silicon):** download the
[latest `.dmg`](../../releases/latest/download/Forge_aarch64.dmg) from the
[Releases](../../releases) page, open it, and drag Forge to Applications.

With Homebrew:

```sh
brew tap jordanpapaleo/forge https://github.com/jordanpapaleo/forge.git
brew install --cask jordanpapaleo/forge/forge
```

**Linux:** `.deb`, `.rpm` and `.AppImage` packages are attached to each release.
They're built by CI and untested.

## Requirements

- [Claude Code](https://docs.claude.com/en/docs/claude-code) (`claude`), signed in, for Claude models.
- The Codex CLI (`brew install codex`) for OpenAI models. Sign in from Settings › Models.
- The GitHub CLI (`gh`) for pull requests.

Forge finds these on your login shell's `PATH`, so an app launched from Finder
sees the same tools as your terminal.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md).
