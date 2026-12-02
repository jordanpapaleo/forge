#!/usr/bin/env python3
"""Drive `claude -p` in stream-json mode and record its stdout as a fixture.

Usage: record-claude.py OUT.jsonl CWD SCRIPT.json [-- extra claude args]

SCRIPT.json is a list of steps:
  {"send": "text" | [content blocks]}   write a user message to stdin
  {"wait": "result"}                    wait for the next `result` event
  {"wait_tool": "Bash"}                 wait until a tool_use of that name appears
  {"control": {...}}                    write a control_request line
  {"signal": "INT"}                     send SIGINT to claude
  {"sleep": seconds}
The recorder closes stdin at the end and waits (60s max) for exit.
"""
import json, os, signal, subprocess, sys, threading, time, queue

out_path, cwd, script_path = sys.argv[1:4]
extra = sys.argv[5:] if len(sys.argv) > 4 and sys.argv[4] == "--" else []
steps = json.load(open(script_path))
cmd = ["claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", *extra]
proc = subprocess.Popen(cmd, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)
events: "queue.Queue[dict]" = queue.Queue()
out = open(out_path, "w")

def reader():
    for line in proc.stdout:
        out.write(line); out.flush()
        try: events.put(json.loads(line))
        except Exception: pass
    events.put({"type": "__eof__"})
threading.Thread(target=reader, daemon=True).start()

def wait_for(pred, timeout=180):
    end = time.time() + timeout
    while time.time() < end:
        try: e = events.get(timeout=1)
        except queue.Empty: continue
        if e.get("type") == "__eof__": print("  EOF while waiting"); return None
        if pred(e): return e
    print("  TIMEOUT"); return None

for step in steps:
    if "send" in step:
        content = step["send"]
        proc.stdin.write(json.dumps({"type": "user", "message": {"role": "user", "content": content}}) + "\n"); proc.stdin.flush()
        print("  sent user message")
    elif "control" in step:
        proc.stdin.write(json.dumps(step["control"]) + "\n"); proc.stdin.flush(); print("  sent control", step["control"].get("request", {}).get("subtype"))
    elif step.get("wait") == "result":
        e = wait_for(lambda e: e.get("type") == "result")
        print("  result:", e and {k: e.get(k) for k in ("subtype", "is_error", "num_turns")}, (e or {}).get("result", "")[:160] if e else "")
    elif "wait_tool" in step:
        name = step["wait_tool"]
        e = wait_for(lambda e: e.get("type") == "assistant" and any(c.get("type") == "tool_use" and c.get("name") == name for c in e["message"]["content"]))
        print("  saw tool_use", name if e else None)
    elif "signal" in step:
        proc.send_signal(getattr(signal, "SIG" + step["signal"])); print("  sent SIG" + step["signal"])
    elif "sleep" in step:
        time.sleep(step["sleep"])
proc.stdin.close()
try: proc.wait(timeout=60)
except subprocess.TimeoutExpired: proc.kill(); print("  killed after timeout")
err = proc.stderr.read().strip()
print("  exit", proc.returncode, ("stderr: " + err[:300]) if err else "")
