import { useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import type { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import "./terminal.css";

function loadTerminalModules() {
  return Promise.all([
    import("@xterm/xterm"), import("@xterm/addon-fit"),
    import("@xterm/addon-search"), import("@xterm/addon-web-links"),
  ]);
}

type Action =
  | { action: "open" | "resize"; session_id: string; cols: number; rows: number }
  | { action: "read"; session_id: string; cursor: number }
  | { action: "write"; session_id: string; data: string }
  | { action: "keepalive"; session_id: string }
  | { action: "close"; session_id: string };

async function terminalRpc<T>(threadId: string, action: Action, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/code/api/threads/${encodeURIComponent(threadId)}/terminal`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(action), signal,
  });
  if (!response.ok) throw new Error(`Terminal unavailable (${response.status})`);
  return response.json() as Promise<T>;
}

export function closeTerminal(threadId: string, sessionId: string) {
  return terminalRpc(threadId, { action: "close", session_id: sessionId });
}

function encode(bytes: Uint8Array) {
  let value = "";
  for (const byte of bytes) value += String.fromCharCode(byte);
  return btoa(value);
}

function browserTarget(value: string): { port: number; path: string } | undefined {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return;
    const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
    if (port >= 1024 && port <= 65535) return { port, path: url.pathname + url.search + url.hash };
  } catch { /* Ignore invalid links. */ }
}

interface TerminalPanelProps {
  threadId: string; sessionId: string; visible: boolean;
  onAsk: (text: string) => void; onBrowser: (port: number, path: string) => void; onNew: () => void;
}

export function TerminalPanel({ threadId, sessionId, visible, onAsk, onBrowser, onNew }: TerminalPanelProps) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const search = useRef<SearchAddon | null>(null);
  const callbacks = useRef({ onAsk, onBrowser });
  callbacks.current = { onAsk, onBrowser };
  const [status, setStatus] = useState<"connecting" | "connected" | "reconnecting" | "closed">("connecting");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState("");
  const [modules, setModules] = useState<Awaited<ReturnType<typeof loadTerminalModules>>>();
  const visibility = useRef(visible);
  visibility.current = visible;

  useEffect(() => {
    let active = true;
    void loadTerminalModules().then(value => { if (active) setModules(value); })
      .catch(() => { if (active) setStatus("reconnecting"); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!host.current || !modules) return;
    const [{ Terminal }, { FitAddon }, { SearchAddon }, { WebLinksAddon }] = modules;
    const abort = new AbortController();
    const term = new Terminal({
      cursorBlink: true, scrollback: 5000, fontSize: 12,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      theme: { background: "#171717", foreground: "#e5e5e5", cursor: "#e5e5e5", selectionBackground: "#525252" },
    });
    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(new WebLinksAddon((event, uri) => {
      event.preventDefault();
      const target = browserTarget(uri);
      if (target) callbacks.current.onBrowser(target.port, target.path);
      else window.open(uri, "_blank", "noopener,noreferrer");
    }));
    term.open(host.current);
    terminal.current = term; fit.current = fitAddon; search.current = searchAddon;
    const selectionListener = term.onSelectionChange(() => setSelection(term.getSelection()));
    term.attachCustomKeyEventHandler(event => {
      if (((event.ctrlKey && event.shiftKey) || event.metaKey) && event.key.toLowerCase() === "f" && event.type === "keydown") {
        event.preventDefault(); setSearchOpen(true); return false;
      }
      return true;
    });
    let cursor = 0;
    let connected = false;
    let lastContact = 0;
    let writeQueue = Promise.resolve();
    const sendInput = (bytes: Uint8Array) => {
      if (!connected) return;
      for (let i = 0; i < bytes.length; i += 4096) {
        const data = encode(bytes.subarray(i, i + 4096));
        writeQueue = writeQueue.then(async () => {
          if (!connected) return;
          await terminalRpc(threadId, { action: "write", session_id: sessionId, data }, abort.signal);
        }).catch(() => {
          if (!abort.signal.aborted) {
            connected = false; setStatus("reconnecting");
            term.write("\r\n[Terminal input could not be delivered]\r\n");
          }
        });
      }
    };
    const input = term.onData(data => sendInput(new TextEncoder().encode(data)));
    const binary = term.onBinary(data => sendInput(Uint8Array.from(data, c => c.charCodeAt(0))));
    let lastSize = "";
    const resize = () => {
      if (!visibility.current || !host.current?.clientWidth || !host.current?.clientHeight) return;
      try { fitAddon.fit(); } catch { return; }
      const cols = Math.min(500, Math.max(2, term.cols)), rows = Math.min(200, Math.max(1, term.rows));
      const size = `${cols}:${rows}`;
      if (connected && size !== lastSize) {
        lastSize = size;
        void terminalRpc(threadId, { action: "resize", session_id: sessionId, cols, rows }, abort.signal).catch(() => { lastSize = ""; });
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host.current);
    const delay = (ms: number) => new Promise<void>(resolve => {
      const timer = window.setTimeout(done, ms);
      function done() { window.clearTimeout(timer); abort.signal.removeEventListener("abort", done); resolve(); }
      abort.signal.addEventListener("abort", done, { once: true });
    });
    let failures = 0;
    async function run() {
      while (!abort.signal.aborted) {
        try {
          if (!visibility.current) {
            if (connected && Date.now() - lastContact > 300000) {
              await terminalRpc(threadId, { action: "keepalive", session_id: sessionId }, abort.signal);
              lastContact = Date.now();
            }
            await delay(1000);
            continue;
          }
          if (!connected) {
            resize();
            await terminalRpc(threadId, {
              action: "open", session_id: sessionId,
              cols: Math.min(500, Math.max(2, term.cols)), rows: Math.min(200, Math.max(1, term.rows)),
            }, abort.signal);
            if (abort.signal.aborted) break;
            connected = true; lastContact = Date.now(); lastSize = ""; setStatus("connected"); resize();
          }
          const result = await terminalRpc<{ data: string; cursor: number; gap: boolean; closed: boolean }>(
            threadId, { action: "read", session_id: sessionId, cursor }, abort.signal);
          if (abort.signal.aborted) break;
          lastContact = Date.now();
          failures = 0;
          if (result.gap) term.write("\r\n[Terminal output was truncated]\r\n");
          if (result.data) term.write(Uint8Array.from(atob(result.data), c => c.charCodeAt(0)));
          cursor = result.cursor;
          if (result.closed && !result.data) { connected = false; setStatus("closed"); break; }
          await delay(result.data ? 30 : 350);
        } catch {
          if (abort.signal.aborted) break;
          connected = false; setStatus("reconnecting"); await delay(Math.min(15000, 1500 * 2 ** failures++));
        }
      }
    }
    void run();
    return () => {
      abort.abort(); observer.disconnect(); input.dispose(); binary.dispose(); selectionListener.dispose();
      term.dispose(); terminal.current = null; fit.current = null; search.current = null;
    };
  }, [threadId, sessionId, modules]);

  useEffect(() => {
    if (visible) {
      const frame = requestAnimationFrame(() => {
        try { fit.current?.fit(); terminal.current?.focus(); } catch { /* Hidden during layout. */ }
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [visible, modules]);

  return <section className="code-terminal" hidden={!visible} aria-label="Terminal">
    <div className="terminal-toolbar">
      <span className="terminal-status" role="status">{status === "connected" ? "Terminal" : status}</span>
      <button type="button" onClick={() => setSearchOpen(!searchOpen)} aria-expanded={searchOpen}>Find</button>
      <button type="button" disabled={!selection} onClick={() => onAsk(`Explain this terminal output without editing files.\n\n${selection}`)}>Ask agent</button>
      <button type="button" onClick={onNew}>New terminal</button>
    </div>
    {searchOpen && <div className="terminal-search">
      <input autoFocus aria-label="Find in terminal" value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); search.current?.findNext(query); } if (e.key === "Escape") { e.preventDefault(); setSearchOpen(false); terminal.current?.focus(); } }} />
      <button type="button" onClick={() => search.current?.findPrevious(query)}>Previous</button>
      <button type="button" onClick={() => search.current?.findNext(query)}>Next</button>
      <button type="button" onClick={() => setSearchOpen(false)}>Close</button>
    </div>}
    <div className="terminal-host" ref={host} />
  </section>;
}
