import { useEffect, useMemo, useState } from "react";
import { MAX_CHART_CELLS, vizFrom, type Selection } from "./viz";

// ── Visualize panel: multi-series charts, Pie/Donut, progress, heatmap, sparkline, status

import { VIZ_TYPES, arcPath, type VizType } from "./sheet-viz-geometry";
import { VizHeader } from "./SheetVizHeader";

export function Visualize({ sel, suggested, onClose, onSelectData }: { sel: Selection; suggested?: boolean; onClose: () => void; onSelectData?: () => void }) {
  const data = useMemo(() => (sel.tooLarge ? null : vizFrom(sel)), [sel]);
  const numeric = data !== null && data.values.length > 0;
  const [type, setType] = useState<VizType>(() => (numeric ? "bar" : "status"));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  if (data === null) {
    return (
      <div className="viz-panel" role="dialog" aria-modal="true" aria-label="Visualize selection">
        <VizHeader sel={sel} suggested={suggested} onClose={onClose} hideSuggestedAddress />
        <div className="viz-body">
          <div className="viz-status">
            <div className="viz-need-data">
              <p>
                {suggested
                  ? `The data around your cursor exceeds the ${MAX_CHART_CELLS.toLocaleString()}-cell chart limit. Select a smaller range to draw one.`
                  : `This range has ${sel.total.toLocaleString()} cells. Charts can read up to ${MAX_CHART_CELLS.toLocaleString()} cells. Select a smaller range to draw one.`}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }
  const allValues = data.series.length ? data.series.flatMap((s) => s.values) : data.values;
  const max = Math.max(1, ...allValues.map((v) => Math.abs(v)));
  const min = Math.min(0, ...allValues);
  const W = 540,
    H = 236,
    padL = 48,
    padB = 34,
    padT = 14,
    padR = 12;
  const plotW = W - padL - padR,
    plotH = H - padT - padB;
  const scaleY = (v: number) => padT + plotH - ((v - min) / (max - min || 1)) * plotH;
  const chartPalette = ["#E6BE58", "#E89570", "#69BE89", "#72A8E8", "#A48BEA", "#4DC5B1"];
  const catCount = Math.max(1, data.values.length);
  const seriesList = data.series.length ? data.series : [{ name: "Value", values: data.values }];
  const pieValues = data.values.map((v) => Math.max(0, Math.abs(v)));
  const pieTotal = pieValues.reduce((a, b) => a + b, 0);
  let pieAngle = -Math.PI / 2;

  return (
    <div className="viz-panel" role="dialog" aria-modal="true" aria-label="Visualize selection">
      <VizHeader sel={sel} suggested={suggested} onClose={onClose} />
      <div className="viz-tabs" role="tablist" aria-label="Visualization type">
        {VIZ_TYPES.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={type === id}
            disabled={!numeric && id !== "status"}
            title={!numeric && id !== "status" ? "Needs numbers — select a range that includes numeric cells" : undefined}
            onClick={() => setType(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="viz-body">
        {!numeric ? (
          <div className="viz-status">
            {(data.texts.length ? data.texts : sel.cells.map((c) => c.text)).filter(Boolean).slice(0, 14).map((t, i) => (
              <span key={i} className="viz-chip" style={{ borderColor: chartPalette[i % chartPalette.length] }}>
                <i style={{ background: chartPalette[i % chartPalette.length] }} />
                {t}
              </span>
            ))}
            {!data.texts.length && <p className="preview-note">Select a range with numbers to see charts, progress bars and heatmaps.</p>}
            <div className="viz-need-data">
              <p>Bar, line, pie, progress, heatmap and sparkline need numbers. Text-only ranges work with Status chips.</p>
              {onSelectData && (
                <button type="button" className="viz-select-data" onClick={onSelectData}>
                  Select data
                </button>
              )}
            </div>
          </div>
        ) : type === "bar" ? (
          <svg key="bar" viewBox={`0 0 ${W} ${H}`} className="viz-svg" role="img" aria-label="Bar chart preview">
            {[0, 0.5, 1].map((t) => {
              const v = min + (max - min) * t;
              const y = scaleY(v);
              return (
                <g key={t}>
                  <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--color-hair)" strokeDasharray="2 3" />
                  <text x={padL - 6} y={y + 3} textAnchor="end" className="viz-axis">
                    {Math.abs(v) >= 1000 ? Math.round(v / 100) / 10 + "k" : Math.round(v * 100) / 100}
                  </text>
                </g>
              );
            })}
            <line x1={padL} x2={W - padR} y1={scaleY(0)} y2={scaleY(0)} stroke="var(--color-ink)" strokeOpacity={0.35} />
            {data.labels.map((label, ci) => {
              const groupW = plotW / catCount;
              const multi = seriesList.length > 1;
              const innerGap = multi ? 2 : 0;
              const usableW = Math.max(8, groupW - 10);
              const bw = Math.max(4, Math.min(44, (usableW - innerGap * (seriesList.length - 1)) / seriesList.length));
              const totalBarsW = bw * seriesList.length + innerGap * (seriesList.length - 1);
              const startX = padL + ci * groupW + (groupW - totalBarsW) / 2;
              return (
                <g key={ci}>
                  {seriesList.map((ser, si) => {
                    const v = ser.values[ci] ?? 0;
                    const y = scaleY(Math.max(0, v));
                    const h = Math.max(1, Math.abs(scaleY(v) - scaleY(0)));
                    const fill = multi ? chartPalette[si % chartPalette.length] : chartPalette[ci % chartPalette.length];
                    return (
                      <rect
                        key={si}
                        x={startX + si * (bw + innerGap)}
                        y={Math.min(y, scaleY(0))}
                        width={bw}
                        height={h}
                        style={{ animationDelay: `${Math.min(180, si * 55 + ci * 12)}ms` }}
                        fill={fill}
                        stroke="var(--color-ink)"
                      >
                        <title>{`${label} — ${ser.name}: ${v}`}</title>
                      </rect>
                    );
                  })}
                  <text x={padL + (ci + 0.5) * groupW} y={H - padB + 15} textAnchor="middle" className="viz-axis">
                    <title>{label ?? ""}</title>
                    {label && label.length > 14 ? `${label.slice(0, 13)}…` : (label ?? "")}
                  </text>
                </g>
              );
            })}
          </svg>
        ) : type === "line" || type === "sparkline" ? (
          <svg key={type} viewBox={type === "sparkline" ? `0 0 ${W} 90` : `0 0 ${W} ${H}`} className="viz-svg" role="img" aria-label="Line chart preview">
            {type === "line" &&
              [0, 0.5, 1].map((t) => {
                const v = min + (max - min) * t;
                const y = scaleY(v);
                return (
                  <g key={t}>
                    <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--color-hair)" strokeDasharray="2 3" />
                    <text x={padL - 6} y={y + 3} textAnchor="end" className="viz-axis">
                      {Math.abs(v) >= 1000 ? Math.round(v / 100) / 10 + "k" : Math.round(v * 100) / 100}
                    </text>
                  </g>
                );
              })}
            {(type === "sparkline" ? [seriesList[0]] : seriesList).map((ser, si) => {
              const stroke = seriesList.length > 1 ? chartPalette[si % chartPalette.length] : "var(--color-ink)";
              const pts = ser.values.map((v, i) => {
                const x = padL + (ser.values.length === 1 ? plotW / 2 : (i / (ser.values.length - 1)) * plotW);
                const y = type === "sparkline" ? 70 - ((v - min) / (max - min || 1)) * 55 : scaleY(v);
                return { x, y, v };
              });
              return (
                <g key={si}>
                  <polyline pathLength={1} fill="none" stroke={stroke} strokeWidth={2.2} points={pts.map((p) => `${p.x},${p.y}`).join(" ")} />
                  {pts.map((p, i) => (
                    <circle key={i} cx={p.x} cy={p.y} r={3.2} fill={stroke} stroke="var(--color-ink)">
                      <title>{`${data.labels[i]} — ${ser.name}: ${p.v}`}</title>
                    </circle>
                  ))}
                </g>
              );
            })}
            {type === "line" &&
              data.labels.map((label, i) => {
                const x = padL + (catCount === 1 ? plotW / 2 : (i / (catCount - 1)) * plotW);
                return (
                  <text key={i} x={x} y={H - padB + 15} textAnchor="middle" className="viz-axis">
                    <title>{label ?? ""}</title>
                    {label && label.length > 14 ? `${label.slice(0, 13)}…` : (label ?? "")}
                  </text>
                );
              })}
          </svg>
        ) : type === "pie" ? (
          <div className="viz-pie-wrap">
            <svg viewBox="0 0 210 210" className="viz-pie-svg" role="img" aria-label="Pie donut chart preview">
              {pieTotal <= 0 ? (
                <circle cx={105} cy={105} r={82} fill="var(--color-side)" stroke="var(--color-hair)" />
              ) : (
                pieValues.map((v, i) => {
                  const slice = (v / pieTotal) * Math.PI * 2;
                  if (slice <= 0) return null;
                  const start = pieAngle;
                  const end = pieAngle + (slice >= Math.PI * 2 ? Math.PI * 2 - 0.0001 : slice);
                  pieAngle += slice;
                  return (
                    <path
                      key={i}
                      d={arcPath(105, 105, 90, 48, start, end)}
                      fill={chartPalette[i % chartPalette.length]}
                      stroke="var(--color-paper)"
                      strokeWidth={1.5}
                    >
                      <title>{`${data.labels[i]}: ${data.values[i]} (${Math.round((v / pieTotal) * 1000) / 10}%)`}</title>
                    </path>
                  );
                })
              )}
              <text x={105} y={102} textAnchor="middle" className="viz-pie-total">
                {Math.abs(pieTotal) >= 1000 ? `${Math.round(pieTotal / 100) / 10}k` : Math.round(pieTotal * 100) / 100}
              </text>
              <text x={105} y={117} textAnchor="middle" className="viz-pie-sub">
                Total
              </text>
            </svg>
            <div className="viz-pie-legend">
              {data.labels.map((label, i) => {
                const v = pieValues[i] ?? 0;
                const pct = pieTotal > 0 ? Math.round((v / pieTotal) * 1000) / 10 : 0;
                return (
                  <div key={i} className="viz-pie-legend-item">
                    <i style={{ background: chartPalette[i % chartPalette.length] }} />
                    <span title={label}>{label}</span>
                    <b>{pct}%</b>
                  </div>
                );
              })}
            </div>
          </div>
        ) : type === "progress" ? (
          <div className="viz-progress">
            {data.values.map((v, i) => (
              <div key={i} className="viz-progress-row">
                <span className="w-28 truncate font-mono text-[11.5px]">{data.labels[i]}</span>
                <span className="viz-bar">
                  <i style={{ width: `${Math.max(2, Math.min(100, (Math.abs(v) / max) * 100))}%`, background: chartPalette[i % chartPalette.length] }} />
                </span>
                <span className="w-20 text-right font-mono text-[11.5px]">{Math.round((Math.abs(v) / max) * 100)}%</span>
              </div>
            ))}
          </div>
        ) : type === "heatmap" ? (
          <div className="viz-heatmap" style={{ gridTemplateColumns: `repeat(${Math.min(6, data.values.length)}, minmax(48px, 1fr))` }}>
            {data.values.map((v, i) => {
              const t = Math.abs(v) / max;
              return (
                <div key={i} style={{ background: `color-mix(in srgb, ${chartPalette[i % chartPalette.length]} ${Math.round(18 + t * 70)}%, var(--color-paper))` }} title={`${data.labels[i]}: ${v}`}>
                  <b>{Math.round(v * 100) / 100}</b>
                  <span>{data.labels[i]?.slice(0, 9)}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="viz-status">
            {data.labels.map((label, i) => (
              <span key={i} className="viz-chip" style={{ borderColor: chartPalette[i % chartPalette.length] }}>
                <i style={{ background: chartPalette[i % chartPalette.length] }} />
                {label} · {data.values[i] ?? ""}
              </span>
            ))}
          </div>
        )}
        {numeric && data.series.length > 1 && (type === "bar" || type === "line") && (
          <div className="viz-legend">
            {data.series.map((s, i) => (
              <span key={s.name}>
                <i style={{ background: chartPalette[i % chartPalette.length] }} />
                {s.name}: {Math.round(s.values.reduce((a, b) => a + b, 0) * 100) / 100}
              </span>
            ))}
          </div>
        )}
        <p className="preview-note">
          {type === "bar" || type === "line"
            ? "Recommended for comparing values across categories."
            : type === "pie"
              ? "Shows each category's share of the total."
              : type === "progress"
                ? "Best for targets and completion."
                : type === "heatmap"
                  ? "Shows concentration at a glance."
                  : type === "sparkline"
                    ? "A compact trend for dashboards."
                    : "Quick status summary of the selected rows."}
        </p>
      </div>
    </div>
  );
}
