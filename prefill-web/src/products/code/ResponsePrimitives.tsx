import { CodeIcon } from "./CodeIcon";
import { useEffect, useRef, useState } from "react";
import { DiffViewer } from "./DiffViewer";
import "./response.css";

export function reviewFile(path: string, line?: number) {
  window.dispatchEvent(new CustomEvent("code:review-file", { detail: { path, line } }));
}

export function FileReference({ path, line, children, titlePrefix = "Review" }: { path: string; line?: number; children?: React.ReactNode; titlePrefix?: string }) {
  return <button type="button" className="response-file-reference" onClick={() => reviewFile(path, line)}
    title={`${titlePrefix} ${path}${line ? `:${line}` : ""}`}>{children ?? path}</button>;
}

// Only navigation schemes intended for user activation are allowed.
export function safeHref(value: string): string | undefined {
  const href = value.trim();
  if (!href || /[\u0000-\u0020\u007f\\]/.test(href)) return undefined;
  if (href.startsWith("#") || (href.startsWith("/") && !href.startsWith("//"))) return href;
  try {
    const url = new URL(href);
    return ["https:", "http:", "mailto:"].includes(url.protocol) ? href : undefined;
  } catch {
    return undefined;
  }
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "error">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("error");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2400);
  }
  return <span className="response-copy">
    <button type="button" className="code-mini-btn response-copy-btn" data-copied={state === "copied" || undefined} aria-label={label} title={label} onClick={() => void copy()}>
      <CodeIcon name={state === "copied" ? "check" : "copy"} size={15} />
      {state === "copied" ? "Copied" : label === "Copy response" ? "Copy" : label}
    </button>
    <span className="response-copy-status" data-state={state} role="status">{state === "error" ? "Copy unavailable. Select the text to copy it." : state === "copied" ? "Copied to clipboard." : ""}</span>
  </span>;
}

export function isUnifiedDiff(text: string): boolean {
  return /^diff --git /m.test(text) || (/^--- .+/m.test(text) && /^\+\+\+ .+/m.test(text) && /^@@ /m.test(text));
}

export function DiffBlock({ text }: { text: string }) {
  return <DiffViewer text={text} />;
}

export function CodeBlock({ text, language }: { text: string; language?: string }) {
  const lang = language?.trim().split(/\s+/)[0] || "text";
  const diff = /^(diff|patch)$/i.test(lang) || isUnifiedDiff(text);
  return <div className="code-fence response-code-block">
    <div className="code-fence-head"><span>{diff ? "diff" : lang}</span><CopyButton text={text} /></div>
    {diff ? <DiffBlock text={text} /> : <pre tabIndex={0}><code>{text}</code></pre>}
  </div>;
}

