import { memo, useEffect, useMemo, useState } from "react";
import { IronCalc, darkThemeVariables } from "@ironcalc/workbook";
import { Model } from "@ironcalc/wasm-xlsx";
export function palette() {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue("--" + name).trim();
  const dark = style.colorScheme === "dark";
  const ink = dark ? token("color-ink") : "#202124",
    paper = dark ? token("color-paper") : "#ffffff",
    side = dark ? token("color-side") : "#f8f9fa",
    line = dark ? token("color-hair") : "#e1e3e1",
    focusBlue = dark ? "#8ab4f8" : "#1a73e8",
    headerSelBg = dark ? "#1f3a60" : "#d3e3fd",
    headerSelInk = dark ? "#d2e3fc" : "#041e49";
  return {
    ...(dark ? darkThemeVariables : {}),
    "--typography-font-family": token("font-sans"),
    "--typography-font-size": "13px",
    "--palette-common-white": paper,
    "--palette-primary-main": focusBlue,
    "--palette-primary-dark": focusBlue,
    "--palette-primary-light": line,
    "--palette-primary-contrast-text": dark ? "#202124" : "#ffffff",
    "--palette-surface-elevated": paper,
    "--palette-surface-elevated-border": line,
    "--palette-input-background": paper,
    "--palette-input-border": line,
    "--palette-sheet-header-background": side,
    "--palette-sheet-header-corner-background": side,
    "--palette-sheet-header-text-color": dark ? token("color-muted") : "#444746",
    "--palette-sheet-header-border-color": line,
    "--palette-sheet-header-selected-background": headerSelBg,
    "--palette-sheet-header-full-selected-background": focusBlue,
    "--palette-sheet-header-selected-color": headerSelInk,
    "--palette-sheet-grid-color": line,
    "--palette-sheet-default-text-color": ink,
    "--palette-sheet-outline-color": focusBlue,
    "--palette-sheet-outline-editing-color": focusBlue,
    "--palette-sheet-outline-background-color": dark ? "rgba(138, 180, 248, 0.16)" : "rgba(26, 115, 232, 0.10)",
    "--palette-sheet-default-cell-font-family": token("font-sans"),
    "--palette-sheet-header-font": "500 12px " + token("font-sans"),
  };
}

/**
 * Keep `<IronCalc>` mounted across edits, formatting, undo/redo, sheet actions,
 * and autosaves. Incrementing `redraw` supplies a new shallow theme reference so
 * IronCalc repaints its canvas, formula bar, and sheet tabs with zero remount flicker.
 */
export const Canvas = memo(function Canvas({ model, redraw = 0, canEdit = true }: { model: Model; redraw?: number; canEdit?: boolean }) {
  const [root, mount] = useState<HTMLDivElement | null>(null);
  const [theme, setTheme] = useState(palette);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(palette()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-accent"] });
    return () => observer.disconnect();
  }, []);
  const themeVars = useMemo(() => ({ ...theme }), [theme, redraw]);
  return (
    <div ref={mount} className="sheet-canvas">
      {root && <IronCalc model={model} rootContainer={root} themeVariables={themeVars} canEdit={canEdit} />}
    </div>
  );
});
