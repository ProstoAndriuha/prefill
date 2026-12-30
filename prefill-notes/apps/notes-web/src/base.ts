/** The app lives under its own path on the prefill origin: /notes/, /journal/, /tasks/. */
/** This app's id on the prefill origin: its path and its id in the accounts APPS list. */
import { isSuiteAuth } from "../../../../prefill-web/src/product";
export type AppId = "notes" | "drive" | "docs" | "sheets" | "books" | "code";

export function getSuiteAuth(pathname = location.pathname): boolean {
  return isSuiteAuth(pathname);
}

export function getAppId(pathname = location.pathname): AppId {
  if (isSuiteAuth(pathname)) return "drive";
  const r = pathname.split("/")[1];
  return r === "drive" || r === "docs" || r === "sheets" || r === "books" || r === "code" ? r : "notes";
}

export function getBase(pathname = location.pathname): string {
  return "/" + getAppId(pathname) + "/";
}

export function getAppName(pathname = location.pathname): string {
  const id = getAppId(pathname);
  return id[0].toUpperCase() + id.slice(1);
}

export const suiteAuth = getSuiteAuth();
export const APP_ID: AppId = getAppId();
export const BASE = getBase();
export const APP_NAME = getAppName();
document.title = suiteAuth ? "Prefill Account" : "prefill " + APP_NAME;

// One build serves Notes, Drive, Docs and Sheets. Keep the document metadata in step with the
// path so installs, bookmarks and link previews describe the app actually being opened.
const APP_META: Record<AppId, { description: string; manifest: string }> = {
  notes: {
    description: "Notes, drawings and PDFs, encrypted in your browser before they're saved.",
    manifest: "manifest.webmanifest",
  },
  drive: {
    description: "Manage encrypted files, folders and attachments across prefill.",
    manifest: "manifest-drive.webmanifest",
  },
  docs: {
    description: "Write and export encrypted documents with Tiptap.",
    manifest: "manifest-docs.webmanifest",
  },
  books: { description: "Read and annotate PDF and EPUB books in Drive.", manifest: "manifest-books.webmanifest" },
  sheets: {
    description: "Edit encrypted spreadsheets with IronCalc and import or export Excel and CSV files.",
    manifest: "manifest-sheets.webmanifest",
  },
  code: {
    description: "Async cloud coding agent threads powered by ruy and isolated sandboxes.",
    manifest: "manifest.webmanifest",
  },
};
const meta = APP_META[APP_ID];
const setMeta = (selector: string, content: string) => document.querySelector(selector)?.setAttribute("content", content);
setMeta('meta[name="description"]', meta.description);
setMeta('meta[name="prefill-app"]', APP_ID);
setMeta('meta[name="apple-mobile-web-app-title"]', APP_NAME);
const manifestLink = document.querySelector('link[rel="manifest"]');
const currentManifest = manifestLink?.getAttribute("href") ?? "";
if (manifestLink && (APP_ID === "notes" || currentManifest.startsWith("/notes/"))) {
  manifestLink.setAttribute("href", `${BASE}${meta.manifest}`);
}

/** An app path (like "/login") as a full address on this origin. */
export const appPath = (path = "/") => getSuiteAuth() && isSuiteAuth(path) ? path : `${getBase()}${path.replace(/^\/+/, "")}`;

/** The current in-app path without the base: "/notes/login" → "/login", "/notes/" → "/". */
export function routePath(pathname = location.pathname): string {
  const base = getBase(pathname);
  const root = base.slice(0, -1);
  if (pathname === root) return "/";
  return pathname.startsWith(base) ? `/${pathname.slice(base.length)}` : pathname;
}
