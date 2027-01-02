import { burstOn } from "../../shared/celebrate";
import { CodeIcon } from "./CodeIcon";
import { activitySummary, toolCategory, toolLabel } from "./toolActivity";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { MarkdownView } from "./MarkdownView";
import { CopyButton, DiffBlock, isUnifiedDiff } from "./ResponsePrimitives";
import "./response.css";

export const ResponseCard = memo(function ResponseCard({ text, stats, streaming = false }: { text: string; stats?: string; streaming?: boolean }) {
  return <div className="code-card response-card">
    <MarkdownView text={text} />
    {!streaming && <div className="response-card-actions"><CopyButton text={text} label="Copy response" />
      {stats && <span className="code-response-stats">{stats}</span>}</div>}
    {streaming && <div className="response-streaming"><span aria-hidden="true" /> Responding</div>}
  </div>;
});

export function Thinking() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <div className="code-progress response-thinking">
    <span aria-hidden="true" /><span role="status">Thinking</span>
    {seconds > 0 && <time dateTime={`PT${seconds}S`}>{seconds}s</time>}
  </div>;
}

interface ActivityItem {
  id: string;
  title?: string;
  progress?: string;
  body: string;
  status?: "running" | "ok" | "error";
}

export function ToolActivity({ items, elapsed, live }: { items: ActivityItem[]; elapsed?: string; live: boolean }) {
  const running = items.find(item => item.status === "running");
  const failed = items.filter(item => item.status === "error").length;
  const [manual, setManual] = useState<boolean>();
  const expanded = manual ?? (live || failed > 0);
  const previousFailures = useRef(failed);
  useEffect(() => {
    if (failed > previousFailures.current) setManual(true);
    previousFailures.current = failed;
  }, [failed]);
  if (!elapsed && items.length === 1) return <ToolCard {...items[0]} />;
  return <section className="response-activity">
    <button type="button" className="response-activity-toggle" aria-expanded={expanded}
      onClick={() => setManual(!expanded)}>
      <span>{elapsed ?? activitySummary(items)}</span>
      <CodeIcon name="chevron" size={14} />
      {!!failed && <span className="response-failed">{failed} failed</span>}
      {running && !expanded && <span className="code-tool-activity">{toolCategory(running.title).action}</span>}
    </button>
    {expanded && <div className="response-steps">
      {elapsed && items.length > 1 && <div className="response-step-count">{activitySummary(items)}</div>}
      {items.map(item => <ToolCard key={item.id} {...item} />)}
    </div>}
  </section>;
}

const ToolCard = memo(function ToolCard({ title, body, progress, status = "ok" }: ActivityItem) {
  const [expanded, setExpanded] = useState(status === "error");
  useEffect(() => {
    if (status === "error") setExpanded(true);
  }, [status]);
  const category = toolCategory(title);
  const previous = useRef(status);
  const toggle = useRef<HTMLButtonElement>(null);
  const [completed, setCompleted] = useState(false);
  useEffect(() => {
    const finished = previous.current === "running" && status === "ok";
    previous.current = status;
    if (status !== "ok") setCompleted(false);
    if (!finished) return;
    setCompleted(true);
    // Only celebrate explicit test summaries from a newly completed execution.
    if (/\b[1-9]\d* (?:tests? )?passed\b|^# pass [1-9]\d*$/im.test(body) &&
        !/\b[1-9]\d* (?:tests? )?failed\b|^# fail [1-9]|^FAIL\b/im.test(body)) {
      burstOn(toggle.current?.querySelector("svg"), {count: 16, distance: 38, size: 4, colors: ["#27a86a", "#62c990", "#e6a740"]});
    }
  }, [status, body]);
  const lines = useMemo(() => body && status !== "running" ? body.trimEnd().split("\n").length : 0, [body, status]);
  return <div data-completed={completed || undefined} className={`response-step response-tool-${status}`}>
    {progress && <div className="response-progress-note"><MarkdownView text={progress} /></div>}
    <button ref={toggle} type="button" className="response-step-toggle" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>
      {status === "running" ? <span className="code-tool-activity" /> : <CodeIcon name={completed ? "check" : category.icon} size={15} />}
      <span className="response-step-name" title={title}>{status === "error" ? title : toolLabel(title, status === "running")}</span>
      {status === "error" ? <span className="response-failed">Failed</span>
        : !!lines && <span className="response-line-count">{lines} {lines === 1 ? "line" : "lines"}</span>}
      <CodeIcon name="chevron" size={13} />
    </button>
    {expanded && <div className="response-output">
      {body ? <>
        <div className="response-tool-actions"><span>Output</span><CopyButton text={body} label="Copy output" /></div>
        {isUnifiedDiff(body) ? <DiffBlock text={body} /> : <pre className="code-tool-body" tabIndex={0}>{body}</pre>}
      </> : <p className="response-empty-output">{status === "running" ? "Waiting for output…" : "No output returned."}</p>}
    </div>}
  </div>;
});

export function StatusCard({ title, body }: { title?: string; body: string }) {
  const error = title?.toLowerCase() === "error";
  return <div className={`code-card response-notice ${error ? "response-notice-error" : ""}`} role={error ? "alert" : "status"}>
    <strong>{title || "Update"}</strong><p>{body}</p>
  </div>;
}
