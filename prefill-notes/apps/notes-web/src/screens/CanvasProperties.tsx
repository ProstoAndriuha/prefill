import {Glyph} from "./Glyph";

import { Icon, type IconName } from "../icons";
import * as D from "../notes/draw";

import { ISLAND, LIFT, measure, Btn, Swatch } from "./canvas-tools";
import type { useCanvasController } from "./useCanvasController";

export function CanvasProperties({ c }: { c: ReturnType<typeof useCanvasController> }) {
  const {
    doc,
    sel,
    commit,
    selected,
    deleteSel,
    duplicateSel,
    reorderSel,
    style,
    groupSel,
    ungroupSel,
    lockSel,
    subject,
    kinds,
    showPanel,
    cur,
    colored,
    weighted,
    row,
  } = c;
  return (
    <>{showPanel && (
        <div data-ui className={`enter [--enter-y:-4px] drawing-properties absolute top-[108px] left-3 max-h-[calc(100%-180px)] w-[240px] space-y-3 overflow-y-auto p-3 ${ISLAND}`} style={{ boxShadow: LIFT }} role="group" aria-label="Properties" onPointerDown={(e) => e.stopPropagation()}>
          {colored &&
            row(
              "Stroke",
              <>
                <Swatch label="Default ink" on={!cur("color")} onClick={() => style({ color: undefined })} />
                {D.PALETTE.map((c) => (
                  <Swatch key={c} color={c} label={c} on={cur("color") === c} onClick={() => style({ color: c })} />
                ))}
              </>,
            )}
          {kinds.has("box") &&
            row(
              "Fill",
              <>
                <Swatch tint label="No fill" on={!cur("fill")} onClick={() => style({ fill: undefined })} />
                {D.TINTS.map((c) => (
                  <Swatch key={c} color={c} label={`Fill ${c}`} on={cur("fill") === c} onClick={() => style({ fill: c })} />
                ))}
              </>,
            )}
          {weighted &&
            row(
              "Width",
              <>
                {([1, 2, 4] as const).map((w) => (
                  <Btn key={w} small label={["Thin", "Medium", "Bold"][[1, 2, 4].indexOf(w)]} on={(cur("weight") ?? 2) === w} onClick={() => style({ weight: w === 2 ? undefined : w })}>
                    <span className="block w-4 bg-current" style={{ height: w }} />
                  </Btn>
                ))}
              </>,
            )}
          {kinds.has("box") && subject &&
            row(
              "Shape",
              <>
                {(["rect", "ellipse", "diamond"] as const).map((s) => (
                  <Btn key={s} small label={s === "rect" ? "Rectangle" : s[0].toUpperCase() + s.slice(1)} on={subject.every((e) => e.t !== "box" || (e.shape ?? "rect") === s)} onClick={() => style({ shape: s === "rect" ? undefined : s })}>
                    <Icon name={s} />
                  </Btn>
                ))}
              </>,
            )}
          {kinds.has("box") && subject &&
            row(
              "Style",
              (["plain", "dark", "dashed"] as const).map((s) => (
                <Btn key={s} small label={`${s[0].toUpperCase()}${s.slice(1)} box`} on={subject.every((e) => e.t !== "box" || e.style === s)} onClick={() => style({ style: s })}>
                  <span className="block size-4" style={{ border: `1.5px ${s === "dashed" ? "dashed" : "solid"} currentColor`, background: s === "dark" ? "currentColor" : "transparent" }} />
                </Btn>
              )),
            )}
          {kinds.has("arrow") && subject &&
            row(
              "Line",
              <>
                <Btn small label="Dashed" on={subject.some((e) => e.t === "arrow" && e.dashed)} onClick={() => style({ dashed: !subject.some((e) => e.t === "arrow" && e.dashed) })}>
                  <span className="block h-0 w-4 border-t-2 border-dashed border-current" />
                </Btn>
                <Btn small label="Arrowhead" on={subject.some((e) => e.t === "arrow" && e.head)} onClick={() => style({ head: !subject.some((e) => e.t === "arrow" && e.head) })}>
                  <Icon name="arrow" />
                </Btn>
                <Btn small label="Right-angle route" on={subject.every((e) => e.t !== "arrow" || !e.straight)} onClick={() => style({ straight: false })}>
                  <Icon name="elbow" />
                </Btn>
                <Btn small label="Straight" on={subject.every((e) => e.t !== "arrow" || !!e.straight)} onClick={() => style({ straight: true })}>
                  <Icon name="line" />
                </Btn>
              </>,
            )}
          {kinds.has("text") && subject &&
            row(
              "Text",
              <>
                {([1, 2, 3] as const).map((s) => (
                  <Btn key={s} small label={`${["Small", "Medium", "Large"][s - 1]} text`} on={subject.every((e) => e.t !== "text" || e.size === s)} onClick={() => style({ size: s })}>
                    <span className="font-semibold" style={{ fontSize: 9 + s * 3 }}>
                      A
                    </span>
                  </Btn>
                ))}
                <Btn small label="Bold" on={subject.some((e) => e.t === "text" && e.bold)} onClick={() => style({ bold: !subject.some((e) => e.t === "text" && e.bold) })}>
                  <Icon name="bold" />
                </Btn>
              </>,
            )}
          {subject && selected.length > 1 &&
            row(
              "Align",
              <>
                {(
                  [["left", "align-l"], ["center", "align-c"], ["right", "align-r"], ["top", "align-t"], ["middle", "align-m"], ["bottom", "align-b"]] as [D.Align, IconName][]
                ).map(([how, icon]) => (
                  <Btn key={how} small label={`Align ${how}`} onClick={() => commit(D.align(doc, sel, how, measure))}>
                    <Icon name={icon} />
                  </Btn>
                ))}
                <Btn small label="Space out evenly across" disabled={selected.length < 3} onClick={() => commit(D.distribute(doc, sel, "x", measure))}>
                  <Icon name="dist-h" />
                </Btn>
                <Btn small label="Space out evenly down" disabled={selected.length < 3} onClick={() => commit(D.distribute(doc, sel, "y", measure))}>
                  <Icon name="dist-v" />
                </Btn>
              </>,
            )}
          {subject &&
            row(
              "Actions",
              <>
                <Btn small label="Bring to front (])" onClick={() => reorderSel("front")}>
                  <Icon name="front" />
                </Btn>
                <Btn small label="Send to back ([)" onClick={() => reorderSel("back")}>
                  <Icon name="back" />
                </Btn>
                <Btn small label="Duplicate (⌘D)" onClick={duplicateSel}>
                  <Icon name="copy" />
                </Btn>
                <Btn small label={selected.some((e) => e.group) && selected.length > 1 && selected.every((e) => e.group === selected[0].group) ? "Ungroup (⇧⌘G)" : "Group (⌘G)"} disabled={selected.length < 2 && !selected.some((e) => e.group)} onClick={() => (selected.every((e) => e.group && e.group === selected[0].group) ? ungroupSel() : groupSel())}>
                  <Icon name="group" />
                </Btn>
                <Btn small label="Lock in place (⇧⌘L)" onClick={() => lockSel(true)}>
                  <Glyph name="lock" />
                </Btn>
                <Btn small label="Delete (Del)" onClick={deleteSel}>
                  <Icon name="trash" />
                </Btn>
              </>,
            )}
        </div>
      )}</>
  );
}
