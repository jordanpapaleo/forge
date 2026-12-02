// Drag or arrow-key resize for a side panel. Adapted from Helm's PanelSeparator.
import { useEffect, useRef } from "react";

export function PanelSeparator({
  label,
  width,
  bounds,
  direction = 1,
  onPreview,
  onCommit,
}: {
  label: string;
  width: number;
  bounds: { min: number; max: number };
  /** 1 when dragging right grows the panel (left panel), -1 for the right panel. */
  direction?: 1 | -1;
  onPreview: (width: number | null) => void;
  onCommit: (width: number) => void;
}) {
  const drag = useRef<{ x: number; width: number; value: number } | null>(null);
  const restore = useRef<(() => void) | null>(null);
  const previewCallback = useRef(onPreview);
  previewCallback.current = onPreview;
  useEffect(
    () => () => {
      restore.current?.();
      if (drag.current) previewCallback.current(null);
    },
    [],
  );
  const clamp = (value: number) => Math.max(bounds.min, Math.min(bounds.max, value));
  const end = () => {
    drag.current = null;
    restore.current?.();
    restore.current = null;
    onPreview(null);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: focusable interactive window splitter, not a thematic break
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={bounds.min}
      aria-valuemax={bounds.max}
      aria-valuenow={Math.round(width)}
      className="workspace-separator w-1 shrink-0 cursor-col-resize touch-none focus-visible:outline-none"
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const step = (event.key === "ArrowRight" ? 10 : -10) * direction;
        const value = clamp(width + step);
        if (value !== width) onCommit(value);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width, value: width };
        const { cursor, userSelect } = document.body.style;
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        restore.current = () => {
          document.body.style.cursor = cursor;
          document.body.style.userSelect = userSelect;
        };
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        const value = clamp(drag.current.width + (event.clientX - drag.current.x) * direction);
        drag.current.value = value;
        onPreview(value);
      }}
      onPointerUp={(event) => {
        if (!drag.current) return;
        const { value, width: initial } = drag.current;
        event.currentTarget.releasePointerCapture(event.pointerId);
        end();
        if (value !== initial) onCommit(value);
      }}
      onPointerCancel={end}
      onLostPointerCapture={() => {
        if (drag.current) end();
      }}
    />
  );
}
