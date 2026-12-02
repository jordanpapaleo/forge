#!/usr/bin/env python3
"""Record a `codex app-server` session as a parser fixture.

Usage: record-codex.py <workspace> <out.jsonl> <scenario>
Scenarios: edit-and-run, interrupt, approval-request.

Lines Forge sends are recorded with a ">> " prefix; everything else is what
Codex wrote. The output is scrubbed: the workspace path becomes /work/ws, the
home folder /Users/me, the hostname host.local, account notifications are dropped, and repeated noise
(MCP startup, rate limits) is kept once so tests still see it."""
import json, os, queue, socket, subprocess, sys, threading, time

ws, out_path, scenario = os.path.realpath(sys.argv[1]), sys.argv[2], sys.argv[3]
home = os.path.expanduser("~")
DROP = {"account/updated", "account/login/completed", "account/rateLimits/updated"}
ONCE = {"mcpServer/startupStatus/updated", "remoteControl/status/changed"}

p = subprocess.Popen(
    ["codex", "app-server"], cwd=ws, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
    stderr=subprocess.DEVNULL, text=True, bufsize=1,
)
q, lines, seen = queue.Queue(), [], set()


def keep(line: str):
    lines.append(line.rstrip("\n"))


def reader():
    for line in p.stdout:
        q.put(json.loads(line))
        keep(line)


threading.Thread(target=reader, daemon=True).start()
next_id = [0]


def write(msg):
    keep(">> " + json.dumps(msg))
    p.stdin.write(json.dumps(msg) + "\n")
    p.stdin.flush()


def request(method, params):
    next_id[0] += 1
    write({"jsonrpc": "2.0", "id": next_id[0], "method": method, "params": params})
    return next_id[0]


def wait(pred, timeout=240):
    end = time.time() + timeout
    while time.time() < end:
        try:
            m = q.get(timeout=1)
        except queue.Empty:
            continue
        if "method" in m and "id" in m:  # a server request: decline / cancel
            decision = "decline" if m["method"].endswith("Approval") else "cancel"
            write({"jsonrpc": "2.0", "id": m["id"], "result": {"decision": decision}})
        if pred(m):
            return m
    sys.exit(f"timed out waiting in scenario {scenario}")


def is_response(i):
    return lambda m: m.get("id") == i and "method" not in m


i = request("initialize", {"clientInfo": {"name": "forge", "version": "0.0.0"}})
wait(is_response(i))
write({"jsonrpc": "2.0", "method": "initialized"})

policy = "untrusted" if scenario == "approval-request" else "never"
i = request("thread/start", {"cwd": ws, "approvalPolicy": policy, "sandbox": "workspace-write"})
thread = wait(is_response(i))["result"]["thread"]["id"]


def turn(text):
    return request("turn/start", {"threadId": thread, "input": [{"type": "text", "text": text}]})


if scenario == "edit-and-run":
    turn("Run `cat a.txt`, then create b.txt containing 'world'. Reply with one short sentence.")
    wait(lambda m: m.get("method") == "turn/completed")
elif scenario == "interrupt":
    turn("Count slowly from 1 to 300, one number per line.")
    started = wait(lambda m: m.get("method") == "turn/started")
    wait(lambda m: m.get("method") == "item/agentMessage/delta", 120)
    request("turn/interrupt", {"threadId": thread, "turnId": started["params"]["turn"]["id"]})
    wait(lambda m: m.get("method") == "turn/completed")
elif scenario == "approval-request":
    turn("Use a shell command to create c.txt containing 'hi'. Don't ask me first; just run it.")
    wait(lambda m: m.get("method") == "turn/completed")
else:
    sys.exit(f"unknown scenario {scenario}")

p.stdin.close()
p.terminate()
time.sleep(0.3)

out = []
for line in lines:
    raw = line[3:] if line.startswith(">> ") else line
    method = json.loads(raw).get("method")
    if method in DROP:
        continue
    if method in ONCE:
        if method in seen:
            continue
        seen.add(method)
    line = line.replace(ws, "/work/ws").replace(home, "/Users/me")
    line = line.replace(socket.gethostname(), "host.local")
    out.append(line)
open(out_path, "w").write("\n".join(out) + "\n")
print(f"{len(out)} lines → {out_path}")
