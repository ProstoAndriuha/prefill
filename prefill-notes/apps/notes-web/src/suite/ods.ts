import { unzipSync } from "fflate";
import { col, type Tab } from "./grid.ts";

const table = "urn:oasis:names:tc:opendocument:xmlns:table:1.0";
const office = "urn:oasis:names:tc:opendocument:xmlns:office:1.0";
const text = "urn:oasis:names:tc:opendocument:xmlns:text:1.0";

function repeat(el: Element, attr: string) {
  const n = Number(el.getAttributeNS(table, attr) || 1);
  if (!Number.isSafeInteger(n) || n < 1) throw Error("Invalid ODS repetition.");
  return n;
}

// Accept the OpenFormula subset used by common cell references and functions.
// Reject unsupported references so they cannot be silently converted to values.
function formula(value: string) {
  if (!/^of:=/.test(value)) throw Error("This ODS contains an unsupported formula.");
  const result = value.slice(4).replace(/\[([^\]]+)\]/g, (_, ref: string) => {
    const parts = ref.split(":");
    if (!parts.every((p) => /^\.?\$?[A-Z]+\$?[1-9]\d*$/i.test(p))) throw Error("This ODS contains a cross-sheet or unsupported formula reference. Export it as XLSX for full workbook import.");
    return parts.map((p) => p.replace(/^\./, "")).join(":");
  });
  if (/[\[\]#]/.test(result)) throw Error("This ODS contains an unsupported formula. Export it as XLSX instead.");
  return "=" + result.replace(/"(?:[^"]|"")*"|;/g, (s) => s === ";" ? "," : s);
}

/** Read cell values and simple formulas from an ODS export. Styles and charts are not imported. */
export function parseOds(bytes: Uint8Array): Tab[] {
  let files: Record<string, Uint8Array>;
  try {
    let count = 0;
    let found = false;
    files = unzipSync(bytes, { filter: (entry) => {
      if (++count > 5000) throw Error("Too many ODS entries.");
      if (entry.name !== "content.xml") return false;
      if (found) throw Error("Duplicate ODS content.");
      found = true;
      if (entry.originalSize > 20 * 1024 * 1024) throw Error("ODS content is too large.");
      return true;
    } });
  } catch (error) {
    throw error instanceof Error ? error : Error("Invalid ODS file.");
  }
  if (!files["content.xml"]) throw Error("This file does not contain an ODS spreadsheet.");
  const xml = new TextDecoder().decode(files["content.xml"]);
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw Error("Unsafe ODS content.");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw Error("Invalid ODS content.");
  const sheets = Array.from(doc.getElementsByTagNameNS(table, "table"));
  if (!sheets.length || sheets.length > 256) throw Error("Invalid or oversized ODS workbook.");
  let total = 0;
  const used = new Set<string>();
  return sheets.map((sheet, index) => {
    const raw = (sheet.getAttributeNS(table, "name") || "Sheet " + (index + 1)).replace(/[\\/\[\]:*?]/g, " ").trim().slice(0, 27) || "Sheet";
    let name = raw, suffix = 2;
    while (used.has(name.toLowerCase())) name = raw + " (" + suffix++ + ")";
    used.add(name.toLowerCase());
    const cells: Tab["cells"] = {};
    let r = 0;
    for (const row of Array.from(sheet.getElementsByTagNameNS(table, "table-row"))) {
      const rows = repeat(row, "number-rows-repeated");
      let c = 0;
      const entries: [number, string, number][] = [];
      for (const cell of Array.from(row.children)) {
        if (cell.namespaceURI !== table || !["table-cell", "covered-table-cell"].includes(cell.localName)) continue;
        const cols = repeat(cell, "number-columns-repeated");
        const f = cell.getAttributeNS(table, "formula");
        const type = cell.getAttributeNS(office, "value-type");
        const value = f ? formula(f)
          : type === "float" || type === "currency" || type === "percentage" ? cell.getAttributeNS(office, "value") || ""
          : type === "boolean" ? (cell.getAttributeNS(office, "boolean-value") === "true" ? "TRUE" : "FALSE")
          : type === "date" ? cell.getAttributeNS(office, "date-value") || ""
          : Array.from(cell.getElementsByTagNameNS(text, "p")).map((p) => p.textContent || "").join("\n");
        if (value) {
          const literal = !f && (type === "string" || !type) && /^(?:[=+@'-]|\d|TRUE$|FALSE$)/i.test(value);
          entries.push([c, literal ? "'" + value : value, cols]);
        }
        c += cols;
      }
      if (entries.length) {
        if (r + rows > 1048576) throw Error("ODS exceeds spreadsheet row limits.");
        for (const [start, , cols] of entries) if (start + cols > 16384) throw Error("ODS exceeds spreadsheet column limits.");
        total += rows * entries.reduce((n, [, , cols]) => n + cols, 0);
        if (total > 100000) throw Error("ODS contains over 100,000 populated cells.");
        // Repeated formulas require relative reference adjustment.
        if (rows > 1 || entries.some(([, value, cols]) => cols > 1 && value.startsWith("="))) {
          if (entries.some(([, value]) => value.startsWith("="))) throw Error("Repeated ODS formulas require an XLSX export.");
        }
        for (let y = 0; y < rows; y++) for (const [start, value, cols] of entries)
          for (let x = 0; x < cols; x++) cells[col(start + x) + (r + y + 1)] = value;
      }
      r += rows;
    }
    return { name, cells };
  });
}
