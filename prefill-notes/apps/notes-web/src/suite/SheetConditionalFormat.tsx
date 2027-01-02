import { useEffect, useState } from "react";
import type { CfRuleInput, ConditionalFormattingView, Model } from "@ironcalc/wasm-xlsx";




const CF_PRESETS = [
  { id: "green", label: "Green fill", bg: "#d9ead3", fg: "#137333" },
  { id: "yellow", label: "Yellow fill", bg: "#fff2cc", fg: "#8a5a00" },
  { id: "red", label: "Red fill", bg: "#f4cccc", fg: "#a50e0e" },
  { id: "blue", label: "Blue fill", bg: "#d2e3fc", fg: "#174ea6" },
] as const;

type CfKind =
  | "gt"
  | "lt"
  | "between"
  | "eq"
  | "contains"
  | "blank"
  | "notBlank"
  | "duplicates"
  | "colorScale"
  | "dataBar";


function describeCfRule(rule: ConditionalFormattingView["cf_rule"]): string {
  switch (rule.type) {
    case "CellIs":
      return `${rule.operator} ${rule.formula}${rule.formula2 ? ` and ${rule.formula2}` : ""}`;
    case "Text":
      return `Text ${rule.operator.toLowerCase()} "${rule.value}"`;
    case "Blanks":
      return "Cell is empty";
    case "NotBlanks":
      return "Cell is not empty";
    case "DuplicateValues":
      return "Duplicate values";
    case "UniqueValues":
      return "Unique values";
    case "ColorScale":
      return "Color scale";
    case "DataBar":
      return "Data bar";
    case "Formula":
      return `Formula ${rule.formula}`;
    default:
      return rule.type;
  }
}

export function ConditionalFormatPanel({
  model,
  sheetIndex,
  defaultRange,
  onChanged,
  onClose,
}: {
  model: Model;
  sheetIndex: number;
  defaultRange: string;
  onChanged: (message: string) => void;
  onClose: () => void;
}) {
  const [range, setRange] = useState(defaultRange);
  const [kind, setKind] = useState<CfKind>("gt");
  const [val1, setVal1] = useState("0");
  const [val2, setVal2] = useState("100");
  const [presetId, setPresetId] = useState<string>("green");
  const [rules, setRules] = useState<ConditionalFormattingView[]>(() => {
    try {
      return model.getConditionalFormattingList(sheetIndex);
    } catch {
      return [];
    }
  });
  const [err, setErr] = useState("");

  useEffect(() => {
    setRange(defaultRange);
  }, [defaultRange]);

  const refresh = () => {
    try {
      setRules(model.getConditionalFormattingList(sheetIndex));
    } catch {
      setRules([]);
    }
  };

  const addRule = (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    const cleanRange = range.trim().toUpperCase();
    if (!cleanRange) {
      setErr("Enter a valid range (e.g. B2:B20).");
      return;
    }
    const preset = CF_PRESETS.find((p) => p.id === presetId) ?? CF_PRESETS[0];
    const dxf = { fill: { color: preset.bg }, font: { color: preset.fg, b: true } };

    let rule: CfRuleInput;
    if (kind === "gt") {
      rule = { type: "CellIs", operator: "GreaterThan", formula: val1.trim() || "0", formula2: null, format: dxf, stop_if_true: false };
    } else if (kind === "lt") {
      rule = { type: "CellIs", operator: "LessThan", formula: val1.trim() || "0", formula2: null, format: dxf, stop_if_true: false };
    } else if (kind === "between") {
      rule = { type: "CellIs", operator: "Between", formula: val1.trim() || "0", formula2: val2.trim() || "100", format: dxf, stop_if_true: false };
    } else if (kind === "eq") {
      rule = { type: "CellIs", operator: "Equal", formula: val1.trim() || "0", formula2: null, format: dxf, stop_if_true: false };
    } else if (kind === "contains") {
      rule = { type: "Text", operator: "Contains", value: val1, format: dxf, stop_if_true: false };
    } else if (kind === "blank") {
      rule = { type: "Blanks", format: dxf, stop_if_true: false };
    } else if (kind === "notBlank") {
      rule = { type: "NotBlanks", format: dxf, stop_if_true: false };
    } else if (kind === "duplicates") {
      rule = { type: "DuplicateValues", format: dxf, stop_if_true: false };
    } else if (kind === "colorScale") {
      rule = {
        type: "ColorScale",
        thresholds: [
          { cfvo: "Min", color: "#f4cccc" },
          { cfvo: { Percentile: 50 }, color: "#fff2cc" },
          { cfvo: "Max", color: "#b6d7a8" },
        ],
      };
    } else {
      rule = {
        type: "DataBar",
        min: null,
        max: null,
        positive_color: "#638ec6",
        negative_color: "#e06666",
        is_gradient: true,
        show_value: true,
      };
    }

    try {
      model.addConditionalFormatting(sheetIndex, cleanRange, rule);
      model.evaluate();
      refresh();
      onChanged("Conditional format rule added");
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not add rule. Check the range format (e.g. A1:C10).");
    }
  };

  const removeRule = (index: number) => {
    try {
      model.deleteConditionalFormatting(sheetIndex, index);
      model.evaluate();
      refresh();
      onChanged("Conditional format rule removed");
    } catch {
      setErr("Could not remove rule.");
    }
  };

  const needsVal1 = kind === "gt" || kind === "lt" || kind === "between" || kind === "eq" || kind === "contains";
  const needsStyle = kind !== "colorScale" && kind !== "dataBar";

  return (
    <aside className="sheet-side-panel" role="dialog" aria-label="Conditional formatting">
      <div className="sheet-pop-head">
        <strong>Conditional formatting</strong>
        <button type="button" className="sheet-pop-x" aria-label="Close" onClick={onClose}>×</button>
      </div>

      <form className="sheet-cf-form" onSubmit={addRule}>
        <label className="sheet-field">
          <span>Apply to range</span>
          <input type="text" value={range} onChange={(e) => setRange(e.target.value)} placeholder="B2:B20" />
        </label>

        <label className="sheet-field">
          <span>Format cells if…</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as CfKind)}>
            <option value="gt">Greater than</option>
            <option value="lt">Less than</option>
            <option value="between">Is between</option>
            <option value="eq">Is equal to</option>
            <option value="contains">Text contains</option>
            <option value="blank">Is empty</option>
            <option value="notBlank">Is not empty</option>
            <option value="duplicates">Duplicate values</option>
            <option value="colorScale">Color scale (Red → Yellow → Green)</option>
            <option value="dataBar">Data bars</option>
          </select>
        </label>

        {needsVal1 && (
          <div className={kind === "between" ? "sheet-table-dims" : undefined}>
            <label className="sheet-field">
              <span>{kind === "between" ? "Min value" : "Value"}</span>
              <input type="text" value={val1} onChange={(e) => setVal1(e.target.value)} />
            </label>
            {kind === "between" && (
              <label className="sheet-field">
                <span>Max value</span>
                <input type="text" value={val2} onChange={(e) => setVal2(e.target.value)} />
              </label>
            )}
          </div>
        )}

        {needsStyle && (
          <div className="sheet-field">
            <span>Formatting style</span>
            <div className="sheet-cf-presets">
              {CF_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={presetId === p.id}
                  style={{ background: p.bg, color: p.fg }}
                  onClick={() => setPresetId(p.id)}
                >
                  Aa
                </button>
              ))}
            </div>
          </div>
        )}

        {err && <p className="sheet-field-err">{err}</p>}

        <button type="submit" className="primary w-full">
          Add rule
        </button>
      </form>

      <div className="sheet-cf-list">
        <div className="sheet-pop-label">Active rules ({rules.length})</div>
        {rules.length === 0 ? (
          <p className="text-[12px] text-muted">No conditional formatting rules on this sheet yet.</p>
        ) : (
          rules.map((r) => (
            <div key={r.index} className="sheet-cf-item">
              <div className="min-w-0 flex-1">
                <div className="font-mono text-[11px] font-semibold">{r.range}</div>
                <div className="truncate text-[12px] text-muted">{describeCfRule(r.cf_rule)}</div>
              </div>
              <button type="button" aria-label="Delete rule" onClick={() => removeRule(r.index)}>
                ×
              </button>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}

// ── Go To Cell / Range Bar (Cmd/Ctrl+G) ─────────────────────────────────────
