import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { usePhone } from "../device";
import { ditheredUrl, fileKind, fileSize, fileUrl, type FileKind } from "../journal/files";
import type { Journals } from "../journal/store";
import { PRINT_STYLES, STICKS, type Entry, type FileRec, type Print, type PrintStyle, type Stick } from "../journal/types";
import { describeFileError } from "../journal/loadError";

export const STYLE_LABEL: Record<PrintStyle, string> = { instant: "Instant", "4x6": "4×6", strip: "Photo strip" };
export const STICK_LABEL: Record<Stick, string> = { tape: "Tape", corners: "Photo corners", clip: "Clip" };

/** "11 December", for the alt text of a print with no caption. */
const shortDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "long" });

/** The default reading of a print without a caption. */
export function altText(kind: FileKind | "unknown", day: string, rec?: FileRec): string {
  const when = shortDay(day);
  if (kind === "image" || kind === "unknown") return `Photo, ${when}`;
  if (kind === "video") return `Video, ${when}`;
  if (kind === "audio") return `Sound, ${when}`;
  return `${rec?.name ?? "File"}, ${when}`;
}

/** The outside size of a print before the page scales it, so it can be kept on the page. */
function frameSize(style: PrintStyle, kind: FileKind | "unknown", aspect: number, captioned: boolean): { w: number; h: number } {
  if (kind === "audio" || kind === "pdf" || kind === "other") return { w: 236, h: 142 + (captioned ? 20 : 0) };
  if (style === "strip" && kind !== "video") return { w: 112, h: 4 * 66 + 3 * 6 + 32 };
  if (style === "4x6") {
    const landscape = aspect >= 1;
    return { w: (landscape ? 300 : 200) + 16, h: (landscape ? 200 : 300) + 16 + (captioned ? 22 : 0) };
  }
  return { w: 220, h: 240 };
}

/**
 * The prints stuck onto one page. On the page being written they can be moved by dragging,
 * tilted by their corner, captioned by a double click, and restyled from the small bar that
 * opens when one is picked (a sheet from the bottom on a phone). Read-only pages just show them.
 */
export function PrintLayer({
  store,
  journal,
  day,
  prints,
  colour,
  editable,
}: {
  store: Journals;
  journal: string;
  day: string;
  prints: Print[];
  colour: boolean;
  editable: boolean;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [picked, setPicked] = useState<string | null>(null);
  const [captioning, setCaptioning] = useState<string | null>(null);
  const phone = usePhone();
  const [last, setLast] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => setLast(""), 8000);
    return () => clearTimeout(timer);
  }, [last]);
  const remove = (file: string) => {
    if (store.developing.has(file)) return;
    setPicked(null);
    setLast(file);
    store.removePrint(journal, day, file);
  };
  const page = store.pages.find((p) => p.data.journal === journal && p.data.day === day);
  const download = async (file: string) => {
    const rec = store.files.get(file)?.data;
    if (!rec) return;
    try {
      const a = document.createElement("a");
      a.href = await fileUrl(file, rec);
      a.download = rec.name;
      a.click();
    } catch {
      setError("Couldn’t download the file. Try again.");
    }
  };

  useLayoutEffect(() => {
    const el = layer.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth || 560);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Picking happens on the page; a tap anywhere else puts the print down.
  useEffect(() => {
    if (!picked) return;
    const off = (e: globalThis.PointerEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest(`[data-print="${picked}"], [data-print-bar]`)) {
        setPicked(null);
        setCaptioning(null);
      }
    };
    addEventListener("pointerdown", off, true);
    return () => removeEventListener("pointerdown", off, true);
  }, [picked]);

  const scale = Math.min(1, Math.max(0.58, width / 520));
  const change = (file: string, patch: Partial<Print>) => store.setPrints(journal, day, (ps) => ps.map((p) => (p.file === file ? { ...p, ...patch } : p)));
  const current = prints.find((p) => p.file === picked);
  // Prints sit in the page's text flow by default (so they never cover writing); "free" lets one be dragged anywhere.
  const inFlow = prints.filter((p) => (p.place ?? "flow") === "flow");
  const free = prints.filter((p) => p.place === "free");

  const one = (p: Print, flow: boolean) => (
    <OnePrint
      print={p}
      entry={store.files.get(p.file)}
      developing={store.developing.get(p.file)}
      day={day}
      width={width}
      scale={scale * (p.scale ?? 1)}
      colour={colour}
      editable={editable}
      flow={flow}
      picked={picked === p.file}
      captioning={captioning === p.file}
      onPick={() => setPicked((x) => (x === p.file ? null : p.file))}
      onCaption={() => (setPicked(p.file), setCaptioning(p.file))}
      onCaptionDone={(caption) => {
        setCaptioning(null);
        change(p.file, { caption: caption.trim() || undefined });
      }}
      onChange={(patch) => change(p.file, patch)}
      onRemove={() => remove(p.file)}
    />
  );

  return (
    <>
      {inFlow.length > 0 && (
        <ul aria-label="Prints on this page" className="print-flow" data-print-flow>
          {inFlow.map((p) => (
            <li key={p.file} className="print-flow-item">{one(p, true)}</li>
          ))}
        </ul>
      )}
      {free.length > 0 && (
    <div ref={layer} className="pointer-events-none absolute inset-x-12 top-0 bottom-0 max-sm:inset-x-[22px]">
      <ul aria-label={free.length ? "Prints on this page" : undefined} className="contents">
        {free.map((p) => (
          <li key={p.file} className="contents">
            {one(p, false)}
          </li>
        ))}
      </ul>
      {last && page?.data.removed?.some(p=>p.file===last) && <div role="status" className="pointer-events-auto fixed bottom-16 left-1/2 z-40 flex w-max max-w-[92vw] -translate-x-1/2 items-center gap-3 bg-ink px-4 py-3 text-sm text-paper">Attachment removed <button className="underline" onClick={()=>{store.restorePrint(page.id,last);setLast("")}}>Undo</button></div>}
      {error&&<button className="pointer-events-auto fixed bottom-14 z-40 bg-paper p-2" onClick={()=>setError("")}>{error}</button>}
    </div>
      )}
      {editable && current && !captioning && (
        <PrintBar
          print={current} onDownload={()=>void download(current.file)}
          phone={phone}
          onChange={(patch) => {
            change(current.file, patch);
            // The journal remembers the last style and fixing, for the next print.
            if (patch.style) store.editJournal(journal, { printStyle: patch.style });
            if (patch.stick) store.editJournal(journal, { stick: patch.stick });
          }}
          onCaption={() => setCaptioning(current.file)}
          onRemove={() => remove(current.file)}
          onDone={() => (setPicked(null), setCaptioning(null))}
        />
      )}
    </>
  );
}

function OnePrint({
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

function Fixing({ stick }: { stick: Stick }) {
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

/** The bytes of a file as an address the page can show, or null while they load. */
function useFileUrl(id: string, rec: FileRec | undefined, dither: boolean): { url: string | null; failed: boolean; failure: ReturnType<typeof describeFileError> | null; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [got, setGot] = useState<{ key: string; url: string | null; failed: boolean; failure: ReturnType<typeof describeFileError> | null }>({ key: "", url: null, failed: false, failure: null });
  const key = `${id}:${dither}:${rec ? "r" : "-"}:${attempt}`;
  useEffect(() => {
    let live = true;
    const want = dither ? ditheredUrl(id, rec) : fileUrl(id, rec);
    want.then(
      (url) => live && setGot({ key, url, failed: false, failure: null }),
      (e) => live && setGot({ key, url: null, failed: !!rec, failure: rec ? describeFileError(e) : null }),
    );
    return () => {
      live = false;
    };
  }, [id, rec, dither, key]);
  return { ...(got.key === key ? got : { url: null, failed: false, failure: null }), retry: () => setAttempt((n) => n + 1) };
}

function Picture({
  id,
  rec,
  kind,
  style,
  colour,
  label,
  tall,
  onAspect,
}: {
  id: string;
  rec?: FileRec;
  kind: FileKind | "unknown";
  style: PrintStyle;
  colour: boolean;
  label: string;
  tall: boolean;
  onAspect: (a: number) => void;
}) {
  const sixBy = `print-4x6-photo ${tall ? "print-tall" : ""}`;
  const image = kind === "image" || kind === "unknown";
  const { url, failed, failure, retry } = useFileUrl(id, rec, image && !colour);
  if (failed)
    return (
      <Blank className="h-[120px]">
        <span className="flex flex-col items-center gap-1" title={failure?.detail}>
          <span>This print didn't load.</span>
          {failure && <span className="text-[10px] opacity-75">{failure.short}</span>}
          <button type="button" onClick={retry} className="mt-1 underline underline-offset-2">
            Retry
          </button>
        </span>
      </Blank>
    );

  if (image) {
    if (!url) return <Blank className={style === "strip" ? "h-[282px] w-24" : style === "4x6" ? "h-[200px] w-[300px]" : "h-[190px] w-[200px]"} />;
    if (style === "strip")
      return (
        <div className="flex flex-col gap-1.5" role="img" aria-label={label}>
          {["0%", "33%", "66%", "100%"].map((at) => (
            <img key={at} src={url} alt="" draggable={false} className="h-[66px] w-24 object-cover" style={{ objectPosition: `50% ${at}` }} />
          ))}
        </div>
      );
    return (
      <img
        src={url}
        alt={label}
        draggable={false}
        onLoad={(e) => onAspect(e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight))}
        className={`print-photo object-cover ${style === "4x6" ? sixBy : "h-[190px] w-[200px]"}`}
      />
    );
  }

  if (kind === "video")
    return url ? (
      <PrintVideo url={url} colour={colour} label={label} frame={style === "4x6" ? sixBy : "h-[190px] w-[200px]"} onAspect={onAspect} />
    ) : (
      <Blank className="h-[190px] w-[200px]" />
    );

  if (kind === "audio") return <PrintSound url={url} rec={rec!} />;
  return <PrintFile url={url} rec={rec!} />;
}

function Blank({ className = "", children }: { className?: string; children?: ReactNode }) {
  return <div className={`flex items-center justify-center bg-[#e9e6df] p-3 text-center font-mono text-[11px] text-[#5c5952] ${className}`}>{children}</div>;
}

function PrintVideo({ url, colour, label, frame, onAspect }: { url: string; colour: boolean; label: string; frame: string; onAspect: (a: number) => void }) {
  const [playing, setPlaying] = useState(false);
  const v = useRef<HTMLVideoElement>(null);
  return (
    <div className="relative">
      <video
        ref={v}
        src={`${url}#t=0.1`}
        preload="metadata"
        playsInline
        controls={playing}
        aria-label={label}
        onLoadedMetadata={(e) => onAspect(e.currentTarget.videoWidth / Math.max(1, e.currentTarget.videoHeight))}
        onEnded={() => setPlaying(false)}
        className={`block bg-[#0b0b0b] object-cover ${frame} ${colour ? "" : "grayscale contrast-125"}`}
      />
      {!playing && (
        <button
          type="button"
          aria-label="Play video"
          onClick={() => (setPlaying(true), void v.current?.play())}
          className="absolute inset-0 m-auto flex size-11 items-center justify-center border border-[#0b0b0b] bg-[#f7f6f2]"
        >
          <PlayIcon />
        </button>
      )}
    </div>
  );
}

function PlayIcon() {
  return (
    <svg width="12" height="14" viewBox="0 0 6 7" aria-hidden shapeRendering="crispEdges">
      <path d="M0 0h1v7H0zM1 1h1v5H1zM2 1h1v5H2zM3 2h1v3H3zM4 3h1v1H4z" fill="#0b0b0b" />
    </svg>
  );
}

function PrintSound({ url, rec }: { url: string | null; rec: FileRec }) {
  const a = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState({ at: 0, of: 0 });
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  // A strip of bars that fills as it plays: a picture of sound, not a real waveform.
  const bars = Array.from({ length: 28 }, (_, i) => 4 + ((i * 37) % 11) + ((i * 7) % 5));
  const done = time.of ? time.at / time.of : 0;
  return (
    <div className="journal-sound flex h-[126px] w-[220px] max-w-full flex-col justify-between bg-[#f7f6f2] p-3 text-[#0b0b0b]" data-playing={playing || undefined}>
      <span className="truncate font-mono text-[11px]">{rec.name}</span>
      <div className="flex h-8 items-end gap-[3px]" aria-hidden>
        {bars.map((h, i) => (
          <span key={i} className="w-1" style={{ height: h * 2, background: i / bars.length < done ? "#0b0b0b" : "#c9c5bc" }} />
        ))}
      </div>
      <div className="flex items-center justify-between">
        <button
          type="button"
          disabled={!url}
          aria-label={playing ? "Pause" : "Play sound"}
          onClick={() => (playing ? a.current?.pause() : void a.current?.play())}
          className="flex size-8 items-center justify-center border border-[#0b0b0b] bg-white disabled:opacity-40"
        >
          {playing ? <span className="h-3 w-2.5 border-x-[3px] border-[#0b0b0b]" /> : <PlayIcon />}
        </button>
        <span className="font-mono text-[11px] text-[#5c5952]">{time.of ? `${mmss(time.at)} / ${mmss(time.of)}` : fileSize(rec.size)}</span>
      </div>
      {url && (
        <audio
          ref={a}
          src={url}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => setTime({ at: e.currentTarget.currentTime, of: e.currentTarget.duration || 0 })}
          onLoadedMetadata={(e) => setTime({ at: 0, of: e.currentTarget.duration || 0 })}
        />
      )}
    </div>
  );
}

function PrintFile({ url, rec }: { url: string | null; rec: FileRec }) {
  const ext = (rec.name.match(/\.(\w{1,5})$/)?.[1] ?? "file").toUpperCase();
  return (
    <div className="flex h-[126px] w-[220px] max-w-full flex-col justify-between bg-[#f7f6f2] p-3 text-[#0b0b0b]">
      <div className="flex items-start gap-3">
        <span className="flex h-12 w-10 shrink-0 items-end justify-center border border-[#0b0b0b] bg-white pb-1 font-mono text-[9px] [clip-path:polygon(0_0,72%_0,100%_22%,100%_100%,0_100%)]">
          {ext}
        </span>
        <span className="line-clamp-3 text-[13px] leading-[1.3] font-medium break-all">{rec.name}</span>
      </div>
      <div className="flex items-center justify-between">
        <span className="font-mono text-[11px] text-[#5c5952]">{fileSize(rec.size)}</span>
        {url ? (
          <a href={url} download={rec.name} className="border border-[#0b0b0b] bg-white px-2.5 py-1 text-[12px] font-medium">
            Download
          </a>
        ) : (
          <span className="font-mono text-[11px] text-[#5c5952]">Opening…</span>
        )}
      </div>
    </div>
  );
}

function CaptionInput({ initial, onDone }: { initial: string; onDone: (caption: string) => void }) {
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

/** Restyle the picked print: next to it on a computer, a sheet from the bottom on a phone. */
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
