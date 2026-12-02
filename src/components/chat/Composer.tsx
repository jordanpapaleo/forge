// The message box (W5.6): text, image attachments, mode/model pickers,
// context meter and Send. Enter sends, Shift+Enter makes a new line.
import { Icon } from "@iconify/react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useRef, useState } from "react";
import type { AgentMode } from "../../bindings/AgentMode";
import type { Attachment } from "../../bindings/Attachment";
import type { SendOptions } from "../../bindings/SendOptions";
import { api } from "../../lib/api";
import { reportError, useToastStore } from "../../store/toast";
import { MenuButton } from "../menu/MenuButton";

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

export function Composer({
  chatId,
  contextPercent,
  onSend,
}: {
  chatId: string;
  contextPercent: number | null;
  onSend: (text: string, attachments: Attachment[], options: SendOptions) => void;
}) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<Attachment[]>([]);
  const [mode, setMode] = useState<AgentMode>("agent");
  const [model, setModel] = useState<string | null>(null);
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
    onSend(text.trim(), images, { model, mode });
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
      <label className="flex flex-col">
        <span className="sr-only">Message the agent</span>
        <textarea
          rows={2}
          value={text}
          placeholder="Send a follow-up — @ to add files, folders or Helm notes"
          className="min-h-[3rem] resize-none bg-transparent px-2 py-1 outline-none"
          style={{ fontSize: "var(--chat-font-size, 14px)" }}
          onChange={(e) => setText(e.target.value)}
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
          value={model}
          options={MODELS.map((m) => ({ value: m.id, label: m.label }))}
          onChange={setModel}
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
