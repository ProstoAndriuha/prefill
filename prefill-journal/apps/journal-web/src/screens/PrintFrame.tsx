import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { fileKind, type FileKind } from "../journal/files";
import { type Entry, type FileRec, type Print, type PrintStyle } from "../journal/types";
import { Picture } from "./PrintMedia";
import { CaptionInput, Fixing } from "./PrintActions";
import { altText, frameSize } from "./printDetails";

export function OnePrint({
  print: p,
  entry,
  developing,
  day,
  width,
  scale,
  colour,
  editable,
  flow,
  picked,
  captioning,
  onPick,
  onCaption,
  onCaptionDone,
  onChange,
  onRemove,
}: {
  print: Print;
  entry?: Entry<FileRec>;
  developing?: 0 | 1 | 2;
  day: string;
  width: number;
  scale: number;
  colour: boolean;
  editable: boolean;
  /** Sits in the page's text flow (no free dragging) rather than floating on a fixed spot. */
  flow?: boolean;
  picked: boolean;
  captioning: boolean;
  onPick: () => void;
  onCaption: () => void;
  onCaptionDone: (caption: string) => void;
  onChange: (patch: Partial<Print>) => void;
  onRemove: () => void;
}) {
  const rec = entry?.data;
  const kind: FileKind | "unknown" = rec ? fileKind(rec.mime, rec.name) : "unknown";
  const [aspect, setAspect] = useState(1.5);
  const [live, setLive] = useState<{ x: number; y: number; tilt: number } | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: "move" | "tilt"; sx: number; sy: number; x: number; y: number; tilt: number; a0: number; cx: number; cy: number; moved: boolean } | null>(null);

  const style: PrintStyle = p.style === "strip" && kind !== "image" && kind !== "unknown" ? "instant" : p.style;
  const size = frameSize(style, kind, aspect, !!p.caption);
  const w = size.w * scale;
  const maxX = Math.max(0, 1 - w / width);
  const pos = live ?? { x: p.x, y: p.y, tilt: p.tilt };
  const x = Math.min(Math.max(pos.x, 0), maxX);
  const label = p.caption || altText(kind, day, rec);

  const start = (mode: "move" | "tilt") => (e: PointerEvent) => {
    if (!editable || e.button !== 0) return;
    if ((e.target as Element).closest("button:not([data-print-body]), a, input, audio, video[controls]")) return;
    e.stopPropagation();
    const r = el.current!.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    drag.current = { mode, sx: e.clientX, sy: e.clientY, x, y: pos.y, tilt: pos.tilt, a0: (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI, cx, cy, moved: false };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    if (d.mode === "move") setLive({ x: Math.min(Math.max(d.x + dx / width, 0), maxX), y: Math.max(0, d.y + dy), tilt: d.tilt });
    else {
      const a = (Math.atan2(e.clientY - d.cy, e.clientX - d.cx) * 180) / Math.PI;
      let t = d.tilt + a - d.a0;
      t = ((t + 540) % 360) - 180;
      setLive({ x: d.x, y: d.y, tilt: Math.round(Math.min(30, Math.max(-30, t)) * 2) / 2 });
    }
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved && live) {
      onChange({ x: Math.round(live.x * 1000) / 1000, y: Math.round(live.y), tilt: live.tilt });
      setLive(null);
    } else if (!d.moved && d.mode === "move") onPick();
  };

  const onKey = (e: KeyboardEvent) => {
    if (!editable || captioning) return;
    const step = e.shiftKey ? 32 : 8;
    const moves: Record<string, () => Partial<Print>> = {
      ArrowLeft: () => ({ x: Math.max(0, x - step / width) }),
      ArrowRight: () => ({ x: Math.min(maxX, x + step / width) }),
      ArrowUp: () => ({ y: Math.max(0, p.y - step) }),
      ArrowDown: () => ({ y: p.y + step }),
      "[": () => ({ tilt: Math.max(-30, p.tilt - 1) }),
      "]": () => ({ tilt: Math.min(30, p.tilt + 1) }),
    };
    if (moves[e.key]) onChange(moves[e.key]());
    else if (e.key === "Delete" || e.key === "Backspace") onRemove();
    else if (e.key === "Enter") (picked ? onCaption : onPick)();
    else if (e.key === "Escape" && picked) onPick();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const status = developing === undefined ? "" : ["Encrypting", "Uploading", "Almost there"][developing];
  const pictureOpacity = developing === undefined ? 1 : [0, 0.25, 0.6][developing];
  const frame: CSSProperties = flow
    ? { width: size.w, transform: `rotate(${pos.tilt}deg) scale(${scale})`, transformOrigin: "top left" }
    : {
        left: `${x * 100}%`,
        top: pos.y,
        transform: `rotate(${pos.tilt}deg) scale(${scale})`,
        transformOrigin: "top left",
      };
  const print = (
    <div
      ref={el}
      data-print={p.file}
      data-print-place={flow ? "flow" : "free"}
      role="group"
      aria-label={label}
      tabIndex={editable ? 0 : -1}
      className={`print print-${style} pointer-events-auto select-none ${flow ? "relative" : "absolute"} ${editable ? (flow ? "cursor-pointer" : "cursor-grab touch-none active:cursor-grabbing") : ""} ${picked ? "print-picked" : ""}`}
      style={frame}
      onPointerDown={
        flow
          ? (e) => {
              if (!editable || e.button !== 0) return;
              if ((e.target as Element).closest("button:not([data-print-body]), a, input, audio, video[controls]")) return;
              e.stopPropagation();
              onPick();
            }
          : start("move")
      }
      onPointerMove={flow ? undefined : move}
      onPointerUp={flow ? undefined : end}
      onPointerCancel={flow ? undefined : () => ((drag.current = null), setLive(null))}
      onDoubleClick={() => editable && onCaption()}
      onKeyDown={onKey}
    >
      <Fixing stick={p.stick} />
      <div style={{ opacity: pictureOpacity, transition: "opacity 420ms steps(2)" }}>
        <Picture id={p.file} rec={rec} kind={kind} style={style} colour={colour} label={label} tall={aspect < 1} onAspect={setAspect} />
      </div>
      {captioning ? (
        <CaptionInput initial={p.caption ?? ""} onDone={onCaptionDone} />
      ) : (
        p.caption && <span className="print-caption">{p.caption}</span>
      )}
      {status && (
        <span role="status" className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center font-mono text-[11px] text-[#5c5952]">
          {status}
        </span>
      )}
      {editable && picked && !flow && (
        <span
          aria-hidden
          title="Drag to tilt"
          className="absolute -right-3 -bottom-3 size-5 cursor-alias touch-none border border-[#0b0b0b] bg-[#f7f6f2]"
          onPointerDown={start("tilt")}
          onPointerMove={move}
          onPointerUp={end}
        />
      )}
    </div>
  );
  if (!flow) return print;
  // In flow, reserve the scaled footprint so the next print wraps cleanly.
  return (
    <div className="relative" style={{ width: Math.round(size.w * scale), height: Math.round(size.h * scale) }}>
      {print}
    </div>
  );
}
