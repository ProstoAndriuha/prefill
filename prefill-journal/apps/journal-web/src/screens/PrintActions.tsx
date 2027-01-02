import { useState } from "react";
import { PRINT_STYLES, STICKS, type Print, type Stick } from "../journal/types";
import { STYLE_LABEL, STICK_LABEL } from "./printDetails";

export function Fixing({ stick }: { stick: Stick }) {
  if (stick === "tape") return <span aria-hidden className="tape" />;
  if (stick === "corners")
    return (
      <>
        <span aria-hidden className="corner left-[-4px] top-[-4px] [clip-path:polygon(0_0,100%_0,0_100%)]" />
        <span aria-hidden className="corner right-[-4px] top-[-4px] [clip-path:polygon(0_0,100%_0,100%_100%)]" />
        <span aria-hidden className="corner bottom-[-4px] left-[-4px] [clip-path:polygon(0_0,100%_100%,0_100%)]" />
        <span aria-hidden className="corner right-[-4px] bottom-[-4px] [clip-path:polygon(100%_0,100%_100%,0_100%)]" />
      </>
    );
  return (
    <svg aria-hidden className="absolute top-[-18px] left-6 z-10" width="18" height="44" viewBox="0 0 9 22" shapeRendering="crispEdges">
      <path d="M2 0h5v1H2zM1 1h1v18H1zM7 1h1v15H7zM3 3h1v16H3zM5 3h1v13H5zM2 19h2v1H2zM6 16h1v1H6zM4 2h1v1H4z" fill="#0b0b0b" />
    </svg>
  );
}

export function CaptionInput({ initial, onDone }: { initial: string; onDone: (caption: string) => void }) {
  const [text, setText] = useState(initial);
  return (
    <input
      autoFocus
      aria-label="Caption, also read out as the picture's description"
      maxLength={80}
      value={text}
      placeholder="Write a caption"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onDone(text)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") onDone(text);
        if (e.key === "Escape") onDone(initial);
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="print-caption w-[calc(100%-24px)] border-b border-dashed border-[#0b0b0b] bg-transparent outline-none"
    />
  );
}

export /** Restyle the picked print: next to it on a computer, a sheet from the bottom on a phone. */
function PrintBar({
  onDownload,
  print,
  phone,
  onChange,
  onCaption,
  onRemove,
  onDone,
}: {
  print: Print;
  phone: boolean;
  onChange: (patch: Partial<Print>) => void;
  onCaption: () => void;
  onRemove: () => void;
  onDone: () => void;
  onDownload: () => void;
}) {
  const chip = (on: boolean) => `h-8 border border-ink px-2.5 text-[13px] font-medium ${on ? "bg-ink text-paper" : "bg-paper text-ink"}`;
  const groups = (
    <>
      <fieldset className="flex flex-wrap items-center gap-1.5">
        <legend className={phone ? "mb-1.5 font-mono text-[12px] text-muted" : "sr-only"}>Placement</legend>
        <button type="button" aria-pressed={(print.place ?? "flow") === "flow"} className={chip((print.place ?? "flow") === "flow")} onClick={() => onChange({ place: "flow" })}>
          In text flow
        </button>
        <button type="button" aria-pressed={print.place === "free"} className={chip(print.place === "free")} onClick={() => onChange({ place: "free" })}>
          Free on page
        </button>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label>
          Size{" "}
          <select className="h-9 border border-hair bg-paper px-1" value={print.scale ?? 1} onChange={(e) => onChange({ scale: Number(e.target.value) })}>
            {[0.6, 0.8, 1, 1.2].map((k) => (
              <option key={k} value={k}>
                {Math.round(k * 100)}%
              </option>
            ))}
          </select>
        </label>
        <label>
          Tilt{" "}
          <input
            className="w-20 align-middle accent-ink"
            type="range"
            min="-30"
            max="30"
            step="0.5"
            value={print.tilt}
            onChange={(e) => onChange({ tilt: Number(e.target.value) })}
          />
        </label>
        <button className={chip(false)} onClick={onDownload}>
          Download
        </button>
      </div>
      <fieldset className="flex flex-wrap items-center gap-1.5">
        <legend className={phone ? "mb-1.5 font-mono text-[12px] text-muted" : "sr-only"}>Print it as</legend>
        {PRINT_STYLES.map((s) => (
          <button key={s} type="button" aria-pressed={print.style === s} className={chip(print.style === s)} onClick={() => onChange({ style: s })}>
            {STYLE_LABEL[s]}
          </button>
        ))}
      </fieldset>
      <fieldset className="flex flex-wrap items-center gap-1.5">
        <legend className={phone ? "mb-1.5 font-mono text-[12px] text-muted" : "sr-only"}>Stick it with</legend>
        {STICKS.map((s) => (
          <button key={s} type="button" aria-pressed={print.stick === s} className={chip(print.stick === s)} onClick={() => onChange({ stick: s })}>
            {STICK_LABEL[s]}
          </button>
        ))}
      </fieldset>
    </>
  );

  if (phone)
    return (
      <div
        data-print-bar
        role="dialog"
        aria-label="Print"
        className="pointer-events-auto fixed inset-x-0 bottom-0 z-40 flex max-h-[60dvh] flex-col gap-3 overflow-auto border-t border-ink bg-paper px-4 pt-4 pb-[max(16px,env(safe-area-inset-bottom))] shadow-[0_-3px_0_var(--color-ink)]"
      >
        {groups}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={chip(false)} onClick={onCaption}>
            {print.caption ? "Edit caption" : "Add caption"}
          </button>
          <button type="button" className={chip(false)} onClick={onRemove}>
            Remove
          </button>
          <button type="button" className={`${chip(true)} ml-auto`} onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    );

  return (
    <div
      data-print-bar
      role="toolbar"
      aria-label="Print"
      className="pointer-events-auto fixed bottom-14 left-1/2 z-30 flex w-max max-w-[92vw] -translate-x-1/2 flex-wrap items-center gap-3 rounded-xl border border-hair bg-paper px-3 py-2 shadow-[3px_3px_0_var(--color-ink)]"
    >
      {groups}
      <button type="button" className={chip(false)} onClick={onCaption}>
        Caption
      </button>
      <button type="button" className={chip(false)} onClick={onRemove} aria-label="Take the print off the page">
        Remove
      </button>
    </div>
  );
}
