export const PRODUCT_IDS = ["notes", "drive", "docs", "sheets", "books", "journal", "tasks", "code"] as const;
export type ProductId = (typeof PRODUCT_IDS)[number];

const descriptions: Record<ProductId, string> = {
  notes: "Notes, drawings and PDFs, encrypted in your browser before they're saved.",
  drive: "Manage encrypted files, folders and attachments across prefill.",
  docs: "Write and export encrypted documents with Tiptap.",
  books: "Read and annotate PDF and EPUB books in Drive.",
  sheets: "Edit encrypted spreadsheets with IronCalc and import or export Excel and CSV files.",
  journal: "Journals that feel like paper, encrypted in your browser before they're saved.",
  tasks: "Tasks and lists, encrypted in your browser before they're saved.",
  code: "Async cloud coding agent threads powered by ruy and isolated sandboxes.",
};

export const isSuiteAuth = (path: string) => /^\/(login|signup|recover)\/?$/.test(path);

// Repair previously cached redirects before the app reads the URL or consumes a handoff.
export function canonicalPath(path: string) {
  return path.replace(/^\/notes\/code(?=\/|$)/, "/code").replace(/^\/(login|signup|recover)\/$/, "/$1");
}

export function productFromPath(path: string): ProductId {
  if (isSuiteAuth(path)) return "drive";
  const id = canonicalPath(path).split("/")[1];
  return PRODUCT_IDS.find((product) => product === id) ?? "notes";
}

export function configureDocument(product: ProductId) {
  const name = product[0].toUpperCase() + product.slice(1);
  document.title = "prefill " + name;
  const meta = (selector: string, value: string) => document.querySelector(selector)?.setAttribute("content", value);
  meta('meta[name="prefill-app"]', product);
  meta('meta[name="description"]', descriptions[product]);
  meta('meta[name="apple-mobile-web-app-title"]', name);
  for (const [selector, file] of [
    ['link[rel="icon"]', "favicon.svg"],
    ['link[rel="manifest"]', "manifest.webmanifest"],
    ['link[rel="apple-touch-icon"]', "apple-touch-icon.png"],
  ]) document.querySelector(selector)?.setAttribute("href", `/${product}/${file}`);
}
