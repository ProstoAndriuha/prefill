import type { Item } from "./storage";
import { message } from "./useSuitePersistence";

import { handOffTo } from "../cross";

import { write, type Data } from "./storage";
import { burstAt } from "../celebrate";
import { type DocTemplate, type SheetTemplate } from "./templates";

import { validateWorkspaceFile } from "./import-formats";
import { openFolderMotion } from "./product-motion";
import type { SuiteProps } from "./useSuiteController";
import type { useSuiteState } from "./useSuiteState";
import type { useSuitePersistence } from "./useSuitePersistence";
type Options = Pick<
  SuiteProps,
    "onUsage"
>
  & Pick<ReturnType<typeof useSuiteState>, "app" | "show" | "folder" | "enter" | "find" | "order" | "setSortDir" | "setChecked" | "setBulkMove" | "say" | "fail" | "pick" | "moving" | "choose" | "filter" | "toggle" | "itemsRef" | "setExpandedFolders" | "ask" | "askConfirm" | "docsInsert" | "current" | "latest">
  & Pick<ReturnType<typeof useSuitePersistence>, "pending" | "saving" | "replace" | "usage" | "edit" | "change" | "save">;

export function useSuiteNavigation({ onUsage, app, show, folder, enter, find, order, setSortDir, setChecked, setBulkMove, say, fail, pick, moving, choose, filter, toggle, itemsRef, setExpandedFolders, ask, askConfirm, docsInsert, current, latest, pending, saving, replace, usage, edit, change, save }: Options) {
  async function create(type: Data["type"], f?: File, template?: DocTemplate | SheetTemplate) {
    if (f && (type === "docs" || type === "sheets")) {
      validateWorkspaceFile(f, type);
      if (/\.(docx|odt|html|htm|ods|xlsx)$/i.test(f.name)) {
        const warning = /\.ods$/i.test(f.name)
          ? "ODS imports cell values and basic formulas. Styles, charts and other advanced features may differ. Export as XLSX for the best results."
          : /\.(docx|odt|html|htm)$/i.test(f.name)
            ? "This creates an editable copy of the text, basic formatting, lists and tables. Images, page layout, tracked changes and complex formatting may be omitted."
            : "This creates an editable copy. Some advanced formatting and embedded objects may differ.";
        if (!(await askConfirm(warning + " The original stays unchanged.", "Import copy"))) return;
      }
    }
    const name =
      template?.name ??
      f?.name.replace(/\.[^.]+$/, "") ??
      (type === "folder" ? (await ask("New folder", "", "Create"))?.trim() : type === "docs" ? "Untitled document" : type === "sheets" ? "Untitled spreadsheet" : "");
    if (!name) return;
    const data: Data = { type, name, created: Date.now(), parent: folder };
    if (type === "docs") {
      if (f && /\.(md|markdown)$/i.test(f.name)) data.body = await f.text();
      else if (f) {
        const mod = await import("./document-import");
        if (typeof mod.importDocumentWithMeta === "function") {
          const imported = await mod.importDocumentWithMeta(f);
          data.document = imported.doc;
          if (imported.pageSetup !== undefined) (data as Data & { pageSetup?: unknown }).pageSetup = imported.pageSetup;
        } else {
          data.document = await mod.importDocument(f);
        }
      } else data.body = template ? (template as DocTemplate).body : "";
    }
    if (type === "sheets") {
      const wb = await import("./workbook");
      if (template) {
        const csvFile = new File([(template as SheetTemplate).csv], name + ".csv", { type: "text/csv" });
        data.ironcalc = await wb.importWorkbook(csvFile);
      } else data.ironcalc = await wb.importWorkbook(f);
    }
    const draftItem: Item = { id: crypto.randomUUID(), source: "drive", version: 0, data };
    if (type === app) {
      // Open the editor immediately while the initial record write completes in the background.
      replace(draftItem);
      let initialWrite: Promise<void> | null = null;
      initialWrite = (async () => {
        try {
          const result = await write(draftItem);
          if (result.storage_used_bytes != null) onUsage(result.storage_used_bytes);
          else void usage();
          if (pending.current?.id === draftItem.id) {
            pending.current = { ...pending.current, version: result.version };
            replace(pending.current);
          } else {
            replace({ ...draftItem, version: result.version });
          }
        } catch (e) {
          fail(message(e));
          throw e;
        } finally {
          if (saving.current === initialWrite) saving.current = null;
        }
      })();
      saving.current = initialWrite;
      await edit(draftItem);
      void initialWrite.catch(() => {});
    } else if (type === "docs" || type === "sheets") {
      const item = await save(draftItem);
      await handOffTo(type, "/" + type + "/#" + item.id);
    } else {
      home(folder);
      await save(draftItem);
      if (type === "folder") say("Created " + name);
    }
  }
  function home(id = "", v = "My files") {
    if (id) openFolderMotion();
    show(v);
    enter(id);
    if (v === "Recent") {
      order("Updated");
      setSortDir("desc");
    }
    if (id) {
      setExpandedFolders((prev) => {
        const next = new Set(prev);
        let cur = itemsRef.current.find((x) => x.id === id)?.data.parent ?? "";
        const seen = new Set<string>();
        while (cur && !seen.has(cur)) {
          seen.add(cur);
          next.add(cur);
          cur = itemsRef.current.find((x) => x.id === cur)?.data.parent ?? "";
        }
        return next;
      });
    }
    find("");
    filter("");
    toggle(false);
    pick("");
    moving(false);
    setChecked(new Set());
    setBulkMove(false);
    if (location.hash) history.replaceState(null, "", location.pathname);
  }
  function attach(id: string) {
    const target = pending.current ?? latest.current;
    if (!target || target.id !== current?.id) return;
    if (target.data.type === "docs" && docsInsert.current) {
      docsInsert.current(id);
      requestAnimationFrame(() => {
        const node = document.querySelector(`.doc-attach-node[data-attachment-id="${id}"]`);
        if (node) {
          const r = node.getBoundingClientRect();
          burstAt(r.left + 30, r.top + 30, { count: 24, distance: 64, size: 5 });
        }
      });
    } else {
      change(target, { ...target.data, links: [...new Set([...(target.data.links ?? []), id])] });
    }
    choose(false);
  }
  return { create, home, attach };
}
