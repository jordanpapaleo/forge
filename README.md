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

## Other model providers

Settings › Models › Connections adds any provider whose API Claude Code or
Codex can speak, without a Forge update. Endpoints that speak the Anthropic
Messages API (an AI gateway, the Anthropic API, OpenRouter, Ollama) run in
Claude chats. Endpoints that speak OpenAI's Responses API (the OpenAI API,
xAI, Hugging Face, LM Studio) run in OpenAI chats through Codex. Codex no
longer supports the older chat-completions API, so for a provider that only
offers that, such as Gemini directly, use it through OpenRouter or Hugging
Face. Keys are kept in the macOS Keychain.

## Project notes and To do

A workspace can link to a folder of project notes (Edit workspace › Project
notes). That can be a Helm project or any folder. Its chats can read and update
those notes, and each chat starts with a short note on where they are and, for
Helm, how to edit them.

The side panel's **To do** tab lists what the agents need from you, for each
workspace. That covers tasks only you can do or decide, and code review
findings. Agents add and close items through Forge's own MCP tool server (the
app binary run with `--mcp-todos`). Each item can be resolved, dismissed,
discussed in the current chat, or (for findings) fixed by the agent.

New chats start on the model chosen under "New chats use". A workspace can
choose its own default, and a chat keeps the model it last used.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md).
