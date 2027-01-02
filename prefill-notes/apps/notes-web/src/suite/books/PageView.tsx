
import { Lasso } from "./Lasso";

import "pdfjs-dist/web/pdf_viewer.css";

import { Shape } from "./page-tools";
import type { usePageController } from "./usePageController";

export function PageView({ c }: { c: ReturnType<typeof usePageController> }) {
  const {
    batch,
    boxes,
    canvas,
    choices,
    crop,
    down,
    draft,
    drawing,
    edit,
    epub,
    error,
    group,
    host,
    layout,
    links,
    marks,
    move,
    navigate,
    numbers,
    page,
    pdf,
    penOnly,
    pins,
    point,
    rotation,
    save,
    setChoices,
    setDraft,
    setGroup,
    source,
    text,
    tool,
    width,
    zoom,
  } = c;
  return (
    <div
      data-page={page}
      data-layout={layout}
      role="group"
      aria-label={source.labels[page]}
      ref={host}
      className={"bk-page " + (pdf ? "bk-pdf" : epub?.fixed ? "bk-fixed" : "bk-prose")}
      style={
        pdf || epub?.fixed
          ? { clipPath: pdf && crop ? "inset(4%)" : undefined, width: zoom * (layout === "Spread" ? 50 : 100) + "%" }
          : {}
      }
      onClick={(e) => {
        if (drawing || !getSelection()?.isCollapsed) return;
        const r = host.current!.getBoundingClientRect(),
          x = e.clientX - r.left,
          y = e.clientY - r.top;
        const hits = boxes.filter((b) => x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height);
        const choices = marks.filter((m) => hits.some((b) => b.id === m.id));
        if (choices.length) {
          e.stopPropagation();
          if (choices.length === 1) edit(choices[0]);
          else setChoices(choices);
        }
      }}
    >
      {!!choices.length && (
        <div className="bk-overlap" role="group" aria-label="Overlapping annotations">
          {choices.map((m) => (
            <button
              key={m.id}
              style={{ borderLeft: "4px solid " + m.color }}
              onClick={() => {
                setChoices([]);
                edit(m);
              }}
            >
              {m.kind} · {(m.note || m.quote)?.slice(0, 40)}
            </button>
          ))}
          <button onClick={() => setChoices([])}>Cancel</button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {links.map(({ rect: [x, y, a, b], page: n }, i) => (
        <button
          key={i}
          className="bk-internal"
          style={{
            position: "absolute",
            left: Math.min(x, a),
            top: Math.min(y, b),
            width: Math.abs(x - a),
            height: Math.abs(y - b),
            zIndex: 3,
          }}
          aria-label={"Go to page " + (n + 1)}
          onClick={(e) => {
            e.stopPropagation();
            navigate(n);
          }}
        />
      ))}
      {pdf && <canvas ref={canvas} width={0} height={0} />}
      <div data-index={page} ref={text} className={"bk-text " + (pdf ? "textLayer" : "")} />
      {boxes.map(({ id, ...style }, i) => {
        const m = marks.find((m) => m.id === id);
        if (!m) return null;
        const line = ["Underline", "Strike", "Wavy"].includes(m.kind);
        return (
          <span
            data-id={id}
            key={i}
            className="bk-box"
            data-ink-kind={m.kind}
            style={{
              ...style,
              background: line ? "transparent" : m.color + "80",
              borderBottom: line && m.kind !== "Wavy" ? "2px solid " + m.color : "",
              ...(m.kind === "Wavy"
                ? {
                    backgroundImage:
                      'url("data:image/svg+xml,' +
                      encodeURIComponent(
                        '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="5"><path d="M0 2.5q2 -3 4 0t4 0" fill="none" stroke="' +
                          m.color +
                          '" stroke-width="1.5"/></svg>',
                      ) +
                      '")',
                    backgroundRepeat: "repeat-x",
                    backgroundPosition: "bottom left",
                  }
                : {}),
              height: m.kind === "Strike" ? style.height / 2 : style.height,
            }}
          />
        );
      })}
      {pins.map(({ top, left, group }) => (
        <button
          key={group[0].id}
          className="bk-pin"
          aria-label={group.length > 1 ? group.length + " overlapping notes" : "Note " + group[0].note}
          style={{ top, left: crop && pdf ? left - width * 0.04 : left }}
          onClick={(e) => {
            e.stopPropagation();
            if (group.length === 1) edit(group[0]);
            else setChoices(group);
          }}
        >
          {group.length > 1 ? group.length + "×" : numbers.get(group[0].id)}
        </button>
      ))}
      <svg
        className="bk-ink"
        onClick={(e) => e.stopPropagation()}
        style={{ pointerEvents: drawing ? "auto" : "none", touchAction: penOnly ? "pan-x pan-y pinch-zoom" : "none" }}
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        onPointerDown={down}
        onPointerMove={move}
        onPointerCancel={() => setDraft(undefined)}
        onPointerUp={(e) => {
          if (draft && e.currentTarget.hasPointerCapture(e.pointerId)) {
            save(draft);
            if (["Pin", "Text box"].includes(tool)) edit(draft);
            setDraft(undefined);
          }
        }}
      >
        <g transform={"rotate(" + rotation + " 500 500)"}>
          {marks
            .filter((m) => m.page === page && m.points && m.id !== draft?.id)
            .map((m) => (
              <Shape key={m.id} m={m} />
            ))}
          {draft && <Shape m={draft} />}
          {tool === "Lasso" && (
            <Lasso
              marks={marks.filter((m) => m.page === page && m.points)}
              selected={marks.filter((m) => m.page === page && group.includes(m.id))}
              select={setGroup}
              commit={batch}
              point={point}
              penOnly={penOnly}
            />
          )}
        </g>
      </svg>
    </div>
  );
}
