import { SharedAttachmentView } from "./docs-attachments";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { type SharedAttachment } from "./share";
import { download } from "./storage";
import "./docs-polish.css";

import { downloadWord } from "./docs-io";
import { DEFAULT_PAGE_SETUP, pageSheetStyle, type PageSetup } from "./docs-page-setup";
import { AttachmentContext, ItemsContext, type AttachmentRender } from "./docs-context";
import { baseExtensions } from "./docs-extensions";



import { useDocsController } from "./useDocsController";
import { useDocsMenus } from "./useDocsMenus";
import { renderDocsFormatPanel } from "./renderDocsFormatPanel";
import { useDocsControls } from "./useDocsControls";
import { DocsInputs } from "./DocsInputs";
import { DocsToolbar } from "./DocsToolbar";
import { DocsOverlays } from "./DocsOverlays";
import { DocsPaper } from "./DocsPaper";
export { markdown, AttachmentBlock, TabStop, PageBreak, DocImage, SheetEmbed } from "./docs-extensions";
export type { PageSetup } from "./docs-page-setup";

export function Docs(props: Parameters<typeof useDocsController>[0]) {
  const controller = useDocsController(props);
  if (!controller) return null;
  return <DocsContent controller={controller} />;
}

function DocsContent({ controller }: { controller: NonNullable<ReturnType<typeof useDocsController>> }) {
  const menus = useDocsMenus(controller);
  const controls = useDocsControls(controller);
  const formatPanel = renderDocsFormatPanel({ ...controller, ...controls });
  const c = { ...controller, ...menus, ...controls, formatPanel };
  return (
    <AttachmentContext.Provider value={c.renderAttachment}>
      <ItemsContext.Provider value={c.items}>
        <style>{c.printPageCss}</style>
        <DocsInputs c={c} />
        <DocsToolbar c={c} />
        <DocsOverlays c={c} />
        <DocsPaper c={c} />
      </ItemsContext.Provider>
    </AttachmentContext.Provider>
  );
}

/** Read-only renderer for a shared document link. */
export function DocsView({
  data,
}: {
  data: {
    name: string;
    document?: JSONContent;
    body?: string;
    docStyle?: string;
    pageSetup?: PageSetup;
    attachments?: Record<string, SharedAttachment>;
  };
}) {
  const editor = useEditor({
    extensions: baseExtensions,
    editable: false,
    content: data.document ?? data.body ?? "",
    contentType: data.document ? "json" : "markdown",
    editorProps: { attributes: { class: "page-body", "aria-label": "Document body" } },
  });
  if (!editor) return null;
  const docStyle = data.docStyle ?? "minimal";
  const pageSetup = data.pageSetup ?? DEFAULT_PAGE_SETUP;
  const renderAttachment: AttachmentRender = (id) => <SharedAttachmentView id={id} attachment={data.attachments?.[id]} />;
  return (
    <AttachmentContext.Provider value={renderAttachment}>
      <div className="tools doc-tools doc-view-tools" role="group" aria-label="Read-only document actions">
        <span className="view-badge">Read only</span>
        <button type="button" title="Download Word document (.docx)" onClick={() => void downloadWord(data.name, editor.getJSON(), { attachments: data.attachments })}>
          Download DOCX
        </button>
        <button type="button" onClick={() => download(data.name + ".md", new Blob([editor.getMarkdown()], { type: "text/markdown" }))}>
          Download Markdown
        </button>
        <button type="button" onClick={() => window.print()}>
          Print / PDF
        </button>
      </div>
      <section className="paperdesk">
        <div className="doc-sheet doc-view-sheet" style={pageSheetStyle(pageSetup)}>
          <article className={`doc-style-${docStyle}`}>
            <h1 className="doc-view-title">{data.name}</h1>
            <EditorContent editor={editor} />
          </article>
        </div>
      </section>
    </AttachmentContext.Provider>
  );
}
