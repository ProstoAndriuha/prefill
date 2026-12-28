import { useEffect, useRef, useState } from "react";
import "./response.css";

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
    <button type="button" className="code-mini-btn response-copy-btn" onClick={() => void copy()}>{state === "copied" ? "Copied" : label}</button>
    <span className="response-copy-status" role="status">{state === "error" ? "Copy unavailable. Select the text to copy it." : state === "copied" ? "Copied to clipboard." : ""}</span>
  </span>;
}

export function isUnifiedDiff(text: string): boolean {
  return /^diff --git /m.test(text) || (/^--- .+/m.test(text) && /^\+\+\+ .+/m.test(text) && /^@@ /m.test(text));
}

export function DiffBlock({ text }: { text: string }) {
  return <pre className="response-diff" tabIndex={0} aria-label="Unified diff"><code>
    {text.split("\n").map((line, i, lines) => {
      const kind = line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") || line.startsWith("index ") ? "meta"
        : line.startsWith("@@") ? "hunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "remove" : "context";
      return <span key={i} className={`response-diff-${kind}`}>{line}{i < lines.length - 1 ? "\n" : ""}</span>;
    })}
  </code></pre>;
}

export function CodeBlock({ text, language }: { text: string; language?: string }) {
  const lang = language?.trim().split(/\s+/)[0] || "text";
  const diff = /^(diff|patch)$/i.test(lang) || isUnifiedDiff(text);
  return <div className="code-fence response-code-block">
    <div className="code-fence-head"><span>{diff ? "diff" : lang}</span><CopyButton text={text} /></div>
    {diff ? <DiffBlock text={text} /> : <pre tabIndex={0}><code>{text}</code></pre>}
  </div>;
}

