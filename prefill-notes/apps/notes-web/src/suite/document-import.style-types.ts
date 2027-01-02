import { type Align } from "./document-import.primitives.ts";

export type RunProps = {
  rStyle?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  caps?: boolean;
  smallCaps?: boolean;
  vertAlign?: "superscript" | "subscript" | "baseline";
  fontFamily?: string;
  fontSize?: string;
  color?: string;
  backgroundColor?: string | null; // null explicitly clears
};

export type TabDef = { pos: number; val: string; clear?: boolean };

export type BorderSides = {
  top?: string | null;
  right?: string | null;
  bottom?: string | null;
  left?: string | null;
  insideH?: string | null;
  insideV?: string | null;
};

export type ParaProps = {
  pStyle?: string;
  textAlign?: Align;
  lineHeight?: string;
  spaceBefore?: string;
  spaceAfter?: string;
  indentLeft?: string;
  indentRight?: string;
  firstLineIndent?: string;
  borderTop?: string | null;
  borderBottom?: string | null;
  backgroundColor?: string | null;
  pageBreakBefore?: boolean;
  numId?: string;
  ilvl?: number;
  tabs?: TabDef[];
  outlineLvl?: number;
};

export type TableProps = {
  tblStyle?: string;
  borders?: BorderSides;
};

export type StyleDef = {
  id: string;
  type?: string;
  name?: string;
  basedOn?: string;
  isDefault?: boolean;
  rPr: RunProps;
  pPr: ParaProps;
  tblPr: TableProps;
};
