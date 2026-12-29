import { useEffect, useRef, useState } from "react";
import { MarkdownView } from "./MarkdownView";
import { CopyButton, DiffBlock, isUnifiedDiff } from "./ResponsePrimitives";
import "./response.css";

export function ResponseCard({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return <div className="code-card response-card">
    <MarkdownView text={text} />
    {!streaming && <div className="response-card-actions"><CopyButton text={text} label="Copy response" /></div>}
    {streaming && <div className="response-streaming"><span aria-hidden="true" /> Responding</div>}
  </div>;
}

export function ToolCard({ title, body, status = "ok" }: { title?: string; body: string; status?: "running" | "ok" | "error" }) {
  const [expanded, setExpanded] = useState(status === "error");
  const touched = useRef(false);
  useEffect(() => {
    if (status === "error") setExpanded(true);
    else if (!touched.current) setExpanded(false);
  }, [status]);
  return <details className={`code-card tool response-tool response-tool-${status}`} open={expanded}
    onToggle={(e) => {
      if (e.currentTarget.open !== expanded) {
        touched.current = true;
        setExpanded(e.currentTarget.open);
      }
    }}>
    <summary className="code-tool-summary">
      <span className="response-tool-title"><span aria-hidden="true" className="response-chevron">›</span> {title || "Tool"}</span>
      <span className={`response-status response-status-${status}`} aria-label={status === "ok" ? "Completed" : undefined}>{status === "ok" ? "✓" : status === "error" ? "Failed" : "Running"}</span>
    </summary>
    {expanded && <div className="response-tool-content">
      {body ? <>
        <div className="response-tool-actions"><CopyButton text={body} label="Copy output" /></div>
        {isUnifiedDiff(body) ? <DiffBlock text={body} /> : <pre className="code-tool-body" tabIndex={0}>{body}</pre>}
      </> : <p className="response-empty-output">{status === "running" ? "Waiting for output…" : "No output returned."}</p>}
    </div>}
  </details>;
}

export function StatusCard({ title, body }: { title?: string; body: string }) {
  const error = title?.toLowerCase() === "error";
  return <div className={`code-card response-notice ${error ? "response-notice-error" : ""}`} role={error ? "alert" : "status"}>
    <strong>{title || "Update"}</strong><p>{body}</p>
  </div>;
}
