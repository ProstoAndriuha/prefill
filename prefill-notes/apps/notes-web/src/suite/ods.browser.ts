import { strToU8, zipSync } from "fflate";
import { parseOds } from "./ods";

function fixture(content: string) {
  const xml = `<?xml version="1.0"?><office:document-content
    xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
    xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
    xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
    <office:body><office:spreadsheet>${content}</office:spreadsheet></office:body>
    </office:document-content>`;
  return zipSync({ "content.xml": strToU8(xml) });
}

export function runOdsChecks() {
  const sheet = '<table:table table:name="Budget"><table:table-row><table:table-cell office:value-type="string"><text:p>Cost</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="12"/></table:table-row><table:table-row><table:table-cell table:formula="of:=[.B1]*2" office:value-type="float" office:value="24"/></table:table-row></table:table>';
  const tabs = parseOds(fixture(sheet));
  if (tabs[0].name !== "Budget" || tabs[0].cells.A1 !== "Cost" || tabs[0].cells.B1 !== "12" || tabs[0].cells.A2 !== "=B1*2") throw Error("ODS values or formula changed.");
  let rejected = false;
  try { parseOds(fixture(sheet.replace("[.B1]", "[Other.B1]"))); } catch { rejected = true; }
  if (!rejected) throw Error("Unsupported ODS reference was accepted.");
  return "ODS values, formulas and unsupported reference checks passed";
}
