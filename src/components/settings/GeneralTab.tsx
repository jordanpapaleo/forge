import { useEffect } from "react";
import { useUIStore } from "../../store/ui";
import { type UpdatesResult, useUpdatesStore } from "../../store/updates";

function resultText(result: UpdatesResult): string {
  if (result.status === "up-to-date") return `You're up to date (v${result.current}).`;
  if (result.status === "update-available")
    return `Forge v${result.latest} is available. Installing quits running agents and terminals.`;
  if (result.status === "installed") return `Forge v${result.latest} is installed. Relaunching…`;
  return result.message;
}

export function GeneralTab() {
  const version = useUpdatesStore((s) => s.version);
  const checking = useUpdatesStore((s) => s.checking);
  const installing = useUpdatesStore((s) => s.installing);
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
          disabled={checking || installing}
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
      <div className="flex items-center justify-between gap-3 border-t border-subtle pt-3">
        <span>First-run setup</span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => useUIStore.getState().openSetup()}
        >
          Run first-run setup again
        </button>
      </div>
      {result?.status === "update-available" && (
        <button
          type="button"
          className="btn btn-sm btn-primary self-start"
          disabled={installing}
          onClick={() => void useUpdatesStore.getState().install()}
        >
          {installing ? `Downloading Forge v${result.latest}…` : "Install and Relaunch"}
        </button>
      )}
    </div>
  );
}
