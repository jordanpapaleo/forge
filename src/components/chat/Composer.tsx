// The message box (W5.6): text, image attachments, mode/model pickers,
// context meter and Send. Enter sends, Shift+Enter makes a new line.
import { Icon } from "@iconify/react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { AgentMode } from "../../bindings/AgentMode";
import type { Attachment } from "../../bindings/Attachment";
import type { Connection } from "../../bindings/Connection";
import type { SendOptions } from "../../bindings/SendOptions";
import { api } from "../../lib/api";
import { filterSlash, type SlashItem } from "../../lib/slash";
import { useCodexStore } from "../../store/codex";
import { useGatewayStore } from "../../store/gateway";
import { reportError, useToastStore } from "../../store/toast";
import { useUIStore } from "../../store/ui";
import { MenuButton, type MenuOption } from "../menu/MenuButton";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES = 20;

export const MODELS: { id: string | null; label: string }[] = [
  { id: null, label: "Default model" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
];

const MODES: { id: AgentMode; label: string }[] = [
  { id: "agent", label: "Agent" },
  { id: "plan", label: "Plan" },
  { id: "ask", label: "Ask" },
];

function warn(message: string) {
  useToastStore.getState().showToast(message, "error");
}

const MAX_SLASH = 8;

type Runtime = "claude-code" | "codex";
const SIGN_IN = "sign-in";
const key = (runtime: string, model: string | null, connection: Connection = "subscription") =>
  `${runtime}|${model ?? ""}|${connection}`;

/** The model menu: Claude and OpenAI groups (only the chat's own once it has started). */
function useModelOptions(runtime: Runtime, locked: boolean): MenuOption<string>[] {
  const codex = useCodexStore((s) => s.status);
  const load = useCodexStore((s) => s.load);
  const openSettings = useUIStore((s) => s.openSettings);
  const gateway = useGatewayStore((s) => s.status);
  const loadGateway = useGatewayStore((s) => s.load);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (!useGatewayStore.getState().status) loadGateway();
  }, [loadGateway]);
  const options: MenuOption<string>[] = [];
  if (!locked || runtime === "claude-code") {
    for (const m of MODELS) {
      options.push({ value: key("claude-code", m.id), label: m.label, group: "Claude" });
    }
    if (gateway?.reachable) {
      options.push({
        value: key("claude-code", null, "gateway"),
        label: "Default model",
        group: "Claude · Gateway",
      });
      for (const m of gateway.models) {
        options.push({
          value: key("claude-code", m.id, "gateway"),
          label: m.displayName,
          group: "Claude · Gateway",
        });
      }
    }
  }
  if ((!locked || runtime === "codex") && codex) {
    if (!codex.installed || !codex.signedIn) {
      options.push({
        value: SIGN_IN,
        label: "Sign in with ChatGPT…",
        group: "OpenAI",
        onSelect: () => openSettings("models"),
      });
    } else {
      const def = codex.models.find((m) => m.isDefault);
      options.push({
        value: key("codex", null),
        label: def ? `Default (${def.label})` : "Default model",
        group: "OpenAI",
      });
      for (const m of codex.models) {
        options.push({ value: key("codex", m.id), label: m.label, group: "OpenAI" });
      }
    }
  }
  return options;
}

export function Composer({
  chatId,
  contextPercent,
  onSend,
  slashItems = [],
  runtime = "claude-code",
  locked = false,
  onRuntimeChange,
}: {
  chatId: string;
  contextPercent: number | null;
  onSend: (text: string, attachments: Attachment[], options: SendOptions) => void;
  /** What the `/` menu offers. */
  slashItems?: SlashItem[];
  /** The chat's agent: Claude Code or Codex (OpenAI). */
  runtime?: Runtime;
  /** The chat has started, so it can't switch model family. */
  locked?: boolean;
  /** An OpenAI/Claude model was picked in an empty chat of the other family. */
  onRuntimeChange?: (runtime: Runtime) => void;
}) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<Attachment[]>([]);
  const [mode, setMode] = useState<AgentMode>("agent");
  const [choice, setChoice] = useState<{
    runtime: Runtime;
    model: string | null;
    connection: Connection;
  }>({ runtime, model: null, connection: "subscription" });
  // The chat's family changed elsewhere (loaded, or switched): its default model.
  useEffect(() => {
    setChoice((c) =>
      c.runtime === runtime ? c : { runtime, model: null, connection: "subscription" },
    );
  }, [runtime]);
  const model = choice.model;
  const modelOptions = useModelOptions(runtime, locked);
  function pickModel(value: string) {
    const [r, m, c] = value.split("|") as [Runtime, string, Connection | undefined];
    setChoice({ runtime: r, model: m || null, connection: c ?? "subscription" });
    if (r !== runtime) onRuntimeChange?.(r);
  }
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashClosed, setSlashClosed] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // `/name` being typed at the very start, before any space.
  const slashQuery = /^\/(\S*)$/.exec(text)?.[1];
  const slashMatches =
    slashQuery === undefined || slashClosed
      ? []
      : filterSlash(slashItems, slashQuery).slice(0, MAX_SLASH);
  const slashOpen = slashMatches.length > 0;

  function pickSlash(item: SlashItem) {
    setText(`/${item.name} `);
    setSlashIndex(0);
    box.current?.focus();
  }

  const count = useRef(0);
  const sending = useRef(false);
  count.current = images.length;

  async function addFiles(files: File[]) {
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) {
        warn("Images must be PNG, JPEG, GIF or WebP.");
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        warn("Images must be 5 MB or smaller.");
        continue;
      }
      if (count.current >= MAX_IMAGES) {
        warn(`Attach at most ${MAX_IMAGES} images per message.`);
        return;
      }
      count.current += 1;
      try {
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
        const saved = await api.attachmentSave(chatId, file.type, bytes);
        setImages((cur) => [...cur, saved]);
      } catch (e) {
        count.current -= 1;
        reportError("Couldn't attach the image", e);
      }
    }
  }

  const canSend = text.trim().length > 0 || images.length > 0;

  function send() {
    if (!canSend || sending.current) return;
    sending.current = true;
    onSend(text.trim(), images, { model, mode, connection: choice.connection });
    setText("");
    setImages([]);
    count.current = 0;
    queueMicrotask(() => {
      sending.current = false;
    });
  }

  return (
    <fieldset
      aria-label="Composer"
      className="m-0 flex min-w-0 flex-col gap-2 rounded-xl border border-subtle bg-base-100 p-2"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        addFiles(Array.from(e.dataTransfer?.files ?? []));
      }}
    >
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2 px-1">
          {images.map((img, i) => (
            <div key={img.path} className="relative">
              <img
                src={convertFileSrc(img.path)}
                alt=""
                className="h-14 w-14 rounded-md border border-subtle object-cover"
              />
              <button
                type="button"
                aria-label={`Remove image ${i + 1}`}
                className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-base-300"
                onClick={() => setImages((cur) => cur.filter((x) => x.path !== img.path))}
              >
                <Icon icon="uil:times" className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
      {slashOpen && (
        <div
          id="slash-menu"
          role="listbox"
          aria-label="Commands"
          className="flex max-h-64 flex-col overflow-y-auto rounded-lg border border-subtle bg-base-200 py-1 text-[13px]"
        >
          {slashMatches.map((item, i) => (
            <div
              key={item.name}
              role="option"
              aria-selected={i === slashIndex}
              tabIndex={-1}
              onMouseDown={(e) => {
                e.preventDefault();
                pickSlash(item);
              }}
              onKeyDown={() => {}}
              className={`flex cursor-pointer items-center justify-between px-3 py-1 ${i === slashIndex ? "bg-base-300" : ""}`}
            >
              <span className="font-mono">/{item.name}</span>
              <span className="text-[11px] text-muted">{item.kind}</span>
            </div>
          ))}
        </div>
      )}
      <label className="flex flex-col">
        <span className="sr-only">Message the agent</span>
        <textarea
          rows={2}
          value={text}
          placeholder="Send a follow-up — @ to add files, folders or Helm notes"
          className="min-h-[3rem] resize-none bg-transparent px-2 py-1 outline-none"
          style={{ fontSize: "var(--chat-font-size, 14px)" }}
          ref={box}
          aria-controls={slashOpen ? "slash-menu" : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setSlashClosed(false);
            setSlashIndex(0);
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData?.items ?? [])
              .filter((it) => it.kind === "file")
              .map((it) => it.getAsFile())
              .filter((f): f is File => !!f);
            if (files.length > 0) {
              e.preventDefault();
              addFiles(files);
            }
          }}
          onKeyDown={(e) => {
            if (slashOpen) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const n = slashMatches.length;
                setSlashIndex((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                return;
              }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                e.preventDefault();
                pickSlash(slashMatches[Math.min(slashIndex, slashMatches.length - 1)]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setSlashClosed(true);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
      </label>
      <div className="flex items-center gap-2 text-[12px]">
        <label className="workspace-toolbar-button cursor-pointer" title="Attach images">
          <Icon icon="uil:plus" className="h-4 w-4" aria-hidden="true" />
          <input
            type="file"
            multiple
            aria-label="Attach images"
            accept={IMAGE_TYPES.join(",")}
            className="sr-only"
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
        </label>
        <MenuButton
          label="Mode"
          value={mode}
          options={MODES.map((m) => ({ value: m.id, label: m.label }))}
          onChange={setMode}
        />
        <span className="flex-1" />
        {contextPercent !== null && <span className="text-muted">{contextPercent}% context</span>}
        <MenuButton
          label="Model"
          value={key(choice.runtime, choice.model, choice.connection)}
          options={modelOptions}
          onChange={pickModel}
        />
        <button
          type="button"
          aria-label="Send"
          className="btn btn-primary btn-sm btn-circle"
          disabled={!canSend}
          onClick={send}
        >
          <Icon icon="uil:arrow-up" className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </fieldset>
  );
}
