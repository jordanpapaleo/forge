// Settings › Models › AI gateway: the address, a Test button, and what the
// gateway offered. Claude Code chats can then run on it (composer model menu).
import { useEffect, useState } from "react";
import { useGatewayStore } from "../../store/gateway";

export function GatewayCard() {
  const url = useGatewayStore((s) => s.url);
  const status = useGatewayStore((s) => s.status);
  const load = useGatewayStore((s) => s.load);
  const test = useGatewayStore((s) => s.test);
  const disconnect = useGatewayStore((s) => s.disconnect);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (url) setDraft(url);
  }, [url]);

  async function runTest() {
    setTesting(true);
    await test(draft);
    setTesting(false);
  }

  const setUp = url !== null || editing;
  return (
    <section
      aria-label="AI gateway"
      className="flex flex-col gap-3 rounded-lg border border-subtle p-4"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold">AI gateway</span>
        {url && (
          <button type="button" className="btn btn-xs" onClick={disconnect}>
            Disconnect
          </button>
        )}
      </div>
      {setUp ? (
        <div className="flex items-center gap-2">
          <input
            aria-label="Gateway address"
            className="input input-sm flex-1 font-mono"
            placeholder="https://your-gateway.example.com"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
          />
          <button
            type="button"
            className="btn btn-xs"
            disabled={testing || !draft.trim()}
            onClick={runTest}
          >
            Test
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-xs btn-primary self-start"
          onClick={() => setEditing(true)}
        >
          Set up gateway
        </button>
      )}
      {status?.reachable && (
        <div className="flex items-center gap-2 font-medium">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-success" />
          <span>{`Reachable · ${status.models.length} Claude models`}</span>
        </div>
      )}
      {status && !status.reachable && status.error && (
        <div className="flex items-start gap-2 text-[12px]">
          <span aria-hidden="true" className="mt-1 h-2 w-2 rounded-full bg-error" />
          <span>{status.error}</span>
        </div>
      )}
      <p className="text-[12px] text-muted">
        Run Claude Code chats through an Anthropic-compatible AI gateway (for example your
        company's) instead of your Claude login. Pick a model under "Claude · Gateway" in the
        composer. Forge sends the placeholder key "unused", so the gateway has to identify you
        another way, such as your network or VPN.
      </p>
    </section>
  );
}
