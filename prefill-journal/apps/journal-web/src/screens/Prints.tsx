import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePhone } from "../device";
import { fileUrl } from "../journal/files";
import type { Journals } from "../journal/store";
import { type Print } from "../journal/types";
import { PrintBar } from "./PrintActions";
import { OnePrint } from "./PrintFrame";
export { STYLE_LABEL, STICK_LABEL, altText, frameSize } from "./printDetails";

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
