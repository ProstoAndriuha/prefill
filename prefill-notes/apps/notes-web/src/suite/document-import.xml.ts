import { MAX_XML, MAX_NODES } from "./document-import.primitives.ts";

export type XmlElement = {
  nodeType: 1;
  name: string;
  localName: string;
  attributes: Array<{ name: string; localName: string; value: string }>;
  childNodes: XmlNode[];
  children: XmlElement[];
  textContent: string;
};

type XmlText = { nodeType: 3; textContent: string };

export type XmlNode = XmlElement | XmlText;

const localOf = (qname: string) => {
  const idx = qname.indexOf(":");
  return idx >= 0 ? qname.slice(idx + 1) : qname;
};

function decodeEntities(raw: string): string {
  if (raw.indexOf("&") < 0) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, ent: string) => {
    if (ent === "amp") return "&";
    if (ent === "lt") return "<";
    if (ent === "gt") return ">";
    if (ent === "quot") return '"';
    if (ent === "apos") return "'";
    const code = ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
    return String.fromCodePoint(code);
  });
}

export function parseXml(source: string): XmlElement {
  if (source.length > MAX_XML || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)) {
    throw Error("Unsafe or oversized XML.");
  }
  const len = source.length;
  let pos = 0;
  let nodeCount = 0;
  const root: XmlElement = {
    nodeType: 1, name: "#root", localName: "#root", attributes: [], childNodes: [], children: [], textContent: "",
  };
  const stack: XmlElement[] = [root];

  const isWs = (ch: number) => ch === 32 || ch === 9 || ch === 10 || ch === 13;
  const isNameEnd = (ch: number) => isWs(ch) || ch === 62 || ch === 47 || ch === 61; // > / =

  while (pos < len) {
    const lt = source.indexOf("<", pos);
    if (lt < 0) {
      const txt = decodeEntities(source.slice(pos));
      if (txt) stack[stack.length - 1].childNodes.push({ nodeType: 3, textContent: txt });
      break;
    }
    if (lt > pos) {
      const txt = decodeEntities(source.slice(pos, lt));
      if (txt) stack[stack.length - 1].childNodes.push({ nodeType: 3, textContent: txt });
    }
    pos = lt + 1;
    if (source.startsWith("!--", pos)) {
      const end = source.indexOf("-->", pos + 3);
      if (end < 0) throw Error("Invalid document XML.");
      pos = end + 3;
      continue;
    }
    if (source.startsWith("![CDATA[", pos)) {
      const end = source.indexOf("]]>", pos + 8);
      if (end < 0) throw Error("Invalid document XML.");
      const txt = source.slice(pos + 8, end);
      if (txt) stack[stack.length - 1].childNodes.push({ nodeType: 3, textContent: txt });
      pos = end + 3;
      continue;
    }
    if (source[pos] === "?") {
      const end = source.indexOf("?>", pos + 1);
      if (end < 0) throw Error("Invalid document XML.");
      pos = end + 2;
      continue;
    }
    if (source[pos] === "/") {
      pos++;
      const nameStart = pos;
      while (pos < len && !isWs(source.charCodeAt(pos)) && source[pos] !== ">") pos++;
      const endName = source.slice(nameStart, pos);
      while (pos < len && isWs(source.charCodeAt(pos))) pos++;
      if (source[pos] !== ">") throw Error("Invalid document XML.");
      pos++;
      if (stack.length <= 1 || stack[stack.length - 1].name !== endName) throw Error("Invalid document XML.");
      stack.pop();
      continue;
    }
    if (source[pos] === "!") throw Error("Unsafe or oversized XML.");

    const nameStart = pos;
    while (pos < len && !isNameEnd(source.charCodeAt(pos))) pos++;
    const name = source.slice(nameStart, pos);
    if (!name) throw Error("Invalid document XML.");

    const attributes: Array<{ name: string; localName: string; value: string }> = [];
    let selfClose = false;
    while (pos < len) {
      while (pos < len && isWs(source.charCodeAt(pos))) pos++;
      if (source[pos] === "/") {
        pos++;
        if (source[pos] !== ">") throw Error("Invalid document XML.");
        pos++;
        selfClose = true;
        break;
      }
      if (source[pos] === ">") {
        pos++;
        break;
      }
      const aStart = pos;
      while (pos < len && !isNameEnd(source.charCodeAt(pos))) pos++;
      const aName = source.slice(aStart, pos);
      if (!aName) throw Error("Invalid document XML.");
      while (pos < len && isWs(source.charCodeAt(pos))) pos++;
      if (source[pos] !== "=") throw Error("Invalid document XML.");
      pos++;
      while (pos < len && isWs(source.charCodeAt(pos))) pos++;
      const quote = source[pos];
      if (quote !== '"' && quote !== "'") throw Error("Invalid document XML.");
      pos++;
      const vEnd = source.indexOf(quote, pos);
      if (vEnd < 0) throw Error("Invalid document XML.");
      attributes.push({ name: aName, localName: localOf(aName), value: decodeEntities(source.slice(pos, vEnd)) });
      pos = vEnd + 1;
    }

    if (++nodeCount > MAX_NODES * 3) throw Error("Document is too complex.");
    const el: XmlElement = {
      nodeType: 1, name, localName: localOf(name), attributes, childNodes: [], children: [], textContent: "",
    };
    const parent = stack[stack.length - 1];
    parent.childNodes.push(el);
    parent.children.push(el);
    if (!selfClose) {
      if (stack.length > 256) throw Error("Document is too complex.");
      stack.push(el);
    }
  }
  if (stack.length !== 1 || !root.children.length) throw Error("Invalid document XML.");
  const fillText = (el: XmlElement): string => {
    let out = "";
    for (const c of el.childNodes) {
      out += c.nodeType === 3 ? c.textContent : fillText(c);
    }
    el.textContent = out;
    return out;
  };
  fillText(root.children[0]);
  return root.children[0];
}

export const children = (el: XmlElement) => el.children;

export const named = (el: XmlElement | undefined, name: string) => el ? el.children.find((c) => c.localName === name) : undefined;

export const allNamed = (el: XmlElement | undefined, name: string) => el ? el.children.filter((c) => c.localName === name) : [];

export const attr = (el: XmlElement | undefined, name: string) =>
  el ? el.attributes.find((a) => a.localName === name)?.value : undefined;

export const qattr = (el: XmlElement | undefined, name: string) =>
  el ? el.attributes.find((a) => a.name === name)?.value ?? el.attributes.find((a) => a.localName === localOf(name))?.value : undefined;

export function descendants(el: XmlElement, name: string): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (n: XmlElement) => {
    for (const c of n.children) {
      if (c.localName === name) out.push(c);
      walk(c);
    }
  };
  walk(el);
  return out;
}
