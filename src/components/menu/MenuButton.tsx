// A compact picker: a button showing the current choice that opens the shared
// menu (instead of a native <select>, whose pop-up DaisyUI leaves unstyled).
import { Icon } from "@iconify/react";
import { useRef, useState } from "react";
import { ContextMenu } from "./ContextMenu";

export function MenuButton<T>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const current = options.find((o) => o.value === value)?.label ?? "";
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label={`${label}: ${current}`}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        className="flex items-center gap-0.5 rounded-md px-2 py-1 text-[12px] hover:bg-base-200"
        onClick={() => {
          const r = ref.current?.getBoundingClientRect();
          // Open above the button: the composer sits at the bottom.
          setAt({ x: r?.left ?? 0, y: Math.max(4, (r?.top ?? 0) - 8 - options.length * 32) });
        }}
      >
        {current}
        <Icon icon="uil:angle-down" className="h-4 w-4 text-muted" aria-hidden="true" />
      </button>
      {at && (
        <ContextMenu
          x={at.x}
          y={at.y}
          onClose={() => setAt(null)}
          items={options.map((o) => ({
            kind: "action" as const,
            label: o.label,
            checked: o.value === value,
            onClick: () => onChange(o.value),
          }))}
        />
      )}
    </>
  );
}
