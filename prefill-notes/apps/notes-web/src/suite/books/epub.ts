import { publicationStyles } from "./publisher";
import { rememberStep } from "./anchors";
import { unzipSync, strFromU8 } from "fflate";
const allow = new Set(
  "p div section article aside blockquote br hr h1 h2 h3 h4 h5 h6 strong em b i u s sub sup small code pre ol ul li dl dt dd table thead tbody tr td th sup caption colgroup tfoot figure figcaption ruby rt rp span a".split(
    " ",
  ),
);
function resolve(base: string, path: string) {
  const url = new URL(path, new URL(base, "https://book.invalid/"));
  if (url.origin !== "https://book.invalid") return "";
  return decodeURIComponent(url.pathname.slice(1));
}
export function parseEpub(data: Uint8Array) {
  let total = 0,
    count = 0;
  const files = unzipSync(data, {
    filter: (f) => {
      total += f.originalSize;
      if (total > 192 * 1024 * 1024 || f.originalSize > 32 * 1024 * 1024 || ++count > 12000)
        throw Error("This EPUB is too large to unpack.");
      return /\.(css|xml|opf|ncx|html?|xhtml|png|gif|jpe?g|webp|avif)$/i.test(f.name);
    },
  });
  const xml = (path: string) => {
    if (!Object.hasOwn(files, path)) throw Error("This EPUB is missing a section.");
    const doc = new DOMParser().parseFromString(strFromU8(files[path]).replaceAll("&nbsp;", "&#160;"), "application/xml");
    if (doc.querySelector("parsererror")) throw Error("This EPUB section is damaged or protected.");
    return doc;
  };
  const opf = xml("META-INF/container.xml").querySelector("rootfile")?.getAttribute("full-path");
  if (!opf) throw Error("Invalid EPUB package.");
  const doc = xml(opf);
  const items = new Map(
    Array.from(doc.querySelectorAll("manifest item"), (i) => [i.id, resolve(opf, i.getAttribute("href") || "")]),
  );
  const paths = Array.from(doc.querySelectorAll("spine itemref"), (i) => items.get(i.getAttribute("idref") || "") || "").filter(
    Boolean,
  );
  if (!paths.length) throw Error("No readable chapters found.");
  const urls = new Map<string, string>();
  function image(path: string) {
    if (!Object.hasOwn(files, path) || !/\.(png|gif|jpe?g|webp|avif)$/i.test(path)) return "";
    if (!urls.has(path))
      urls.set(
        path,
        URL.createObjectURL(
          new Blob([files[path].slice()], { type: "image/" + path.split(".").pop()!.toLowerCase().replace("jpg", "jpeg") }),
        ),
      );
    return urls.get(path)!;
  }
  const fixed = doc.querySelector('meta[property="rendition:layout"]')?.textContent?.trim() === "pre-paginated";
  const spine = doc.querySelector("spine")!;
  const spineStep = (Array.from(spine.parentElement!.children).indexOf(spine) + 1) * 2;
  const language = doc.getElementsByTagNameNS("*", "language")[0]?.textContent || "";
  // Rebuild a passive document. Never mount original HTML or stylesheet nodes.
  function section(index: number, publisher = false) {
    const path = paths[index],
      src = xml(path),
      root = document.createElement("div");
    const viewport = src.querySelector('meta[name="viewport"]')?.getAttribute("content") || "";
    const w = Number(/width\s*=\s*(\d+)/i.exec(viewport)?.[1]) || 800,
      h = Number(/height\s*=\s*(\d+)/i.exec(viewport)?.[1]) || 1100;
    if (fixed) {
      root.dataset.width = String(Math.min(w, 10000));
      root.dataset.height = String(Math.min(h, 10000));
      root.style.width = root.dataset.width + "px";
      root.style.height = root.dataset.height + "px";
      root.style.transformOrigin = "top left";
      root.style.position = "relative";
      root.style.overflow = "hidden";
    }
    const apply =
      publisher || fixed
        ? publicationStyles(src, (href) => {
            const name = resolve(path, href);
            return Object.hasOwn(files, name) ? strFromU8(files[name]) : "";
          })
        : undefined;
    function children(node: Element, parent: HTMLElement, step: string) {
      let element = 0;
      for (const child of node.childNodes) {
        if (child.nodeType === 1) element++;
        copy(child, parent, step + "/" + (2 * element + (child.nodeType === 1 ? 0 : 1)));
      }
    }
    const copy = (node: Node, parent: HTMLElement, step: string) => {
      if (node.nodeType === 3) {
        const text = document.createTextNode(node.textContent || "");
        rememberStep(text, step);
        parent.append(text);
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node as Element,
        name = el.localName.toLowerCase();
      if (["script", "style", "iframe", "object", "embed", "form", "head"].includes(name)) return;
      if (name === "img" || name === "image") {
        const url = image(
          resolve(path, el.getAttribute("src") || el.getAttribute("href") || el.getAttribute("xlink:href") || ""),
        );
        if (url) {
          const img = new Image();
          img.src = url;
          img.alt = el.getAttribute("alt") || "";
          apply?.(el, img, fixed);
          parent.append(img);
        }
        return;
      }
      const out = document.createElement(allow.has(name) ? name : "span");
      apply?.(el, out, fixed);
      if (el.hasAttribute("lang")) out.lang = el.getAttribute("lang")!;
      if (name === "th" || name === "td")
        for (const key of ["colspan", "rowspan"]) if (el.hasAttribute(key)) out.setAttribute(key, el.getAttribute(key)!);
      if (el.getAttribute("epub:type") === "noteref" || el.getAttribute("role") === "doc-noteref") out.dataset.footnote = "true";
      if (el.id) out.dataset.anchor = el.id;
      if (["ltr", "rtl", "auto"].includes(el.getAttribute("dir") || "")) out.dir = el.getAttribute("dir")!;
      const href = el.getAttribute("href");
      if (name === "a" && href) {
        if (/^https?:\/\//i.test(href)) out.dataset.external = href;
        else {
          out.dataset.page = String(paths.indexOf(resolve(path, href)));
          out.dataset.target = href.split("#")[1] || "";
        }
        out.setAttribute("href", "#");
      }
      children(el, out, step);
      parent.append(out);
    };
    const body = src.querySelector("body") || src.documentElement;
    root.dir = body.getAttribute("dir") || "auto";
    root.lang = body.getAttribute("lang") || language;
    apply?.(body, root, fixed);
    const bodyStep = body.parentElement ? (Array.from(body.parentElement.children).indexOf(body) + 1) * 2 : 4;
    children(body, root, "/" + spineStep + "/" + (index + 1) * 2 + "!/" + bodyStep);
    return root;
  }
  const labels = paths.map((_, i) => "Section " + (i + 1));
  const nav = doc.querySelector('item[properties~="nav"]') || doc.querySelector('item[media-type="application/x-dtbncx+xml"]');
  const navPath = nav && items.get(nav.id);
  let start = 0;
  if (navPath && files[navPath]) {
    const navigation = xml(navPath);
    // EPUB navigation landmarks identify the beginning of the main text.
    // Keep front matter available through Contents.
    for (const el of navigation.querySelectorAll("nav a")) {
      const kind = el.getAttributeNS("http://www.idpf.org/2007/ops", "type") || el.getAttribute("epub:type") || "";
      if (!kind.split(/\s+/).includes("bodymatter")) continue;
      const index = paths.indexOf(resolve(navPath, el.getAttribute("href") || ""));
      if (index >= 0) { start = index; break; }
    }
    for (const el of navigation.querySelectorAll("nav a, navPoint content")) {
      const index = paths.indexOf(resolve(navPath, el.getAttribute("href") || el.getAttribute("src") || ""));
      const label = (el.textContent || el.parentElement?.querySelector("text")?.textContent)?.trim();
      if (index >= 0 && label && labels[index].startsWith("Section ")) labels[index] = label;
    }
  }
  const coverId =
    doc.querySelector('item[properties~="cover-image"]')?.id || doc.querySelector('meta[name="cover"]')?.getAttribute("content");
  return {
    section,
    labels,
    title: doc.getElementsByTagNameNS("*", "title")[0]?.textContent || "",
    author: doc.getElementsByTagNameNS("*", "creator")[0]?.textContent || "",
    start,
    rtl: doc.querySelector("spine")?.getAttribute("page-progression-direction") === "rtl",
    fixed,
    cover: coverId ? image(items.get(coverId) || "") : "",
    destroy: () => urls.forEach((u) => URL.revokeObjectURL(u)),
  };
}
export type Epub = ReturnType<typeof parseEpub>;
