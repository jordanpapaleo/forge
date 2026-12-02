// The message box (W5.6): text, image attachments, mode/model pickers,
// context meter and Send. Enter sends, Shift+Enter makes a new line.
import { Icon } from "@iconify/react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { AgentMode } from "../../bindings/AgentMode";
import type { Attachment } from "../../bindings/Attachment";
import type { SendOptions } from "../../bindings/SendOptions";
import { api } from "../../lib/api";
import { SIGN_IN, useModelOptions } from "../../lib/model-options";
import { type Choice, choiceKey, parseChoice, type Runtime, toSendOptions } from "../../lib/models";
import { filterSlash, type SlashItem } from "../../lib/slash";
import { reportError, useToastStore } from "../../store/toast";
import { MenuButton } from "../menu/MenuButton";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES = 20;

const MODES: { id: AgentMode; label: string }[] = [
  { id: "agent", label: "Agent" },
  { id: "plan", label: "Plan" },
  { id: "ask", label: "Ask" },
];

function warn(message: string) {
  useToastStore.getState().showToast(message, "error");
}

const MAX_SLASH = 8;

export function Composer({
  chatId,
  contextPercent,
  onSend,
  slashItems = [],
  runtime = "claude-code",
  locked = false,
  onRuntimeChange,
  initialChoice,
  branch = null,
  onContextClick,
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
  /** The model to start on (the chat's last one, or the defaults). */
  initialChoice?: Choice;
  /** The primary folder's branch, shown under the box; null outside git. */
  branch?: string | null;
  /** The context meter was clicked (opens the Usage tab). */
  onContextClick?: () => void;
}) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<Attachment[]>([]);
  const [mode, setMode] = useState<AgentMode>("agent");
  const start = initialChoice ?? { runtime, model: null, connection: null };
  const [choice, setChoice] = useState<Choice>(start);
  // Once the user picks a model here, a changed starting choice (the chat
  // switching family because of that pick) mustn't override it.
  const picked = useRef(false);
  // A different starting choice (the chat loaded, or the defaults changed).
  const startKey = choiceKey(start);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by startKey
  useEffect(() => {
    if (!picked.current) setChoice(start);
  }, [startKey]);
  // The chat's family changed elsewhere (switched): its default model.
  useEffect(() => {
    setChoice((c) => (c.runtime === runtime ? c : { runtime, model: null, connection: null }));
  }, [runtime]);
  const modelOptions = useModelOptions(locked ? runtime : undefined);
  function pickModel(value: string) {
    if (value === SIGN_IN) return;
    const c = parseChoice(value);
    if (!c) return;
    picked.current = true;
    setChoice(c);
    if (c.runtime !== runtime) onRuntimeChange?.(c.runtime);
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
    onSend(text.trim(), images, toSendOptions(choice, mode));
    setText("");
    setImages([]);
    count.current = 0;
    queueMicrotask(() => {
      sending.current = false;
    });
  }

  return (
    <>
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
          {contextPercent !== null && (
            <button
              type="button"
              aria-label={`${contextPercent}% context — show usage`}
              className="text-muted hover:text-base-content hover:underline"
              onClick={onContextClick}
            >
              {contextPercent}% context
            </button>
          )}
          <MenuButton
            label="Model"
            value={choiceKey(choice)}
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
      {branch && (
        <div
          role="note"
          aria-label="Branch"
          className="flex items-center gap-1 px-2 pt-1 font-mono text-[11px] text-muted"
        >
          <Icon icon="uil:code-branch" className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="truncate">{branch}</span>
        </div>
      )}
    </>
  );
}
