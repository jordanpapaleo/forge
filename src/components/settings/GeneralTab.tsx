import { useEffect } from "react";
import type { UpdateFlowResult } from "../../lib/check-for-updates";
import { useUpdatesStore } from "../../store/updates";

function resultText(result: UpdateFlowResult): string {
  if (result.status === "up-to-date") return `You're up to date (v${result.current}).`;
  if (result.status === "installed") return `Forge v${result.latest} is installed. Relaunching…`;
  return result.message;
}

export function GeneralTab() {
  const version = useUpdatesStore((s) => s.version);
  const checking = useUpdatesStore((s) => s.checking);
  const result = useUpdatesStore((s) => s.result);
  useEffect(() => {
    void useUpdatesStore.getState().loadVersion();
  }, []);
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium">{version ? `Forge ${version}` : "Forge"}</span>
        <button
          type="button"
          className="btn btn-sm"
          disabled={checking}
          onClick={() => void useUpdatesStore.getState().check()}
        >
          {checking ? "Checking…" : "Check for Updates"}
        </button>
      </div>
      {result &&
        (result.status === "error" ? (
          <p role="alert" className="text-error">
            {resultText(result)}
          </p>
        ) : (
          <p className="text-muted">{resultText(result)}</p>
        ))}
    </div>
  );
}
