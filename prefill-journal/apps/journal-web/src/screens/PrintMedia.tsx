import { useEffect, useRef, useState, type ReactNode } from "react";
import { ditheredUrl, fileSize, fileUrl, type FileKind } from "../journal/files";
import { type FileRec, type PrintStyle } from "../journal/types";
import { describeFileError } from "../journal/loadError";


export /** The bytes of a file as an address the page can show, or null while they load. */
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

export function Picture({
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

export function Blank({ className = "", children }: { className?: string; children?: ReactNode }) {
  return <div className={`flex items-center justify-center bg-[#e9e6df] p-3 text-center font-mono text-[11px] text-[#5c5952] ${className}`}>{children}</div>;
}

export function PrintVideo({ url, colour, label, frame, onAspect }: { url: string; colour: boolean; label: string; frame: string; onAspect: (a: number) => void }) {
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

export function PlayIcon() {
  return (
    <svg width="12" height="14" viewBox="0 0 6 7" aria-hidden shapeRendering="crispEdges">
      <path d="M0 0h1v7H0zM1 1h1v5H1zM2 1h1v5H2zM3 2h1v3H3zM4 3h1v1H4z" fill="#0b0b0b" />
    </svg>
  );
}

export function PrintSound({ url, rec }: { url: string | null; rec: FileRec }) {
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

export function PrintFile({ url, rec }: { url: string | null; rec: FileRec }) {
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
