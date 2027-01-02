import { type CSSProperties } from "react";

import { Page } from "./Page";

import type { useReaderController } from "./useReaderController";

export function ReaderSection({ c, source }: { c: ReturnType<typeof useReaderController>; source: NonNullable<ReturnType<typeof useReaderController>["source"]> }) {
  const {
    panel,
    page,
    focus,
    hide,
    prefs,
    group,
    setGroup,
    penOnly,
    tool,
    color,
    weight,
    selected,
    scroll,
    pos,
    touch,
    swiped,
    bookRef,
    placed,
    fixed,
    layout,
    paginated,
    rtl,
    spread,
    update,
    clear,
    close,
    batch,
    save,
    editor,
    restore,
    go,
    scrolled,
    turn,
    expand,
    pages,
  } = c;
  return (
    <div
              ref={scroll}
              tabIndex={0}
              aria-label="Reading area"
              dir={rtl ? "rtl" : "ltr"}
              className={
                "bk-scroll " +
                (tool ? "bk-drawing " : "") +
                (prefs.fit ? "bk-fit " : "") +
                (paginated ? "bk-paginated " : "") +
                (spread ? "bk-spread" : "") +
                (layout === "Spread" && !fixed ? " bk-columns" : "")
              }
              onScroll={scrolled}
              onLoadCapture={() => {
                if (paginated) restore(page, pos.current);
              }}
              style={
                {
                  "--bk-size": prefs.size + "px",
                  "--bk-font":
                    prefs.font === "Prefill Sans"
                      ? "var(--font-sans)"
                      : prefs.font === "Prefill Mono"
                        ? "var(--font-mono)"
                        : prefs.font,
                  "--bk-weight": prefs.boldness,
                  "--bk-tracking": prefs.tracking + "em",
                  "--bk-hyphens": prefs.hyphens ? "auto" : "none",
                  "--bk-height": prefs.spacing,
                  "--bk-pad": prefs.margin + "%",
                  "--bk-column-pad": prefs.margin + "cqw",
                  "--bk-align": prefs.align,
                  "--bk-light": prefs.dim ? ".72" : "1",
                  "--bk-direction": prefs.vertical ? "vertical-rl" : "horizontal-tb",
                } as CSSProperties
              }
              onTouchStart={(e) => {
                if (e.touches.length === 1) touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
              }}
              onTouchEnd={(e) => {
                const dx = e.changedTouches[0].clientX - touch.current.x;
                const dy = e.changedTouches[0].clientY - touch.current.y;
                if (
                  !tool &&
                  !panel &&
                  !selected.length &&
                  getSelection()?.isCollapsed &&
                  !prefs.vertical &&
                  layout !== "Continuous" &&
                  Math.abs(dx) > 60 &&
                  Math.abs(dx) > Math.abs(dy) * 1.6 &&
                  prefs.zoom <= 1
                ) {
                  swiped.current = Date.now();
                  turn((dx < 0 ? 1 : -1) * (source.epub?.rtl ? -1 : 1));
                }
              }}
              onClick={(e) => {
                if (Date.now() - swiped.current < 350) return;
                const target = e.target as HTMLElement;
                const figure = target.closest("img,table");
                if (figure && source.epub && !tool && getSelection()?.isCollapsed && !target.closest("a")) {
                  expand(figure, "Expanded figure");
                  return;
                }
                const link = target.closest("a");
                if (link) {
                  e.preventDefault();
                  const { external, page: n, target: anchor } = link.dataset;
                  if (external) {
                    if (confirm("Open " + external + "?")) window.open(external, "_blank", "noopener,noreferrer");
                  } else if (n) {
                    if (+n < 0) return;
                    if (source.epub && link.dataset.footnote) {
                      const ref = Array.from(source.epub.section(+n).querySelectorAll<HTMLElement>("[data-anchor]")).find(
                        (el) => el.dataset.anchor === anchor,
                      );
                      if (ref) {
                        expand(ref, "Footnote");
                        return;
                      }
                    }
                    go(+n, 0, true);
                    requestAnimationFrame(() =>
                      Array.from(scroll.current?.querySelectorAll<HTMLElement>("[data-anchor]") || [])
                        .find((x) => x.dataset.anchor === anchor)
                        ?.scrollIntoView(),
                    );
                  }
                  return;
                }
                if (tool || target.closest("button") || !getSelection()?.isCollapsed) return;
                if (selected.length) {
                  clear();
                  return;
                }
                if (panel) {
                  close();
                  return;
                }
                const r = e.currentTarget.getBoundingClientRect(),
                  x = (e.clientX - r.left) / r.width;
                if (!prefs.vertical && layout !== "Continuous" && (x < 0.18 || x > 0.82))
                  turn((x < 0.18 ? -1 : 1) * (source.epub?.rtl ? -1 : 1));
                else hide(!focus);
              }}
            >
              {pages.map((n) => (
                <Page
                  key={n}
                  source={source}
                  page={n}
                  marks={placed}
                  tool={tool}
                  group={group}
                  setGroup={setGroup}
                  batch={batch}
                  penOnly={penOnly}
                  color={color}
                  weight={weight}
                  navigate={(n) => go(n, 0, true)}
                  crop={prefs.crop}
                  publisher={prefs.publisher}
                  zoom={prefs.zoom}
                  rotation={prefs.rotation}
                  layout={layout}
                  refresh={JSON.stringify(prefs)}
                  edit={editor}
                  save={save}
                  cover={(s) => {
                    if (!bookRef.current.cover) update({ cover: s });
                  }}
                />
              ))}
            </div>
  );
}
