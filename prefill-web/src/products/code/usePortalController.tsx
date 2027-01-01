import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { contextText, isRunningPortal, safePortalPath, safeSourcePath, sanitizePreviewText } from "./portalDiscovery";
import { usePortalDiscovery } from "./usePortalDiscovery";
import "./portal.css";
import { Props, Log, ElementContext, Action, Drawer, Device, remembered, compareImages } from "./portal-tools";
export function usePortalController({ threadId, visible = true, revision, discovery, initialPort, initialPath, startup, onHealth, onStart, onTerminal, onSource, onTitle, onVisualComment }: Props) {

  const fallback = usePortalDiscovery(threadId, !discovery);
  const data = discovery ?? fallback;
  const running = data.portals.filter(isRunningPortal);
  const [port, setPort] = useState<number | null>(null);
  const [path, setPath] = useState("/");
  const [framePath, setFramePath] = useState(() => safePortalPath(initialPath ?? "/") ?? "/");
  const [address, setAddress] = useState("/");
  const [activated, setActivated] = useState(visible);
  const [menu, setMenu] = useState<"device" | "more" | "ports" | null>(null);
  const [device, setDevice] = useState<Device>("fit");
  const [rotated, setRotated] = useState(false);
  const [custom, setCustom] = useState<{width:number;height:number} | null>(null);
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [drawerHeight, setDrawerHeight] = useState(210);
  const [logs, setLogs] = useState<Log[]>([]);
  const [annotating, setAnnotating] = useState(false);
  const [elements, setElements] = useState<ElementContext[]>([]);
  const [action, setAction] = useState<Action>("change");
  const [comment, setComment] = useState("");
  const [annotationImage, setAnnotationImage] = useState<string | null>(null);
  const [before, setBefore] = useState<string | null>(null);
  const [after, setAfter] = useState<string | null>(null);
  const [difference, setDifference] = useState<number | null>(null);
  const [autoCapture, setAutoCapture] = useState(false);
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const snap = useRef<{id:number;slot:"before"|"after"|"annotation"} | null>(null);
  const sequence = useRef(0);
  const initialApplied = useRef<string | null>(null);
  const previousRevision = useRef(revision);
  const callbacks = useRef({onHealth,onTitle});
  callbacks.current = {onHealth,onTitle};
  const titleRef = useRef("");
  const active = running.find(p => p.port === port);

  function command(command: string, extra: Record<string, unknown> = {}) {
    frame.current?.contentWindow?.postMessage({type:"prefill-portal-command",command,...extra}, window.location.origin);
  }
  useEffect(() => { if (visible) setActivated(true); }, [visible]);
  useEffect(() => {
    initialApplied.current = null; titleRef.current = "";
    setPort(null); setPath("/"); setAddress("/"); setFramePath(safePortalPath(initialPath ?? "/") ?? "/"); setMenu(null); setDrawer(null);
    setActivated(visible); setErr(null);
    // Keep the frame mounted while switching tabs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);
  useEffect(() => {
    const key = threadId + ":" + (initialPort ?? "") + ":" + (initialPath ?? "");
    if (initialApplied.current !== key && (initialPort === undefined || running.some(p => p.port === initialPort))) {
      initialApplied.current = key;
      const next = safePortalPath(initialPath ?? "/") ?? "/";
      setPath(next); setAddress(next); setFramePath(next);
      if (initialPort !== undefined) setPort(initialPort);
      else setPort(current => current ?? (running.some(p => p.port === remembered(threadId)) ? remembered(threadId) : running.find(p => p.service_type === "web")?.port ?? running[0]?.port ?? null));
      return;
    }
    setPort(current => running.some(p => p.port === current) ? current :
      running.some(p => p.port === remembered(threadId)) ? remembered(threadId) : running.find(p => p.service_type === "web")?.port ?? running[0]?.port ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, initialPort, initialPath, data.portals]);
  useEffect(() => {
    callbacks.current.onHealth?.(data.portals.some(isRunningPortal));
  }, [data.portals]);
  useEffect(() => {
    if (port === null || !active) return;
    try { localStorage.setItem("code-preview-port:" + threadId, String(port)); } catch { /* unavailable */ }
  }, [port, threadId, active?.port]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    snap.current = null; setPending(false);
    setBefore(null); setAfter(null); setDifference(null); setLogs([]);
    setElements([]); setAnnotating(false); setAnnotationImage(null); setErr(null); setComment("");
  }, [threadId, port]);

  useEffect(() => {
    const el = stage.current;
    if (!el || !visible || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(entries => {
      const box = entries[0]?.contentRect;
      if (box && box.width > 0 && box.height > 0) setStageSize({width:box.width,height:box.height});
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, active?.port]);
  useEffect(() => {
    if (!menu) return;
    function outside(e: PointerEvent) { if (!toolbar.current?.contains(e.target as Node)) setMenu(null); }
    function key(e: KeyboardEvent) { if (e.key === "Escape") setMenu(null); }
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", key); };
  }, [menu]);

  useEffect(() => {
    function handle(e: MessageEvent) {
      if (e.source !== frame.current?.contentWindow || e.origin !== window.location.origin || !e.data || typeof e.data !== "object") return;
      const d = e.data;
      if (d.type === "prefill-portal-route") {
        const next = safePortalPath(contextText(d.path, 2000)); if (next) { setPath(next); setAddress(next); }
      } else if (d.type === "prefill-portal-title") {
        const title = sanitizePreviewText(d.title, 100);
        if (title !== titleRef.current) { titleRef.current = title; callbacks.current.onTitle?.(title); }
      } else if (d.type === "prefill-portal-console" || d.type === "prefill-portal-network") {
        const kind = d.type === "prefill-portal-console" ? "console" : "network";
        const message = kind === "console" ? sanitizePreviewText(d.message) :
          sanitizePreviewText(d.url, 240) + " · " + (Number(d.status) || 0) + " · " + (Number(d.ms) || 0) + " ms";
        const level = kind === "network" ? ((Number(d.status) || 0) >= 400 || !Number(d.status) ? "error" : "info") : contextText(d.level, 20);
        const entry: Log = {id:++sequence.current,kind,level,message};
        setLogs(old => [...old.slice(-199),entry]);
      } else if (d.type === "prefill-portal-annotation-mode" && !d.enabled) {
        setAnnotating(false); setElements([]); setAnnotationImage(null);
      } else if (d.type === "prefill-portal-element-remove" && Number.isSafeInteger(d.elementId)) {
        setElements(old => old.filter(el => el.id !== d.elementId)); setAnnotationImage(null);
      } else if (d.type === "prefill-portal-element") {
        const rect = d.rect && typeof d.rect === "object" ? d.rect : {};
        const viewport = [d.viewport && typeof d.viewport === "object" ? Number(d.viewport.width) + "×" + Number(d.viewport.height) : "",
          Number.isFinite(rect.x) ? "at " + Number(rect.x) + "," + Number(rect.y) + " (" + Number(rect.width) + "×" + Number(rect.height) + ")" : ""].filter(Boolean).join(" ");
        if (!Number.isSafeInteger(d.elementId)) return;
        const item: ElementContext = {id:d.elementId, selector:sanitizePreviewText(d.selector,160), tag:contextText(d.tag,40), role:contextText(d.role,40),
          label:sanitizePreviewText(d.label,100),text:sanitizePreviewText(d.text,120),path:safePortalPath(contextText(d.path)) ?? "/",
          viewport:contextText(viewport),styles:sanitizePreviewText(d.styles,350),source:safeSourcePath(d.source),line:Number.isSafeInteger(d.line) && d.line > 0 ? d.line : undefined};
        setElements(old => [...old, item]); setAnnotationImage(null);
      } else if (d.type === "prefill-portal-snapshot" && snap.current && snap.current.id === d.id) {
        const slot = snap.current.slot; snap.current = null; setPending(false);
        if (typeof d.image !== "string" || !d.image.startsWith("data:image/png;base64,") || d.image.length > 16000000) {
          setErr(contextText(d.error,200) || "Screenshot unavailable"); return;
        }
        if (slot === "annotation") setAnnotationImage(d.image);
        else if (slot === "before") { setBefore(d.image); setAfter(null); setDifference(null); }
        else {
          setAfter(d.image); setDifference(null);
          if (before) void compareImages(before,d.image).then(setDifference).catch(error => setErr(error.message === "Viewport changed" ? "Viewport changed. Capture both images at the same size." : "Image comparison unavailable"));
        }
      }
    }
    window.addEventListener("message",handle); return () => window.removeEventListener("message",handle);
  }, [before]);

  function capture(slot: "before"|"after"|"annotation") {
    const id = ++sequence.current; snap.current = {id,slot}; setPending(true); setErr(null);
    command("snapshot",{id});
    window.setTimeout(() => {
      if (snap.current?.id === id) { snap.current = null; setPending(false); setErr("Screenshot timed out"); }
    },15000);
  }
  useEffect(() => {
    if (revision == null) return;
    if (previousRevision.current == null || !autoCapture || !before || port === null || !activated) {
      previousRevision.current = revision; return;
    }
    const iframe = frame.current;
    if (!visible || !iframe || revision === previousRevision.current) return;
    let settle: number | undefined;
    const timeout = window.setTimeout(() => { iframe.removeEventListener("load",loaded); setErr("Preview reload timed out."); },20000);
    function loaded() {
      window.clearTimeout(timeout);
      settle = window.setTimeout(() => { if (!snap.current) { previousRevision.current = revision; capture("after"); } },1000);
    }
    iframe.addEventListener("load",loaded,{once:true}); command("reload");
    return () => { iframe.removeEventListener("load",loaded); window.clearTimeout(timeout); window.clearTimeout(settle); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision,visible,activated,autoCapture,before,port]);

  function selectPort(next: number) {
    setMenu(null);
    if (port === next) return;
    setPath("/"); setAddress("/"); setFramePath("/"); setPort(next);
  }
  function navigate() {
    const next = safePortalPath(address);
    if (!next) { setErr("Enter a path beginning with /"); return; }
    setErr(null); command("navigate",{path:next});
  }
  function annotate() {
    const enabled = !annotating;
    setAnnotating(enabled); setMenu(null); command("annotate",{enabled});
    if (!enabled) { setElements([]); setAnnotationImage(null); setComment(""); }
  }
  function removeElement(id: number) {
    command("deselect",{elementId:id}); setElements(old => old.filter(el => el.id !== id));
    setAnnotationImage(null);
  }
  function submitComment() {
    if (!elements.length || (action === "change" && !comment.trim())) return;
    if (action === "source" && elements.length === 1 && elements[0].source && onSource) {
      onSource(elements[0].source,elements[0].line);
    } else {
      const instruction = action === "styles" ? "Inspect styles for" : action === "source" ? "Find the source for" :
        action === "explain" ? "Explain" : action === "bug" ? "Investigate and report a bug for" : "Visual Preview feedback on";
      const context = elements.map(el => {
        const details = [el.tag,el.role && "role " + el.role,el.label && "label " + el.label,el.text && "text " + el.text].filter(Boolean).join(", ");
        return el.selector + " (" + details + ") at " + el.path + ". Viewport " + el.viewport + ". Styles: " + el.styles;
      }).join("\n");
      onVisualComment(instruction + ":\n" + sanitizePreviewText(context,4000) + "\n" + sanitizePreviewText(comment,2000));
    }
    command("annotate",{enabled:false}); setAnnotating(false); setElements([]); setComment(""); setAnnotationImage(null);
  }
  function changeDevice(next: Device) {
    setDevice(next); setCustom(null); setRotated(false); setZoom("fit");
  }
  const preset = device === "mobile" ? [390,844] : device === "tablet" ? [768,1024] :
    device === "desktop" ? [1440,900] : [stageSize.width,stageSize.height];
  const viewport = custom ?? {width:rotated ? preset[1] : preset[0],height:rotated ? preset[0] : preset[1]};
  const scale = zoom === "fit" ? Math.min(1,stageSize.width / viewport.width,stageSize.height / viewport.height) : zoom / 100;
  function resizeViewport(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const start = {x:e.clientX,y:e.clientY,width:viewport.width,height:viewport.height};
    function move(event: PointerEvent) {
      setCustom({width:Math.round(Math.max(240,Math.min(3000,start.width + (event.clientX-start.x)/scale))),
        height:Math.round(Math.max(200,Math.min(3000,start.height + (event.clientY-start.y)/scale)))});
    }
    function end() { target.removeEventListener("pointermove",move); target.removeEventListener("pointerup",end); target.removeEventListener("pointercancel",end); }
    target.addEventListener("pointermove",move); target.addEventListener("pointerup",end); target.addEventListener("pointercancel",end);
  }
  function resizeDrawer(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault(); const target = e.currentTarget; target.setPointerCapture(e.pointerId);
    const y = e.clientY, height = drawerHeight;
    function move(event: PointerEvent) { setDrawerHeight(Math.max(100,Math.min((wrapper.current?.clientHeight ?? 600) - 90,height + y - event.clientY))); }
    function end() { target.removeEventListener("pointermove",move); target.removeEventListener("pointerup",end); target.removeEventListener("pointercancel",end); }
    target.addEventListener("pointermove",move); target.addEventListener("pointerup",end); target.addEventListener("pointercancel",end);
  }
  function openExternal() {
    if (active) window.open(active.url.replace(/\/$/,"") + (safePortalPath(path) ?? "/"),"_blank","noopener,noreferrer");
    setMenu(null);
  }
  function fullscreen() {
    setMenu(null);
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrapper.current?.requestFullscreen().catch(() => setErr("Fullscreen unavailable"));
  }
  function sendLog(log: Log) {
    onVisualComment("Investigate this Preview " + log.kind + " " + log.level + " event at " +
      sanitizePreviewText(path,300) + ": " + sanitizePreviewText(log.message,500));
  }
  const toggleMenu = (next: typeof menu) => setMenu(current => current === next ? null : next);
  const actions: [Action,string][] = [["change","Request change"],["styles","Inspect styles"],["source","Find source"],["explain","Explain"],["bug","Report bug"]];

 return {
    threadId, revision, discovery, initialPort, initialPath, startup, onHealth, onStart,
    onTerminal, onSource, onTitle, onVisualComment, visible, fallback, data, running, port,
    setPort, path, setPath, framePath, setFramePath, address, setAddress, activated,
    setActivated, menu, setMenu, device, setDevice, rotated, setRotated, custom, setCustom,
    zoom, setZoom, stageSize, setStageSize, drawer, setDrawer, drawerHeight, setDrawerHeight,
    logs, setLogs, annotating, setAnnotating, elements, setElements, action, setAction, comment,
    setComment, annotationImage, setAnnotationImage, before, setBefore, after, setAfter,
    difference, setDifference, autoCapture, setAutoCapture, pending, setPending, err, setErr,
    frame, wrapper, stage, toolbar, snap, sequence, initialApplied, previousRevision, callbacks,
    titleRef, active, command, capture, selectPort, navigate, annotate, removeElement,
    submitComment, changeDevice, preset, viewport, scale, resizeViewport, resizeDrawer,
    openExternal, fullscreen, sendLog, toggleMenu, actions,
  };
}
