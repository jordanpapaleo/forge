#!/usr/bin/env python3
"""Shrink a recorded Claude Code stream for use as a test fixture.

Keeps at most one hook event (output truncated), trims the init event's long
lists, and replaces the recording directory with /fixture."""
import json, sys

path, root = sys.argv[1], sys.argv[2]
out, kept_hook = [], False
for line in open(path):
    line = line.replace(root, "/fixture")
    e = json.loads(line)
    if e.get("type") == "system" and str(e.get("subtype", "")).startswith("hook_"):
        if kept_hook:
            continue
        kept_hook = True
        for k in ("output", "stdout", "stderr"):
            if isinstance(e.get(k), str):
                e[k] = e[k][:80]
    if e.get("type") == "system" and e.get("subtype") == "init":
        e["skills"] = e.get("skills", [])[:3]
        e["slash_commands"] = e.get("slash_commands", [])[:3]
        e["tools"] = e.get("tools", [])[:12]
        e["plugins"] = e.get("plugins", [])[:2]
        e["agents"] = e.get("agents", [])[:2]
        e["mcp_servers"] = e.get("mcp_servers", [])[:2]
        e.pop("memory_paths", None)
    out.append(json.dumps(e))
open(path, "w").write("\n".join(out) + "\n")
