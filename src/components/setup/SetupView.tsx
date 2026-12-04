// First-run setup (W2): "Welcome to Forge" in three steps — connect a model,
// create a workspace, connect your tools — with Back / Continue.
import { Icon } from "@iconify/react";
import {
  agentFor,
  type ClaudeStatus,
  ConnectionForm,
  connectionActions,
  modelSources,
} from "@jordanpapaleo/voltron-ui/chat";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { GhStatus } from "../../bindings/GhStatus";
import type { WorkspaceView } from "../../bindings/WorkspaceView";
import { api } from "../../lib/api";
import { chatBackend } from "../../store/chats";
import { finishSetup } from "../../store/setup";
import { reportError } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { useWorkspacesStore } from "../../store/workspaces";

/** The Codex status and connections, shared with every model picker and Settings › Models. */
function useModelSources() {
  const source = modelSources(chatBackend());
  return useSyncExternalStore(source.subscribe, source.getState);
}

/** Runs `codex login` (browser) and refreshes the shared Codex status. */
async function signInWithChatGpt() {
  const backend = chatBackend();
  try {
    modelSources(backend).update({ codex: await backend.codexLoginStart() });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message !== "Sign-in cancelled.") reportError("Couldn't sign in with ChatGPT", e);
  }
}

const STEPS = ["Connect a model", "Create a workspace", "Connect your tools"];

function Dot({ ok }: { ok: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`h-2 w-2 shrink-0 rounded-full ${ok ? "bg-success" : "bg-warning"}`}
    />
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-2 rounded-lg border border-subtle p-4 text-sm"
    >
      <span className="font-semibold">{title}</span>
      {children}
    </section>
  );
}

function ModelStep({ claude, recheck }: { claude: ClaudeStatus | null; recheck: () => void }) {
  const { codex, views } = useModelSources();
  const [signingIn, setSigningIn] = useState(false);
  const [adding, setAdding] = useState(false);
  const actions = useMemo(() => connectionActions(chatBackend(), reportError), []);
  return (
    <div className="grid grid-cols-2 gap-3">
      <Card title="Claude">
        {!claude ? (
          <span className="text-muted">Checking…</span>
        ) : (
          <span className="flex items-center gap-2">
            <Dot ok={claude.installed && claude.loggedIn} />
            {!claude.installed ? "Not installed" : claude.loggedIn ? "Signed in" : "Not signed in"}
          </span>
        )}
        {claude && !(claude.installed && claude.loggedIn) && (
          <p className="text-[12px] text-muted">
            {claude.installed
              ? "Run claude auth login in a terminal, then Recheck."
              : "Install Claude Code, run claude once to sign in, then Recheck."}
          </p>
        )}
        <button
          type="button"
          aria-label="Recheck Claude"
          className="btn btn-xs self-start"
          onClick={recheck}
        >
          Recheck
        </button>
      </Card>
      <Card title="OpenAI">
        {!codex ? (
          <span className="text-muted">Checking…</span>
        ) : (
          <span className="flex items-center gap-2">
            <Dot ok={codex.installed && codex.signedIn} />
            {!codex.installed
              ? "Codex not installed"
              : codex.signedIn
                ? "Signed in"
                : "Not signed in"}
          </span>
        )}
        {codex && !codex.installed && (
          <p className="text-[12px] text-muted">Install it with brew install codex.</p>
        )}
        {codex?.installed && !codex.signedIn && (
          <button
            type="button"
            className="btn btn-xs btn-primary self-start"
            disabled={signingIn}
            onClick={() => {
              setSigningIn(true);
              signInWithChatGpt().finally(() => setSigningIn(false));
            }}
          >
            Sign in with ChatGPT
          </button>
        )}
      </Card>
      <div className="col-span-2">
        <Card title="Another provider">
          {views.map((v) => (
            <span key={v.connection.id} className="flex items-center gap-2">
              <Dot ok />
              {v.connection.name}
              <span className="text-[12px] text-muted">via {agentFor(v.connection.style)}</span>
            </span>
          ))}
          {adding ? (
            <ConnectionForm actions={actions} onDone={() => setAdding(false)} />
          ) : (
            <button type="button" className="btn btn-xs self-start" onClick={() => setAdding(true)}>
              Add a connection
            </button>
          )}
          <p className="text-[12px] text-muted">
            An AI gateway, OpenRouter, xAI, Hugging Face, or a model on this Mac.
          </p>
        </Card>
      </div>
    </div>
  );
}

function WorkspaceStep({
  name,
  setName,
  folders,
  setFolders,
  created,
}: {
  name: string;
  setName: (n: string) => void;
  folders: string[];
  setFolders: (f: string[]) => void;
  created: WorkspaceView | null;
}) {
  if (created) {
    return <p className="text-sm">Created {created.name}.</p>;
  }
  async function addFolders() {
    try {
      const picked = await open({ directory: true, multiple: true, title: "Add folders" });
      if (!picked) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      setFolders([...folders, ...paths.filter((p) => !folders.includes(p))]);
    } catch (e) {
      reportError("Couldn't open the folder picker", e);
    }
  }
  return (
    <div className="flex flex-col gap-3 text-sm">
      <label className="flex flex-col gap-1">
        <span className="font-medium">Name</span>
        <input
          aria-label="Workspace name"
          className="input input-sm"
          placeholder="my-app"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="flex flex-col gap-2">
        <span className="font-medium">Folders</span>
        {folders.map((f) => (
          <span key={f} className="flex items-center gap-2 font-mono text-[12px]">
            <Icon icon="uil:folder" className="h-4 w-4 text-muted" aria-hidden="true" />
            {f}
          </span>
        ))}
        <button type="button" className="btn btn-sm self-start" onClick={addFolders}>
          <Icon icon="uil:folder-plus" className="h-4 w-4" aria-hidden="true" />
          Add folder…
        </button>
        <p className="text-[12px] text-muted">
          Agents can only read and write inside these folders. The first is the primary one.
        </p>
      </div>
    </div>
  );
}

function ToolsStep({ workspace }: { workspace: WorkspaceView | null }) {
  const [gh, setGh] = useState<GhStatus | null>(null);
  const folderId = workspace?.folders[0]?.id;
  useEffect(() => {
    if (!folderId) return;
    api
      .ghStatus(folderId)
      .then(setGh)
      .catch((e) => reportError("Couldn't check GitHub", e));
  }, [folderId]);
  return (
    <Card title="GitHub">
      {!gh ? (
        <span className="text-muted">Checking…</span>
      ) : !gh.installed ? (
        <span className="flex items-center gap-2">
          <Dot ok={false} />
          GitHub CLI not installed — brew install gh
        </span>
      ) : !gh.loggedIn ? (
        <span className="flex items-center gap-2">
          <Dot ok={false} />
          Not signed in — run gh auth login in a terminal
        </span>
      ) : (
        <span className="flex items-center gap-2">
          <Dot ok />
          {gh.repo ? `Signed in · ${gh.repo}` : "Signed in"}
        </span>
      )}
      <p className="text-[12px] text-muted">
        Forge uses the GitHub CLI for branches, pull requests and checks. You can set this up later
        in Settings › Git.
      </p>
    </Card>
  );
}

export function SetupView() {
  const [step, setStep] = useState(0);
  const [claude, setClaude] = useState<ClaudeStatus | null>(null);
  const { codex, views } = useModelSources();
  const [name, setName] = useState("");
  const [folders, setFolders] = useState<string[]>([]);
  const [created, setCreated] = useState<WorkspaceView | null>(null);
  const [busy, setBusy] = useState(false);

  const recheck = useCallback(() => {
    chatBackend()
      .agentsStatus()
      .then((s) => setClaude(s.claude))
      .catch((e) => reportError("Couldn't check Claude Code", e));
  }, []);
  useEffect(() => {
    recheck();
    void modelSources(chatBackend()).load({ onError: reportError });
  }, [recheck]);

  const modelReady =
    Boolean(claude?.installed && claude.loggedIn) ||
    Boolean(codex?.installed && codex.signedIn) ||
    views.length > 0;
  const canContinue =
    !busy &&
    (step === 0
      ? modelReady
      : step === 1
        ? created !== null || (name.trim() && folders.length > 0)
        : true);

  async function next() {
    if (step === 1 && !created) {
      setBusy(true);
      try {
        const w = await useWorkspacesStore.getState().createWorkspace({
          name: name.trim(),
          folders: folders.map((path) => ({ path, readOnly: false })),
          modelOverride: null,
          devCommand: null,
          requireSigned: false,
          notes: null,
        });
        setCreated(w);
      } catch (e) {
        reportError("Couldn't create the workspace", e);
        return;
      } finally {
        setBusy(false);
      }
    }
    setStep((s) => s + 1);
  }

  async function done() {
    try {
      await finishSetup();
    } catch (e) {
      reportError("Couldn't save setup", e);
    }
    // createWorkspace already opened the workspace's first chat.
    if (created && useUIStore.getState().current().view === "home") {
      useUIStore.getState().navigate({ view: "workspace", workspaceId: created.id });
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-base-100 p-6">
      <div className="flex w-[640px] max-w-full flex-col gap-5">
        <div className="flex items-start justify-between">
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-semibold">Welcome to Forge</h1>
            <p className="text-sm text-muted">Three quick steps and you're ready to work.</p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => finishSetup().catch((e) => reportError("Couldn't save setup", e))}
          >
            Skip setup
          </button>
        </div>
        <ol className="flex gap-4 text-[12px]">
          {STEPS.map((s, i) => (
            <li
              key={s}
              aria-current={i === step ? "step" : undefined}
              className={i === step ? "font-semibold" : "text-muted"}
            >
              {i + 1}. {s}
            </li>
          ))}
        </ol>
        <h2 className="text-base font-semibold">{STEPS[step]}</h2>
        {step === 0 && <ModelStep claude={claude} recheck={recheck} />}
        {step === 1 && (
          <WorkspaceStep
            name={name}
            setName={setName}
            folders={folders}
            setFolders={setFolders}
            created={created}
          />
        )}
        {step === 2 && <ToolsStep workspace={created} />}
        <div className="flex justify-between">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={step === 0}
            onClick={() => setStep((s) => s - 1)}
          >
            Back
          </button>
          {step < 2 ? (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!canContinue}
              onClick={next}
            >
              Continue
            </button>
          ) : (
            <button type="button" className="btn btn-sm btn-primary" onClick={done}>
              {created ? "Open workspace" : "Done"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
