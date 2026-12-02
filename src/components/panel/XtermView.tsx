// A live terminal attached to a Rust PTY session: replays the session's
// buffer, then streams output; keystrokes and size go back to Rust.
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { api } from "../../lib/api";
import { subscribeTerm } from "../../lib/terminal-events";
import { reportError } from "../../store/toast";

function cssVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function XtermView({ sessionId }: { sessionId: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const term = new Terminal({
      fontFamily: cssVar("--mono-font", "ui-monospace, monospace"),
      fontSize: Number.parseInt(cssVar("--terminal-font-size", "13"), 10) || 13,
      cursorBlink: true,
      theme: {
        background: cssVar("--color-base-100", "#1d232a"),
        foreground: cssVar("--color-base-content", "#e5e7eb"),
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    if (host.current) term.open(host.current);
    // Subscribe before fetching the buffer; hold live output until it's written.
    let replayed = false;
    const held: string[] = [];
    const unsubscribe = subscribeTerm(sessionId, (data) => {
      if (replayed) term.write(data);
      else held.push(data);
    });
    api
      .termBuffer(sessionId)
      .then((buffer) => {
        if (buffer) term.write(buffer);
      })
      .catch((e) => reportError("Couldn't load the terminal", e))
      .finally(() => {
        replayed = true;
        for (const d of held) term.write(d);
      });
    const input = term.onData((data) => {
      api.termWrite(sessionId, data).catch((e) => reportError("Terminal input failed", e));
    });
    const resize = () => {
      try {
        fit.fit();
        api.termResize(sessionId, term.cols, term.rows).catch(() => {});
      } catch {
        /* not laid out yet */
      }
    };
    const observer = new ResizeObserver(resize);
    if (host.current) observer.observe(host.current);
    resize();
    return () => {
      observer.disconnect();
      input.dispose();
      unsubscribe();
      term.dispose();
    };
  }, [sessionId]);
  return <div ref={host} className="h-full w-full px-2 py-1" />;
}
