import { documentAccept, validateWorkspaceFile } from "./import-formats";

import { DEFAULT_PAGE_SETUP } from "./docs-page-setup";


import type { DocsController } from "./docs-controller-types";
export function DocsInputs({ c }: { c: DocsController }) {
  const {
    importInput,
    importError,
    setImportError,
    importNotice,
    setImportNotice,
    updatePageSetup,
    chain,
    editor,
    imageInput,
    insertImageFileRef,
  } = c;
  return (<>
        <input
          ref={importInput}
          type="file"
          accept={documentAccept}
          hidden
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (!file) return;
            try {
              validateWorkspaceFile(file, "docs");
              setImportNotice("");
              if (/\.(md|markdown)$/i.test(file.name)) {
                const content = await file.text();
                if (!editor.isDestroyed) chain().insertContent(content, { contentType: "markdown" }).run();
              } else {
                const mod = await import("./document-import");
                const warnings: string[] = [];
                if (typeof mod.importDocumentWithMeta === "function") {
                  const res = await mod.importDocumentWithMeta(file, (message) => warnings.push(message));
                  if (res.pageSetup) updatePageSetup({ ...DEFAULT_PAGE_SETUP, ...res.pageSetup });
                  if (!editor.isDestroyed) {
                    if (editor.isEmpty) editor.commands.setContent(res.doc);
                    else chain().insertContent(res.doc.content ?? []).run();
                  }
                } else {
                  const content = await mod.importDocument(file, (message) => warnings.push(message));
                  if (!editor.isDestroyed) {
                    if (editor.isEmpty) editor.commands.setContent(content);
                    else chain().insertContent(content.content ?? []).run();
                  }
                }
                setImportNotice(warnings.join(" "));
              }
              setImportError("");
            } catch (error) {
              setImportError(error instanceof Error ? error.message : "Could not insert this file.");
            }
          }}
        />

        <input
          ref={imageInput}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif"
          hidden
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) insertImageFileRef.current(file);
          }}
        />

        {importError && <div role="alert" className="editor-error">{importError} <button type="button" onClick={() => setImportError("")}>Dismiss</button></div>}
        {importNotice && <div role="status" className="editor-error">{importNotice} <button type="button" onClick={() => setImportNotice("")}>Dismiss</button></div>}

  </>);
}
