import { useEffect, useState } from "react";
import { codeApi, type PortalInfo } from "./api";

export function PortalPanel({
  threadId,
  onVisualComment,
}: {
  threadId: string;
  onVisualComment: (prompt: string) => void;
}) {
  const [portals, setPortals] = useState<PortalInfo[]>([]);
  const [activePort, setActivePort] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setErr(null);
    try {
      const res = await codeApi.getPortals(threadId);
      setPortals(res.portals);
      if (res.portals.length > 0 && activePort === null) {
        setActivePort(res.portals[0].port);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to discover ports");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [threadId]);

  useEffect(() => {
    function handleMsg(e: MessageEvent) {
      const data = e.data as {
        type?: string;
        selector?: string;
        tag?: string;
        text?: string;
        comment?: string;
      };
      if (data?.type !== "prefill-portal-comment" || !data.comment) return;
      const snippet = data.text ? ` (text: "${data.text}")` : "";
      onVisualComment(
        `Visual Portal feedback on \`${data.selector || data.tag || "element"}\`${snippet}: ${data.comment}`,
      );
    }
    window.addEventListener("message", handleMsg);
    return () => window.removeEventListener("message", handleMsg);
  }, [onVisualComment]);

  const active = portals.find((p) => p.port === activePort) ?? portals[0] ?? null;

  return (
    <div className="code-portal-wrap">
      <div className="code-review-toolbar">
        <div className="code-row">
          {portals.map((p) => (
            <button
              key={p.port}
              type="button"
              className={`code-file-chip${active?.port === p.port ? " is-active" : ""}`}
              onClick={() => setActivePort(p.port)}
            >
              :{p.port}
            </button>
          ))}
          {portals.length === 0 && !loading && (
            <span style={{ fontSize: 12, color: "var(--color-muted)" }}>No listening dev servers detected</span>
          )}
        </div>
        <button type="button" className="code-btn" onClick={() => void refresh()}>
          {loading ? "Scanning..." : "Scan Ports"}
        </button>
      </div>
      {err && <div className="code-card approval" style={{ margin: 10 }}>{err}</div>}
      {active ? (
        <iframe
          key={`${threadId}-${active.port}`}
          src={active.url}
          title={`Portal :${active.port}`}
          className="code-portal-frame"
          sandbox="allow-scripts allow-same-origin allow-forms allow-modals"
        />
      ) : (
        <div style={{ padding: 16, fontSize: 12, color: "var(--color-muted)", lineHeight: 1.5 }}>
          Start a dev server inside this thread (e.g. <code>pnpm dev</code> or <code>npm run dev</code>), then click <strong>Scan Ports</strong>. Once loaded, click <strong>Annotate UI</strong> inside the preview to leave visual comments directly on elements for <code>ruy</code>.
        </div>
      )}
    </div>
  );
}
