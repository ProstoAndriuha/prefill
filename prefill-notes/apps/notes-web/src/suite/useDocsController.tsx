import { EditorAttachment } from "./docs-attachments";
import { useEffect, useMemo, useState, type MutableRefObject } from "react";
import { type Data, type Item } from "./storage";

import { useDocsChrome } from "./useDocsChrome";
import { useDocsFloating } from "./useDocsFloating";
import { documentFormatting } from "./docs-formatting";
import { useDocumentEditor } from "./useDocumentEditor";
import { DEFAULT_PAGE_SETUP, pageSetupDimensions, type PageSetup } from "./docs-page-setup";
import { normalizeLinkUrl } from "./docs-format";
import { type AttachmentRender } from "./docs-context";
import { type DocTextFormatAttrs } from "./docs-extensions";


export function useDocsController({
  data,
  change,
  items = [],
  onOpenAttachment,
  insertRef,
  pageSetup: pageSetupProp,
  onPageSetup,
}: {
  data: Data;
  change: (data: Data) => void;
  items?: Item[];
  onOpenAttachment?: (id: string) => void;
  insertRef?: MutableRefObject<((id: string) => void) | null>;
  pageSetup?: PageSetup;
  onPageSetup?: (ps: PageSetup) => void;
}) {
  const chrome = useDocsChrome();
  const {
    phone,
    toggleOutline,
    outlineTouched,
    link,
    setLink,
    setLinkError,
    setLinkPopDismissed,
    setCopiedHref,
    linkSelection,
    linkWasActive,
    copyTimer,
    setImportError,
    setMenu,
    setFinding,
    setPanel,
    setSizeInput,
  } = chrome;

  const initialPs = pageSetupProp ?? ((data as Data & { pageSetup?: PageSetup }).pageSetup) ?? DEFAULT_PAGE_SETUP;
  const [localPageSetup, setLocalPageSetup] = useState<PageSetup>(initialPs);
  const pageSetup = pageSetupProp ?? localPageSetup;

  const updatePageSetup = (next: PageSetup) => {
    setLocalPageSetup(next);
    if (onPageSetup) onPageSetup(next);
    else {
      const nextData = { ...(latest.current as Data & { pageSetup?: PageSetup }), pageSetup: next } as Data;
      latest.current = nextData;
      changeRef.current(nextData);
    }
  };

  const {
    editor, latest, changeRef, imageInput, insertImageFileRef, refresh,
    headingsCount, words, selectedWords, characters,
  } = useDocumentEditor({ data, change, items, insertRef, setLinkPopDismissed, setImportError });

  // Keep font size input synced with current selection when not actively typing in it.
  const currentFontSizeAttr = editor ? (editor.getAttributes("docTextFormat") as DocTextFormatAttrs).fontSize ?? "" : "";
  useEffect(() => {
    if (document.activeElement?.getAttribute("aria-label") === "Font size") return;
    setSizeInput(currentFontSizeAttr ? currentFontSizeAttr.replace(/pt$/i, "") : "");
  }, [currentFontSizeAttr]);

  // Outline: only shown when the document has enough sections to justify it, and always closed on phones.
  useEffect(() => {
    if (outlineTouched.current) return;
    if (phone) toggleOutline(false);
    else toggleOutline(headingsCount >= 2);
  }, [phone, headingsCount]);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const floating = useDocsFloating(editor, chrome);


  const pageDims = useMemo(() => pageSetupDimensions(pageSetup), [pageSetup]);
  const rulerTicks = useMemo(() => {
    const count = Math.floor(pageDims.contentWidthIn);
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [pageDims.contentWidthIn]);

  if (!editor) return null;

  const formatting = documentFormatting(editor, chrome, currentFontSizeAttr);
  const {
    chain,
    tableBorderStyle,
  } = formatting;

  const docStyle = data.docStyle ?? "minimal";
  const goal = data.goal && data.goal > 0 ? data.goal : 0;
  const readMin = Math.max(1, Math.round(words / 200));
  const setStyle = (id: string) => {
    changeRef.current({ ...latest.current, docStyle: id === "minimal" ? undefined : id });
    setMenu(null);
  };

  function toggleFind() {
    setPanel(false);
    setLink(null);
    setMenu(null);
    if (chrome.finding) setFinding(false);
    else if (editor) chrome.openFind(editor);
  }
  function openLink() {
    setFinding(false);
    setLinkError("");
    setLinkPopDismissed(false);
    setCopiedHref(null);
    linkSelection.current = { from: editor!.state.selection.from, to: editor!.state.selection.to };
    linkWasActive.current = editor!.isActive("link");
    setLink(editor!.getAttributes("link").href ?? "");
    setMenu(null);
  }
  function closeLinkEditor() {
    setLink(null);
    setLinkError("");
    linkWasActive.current = false;
    editor!.commands.focus();
  }
  function applyLink(remove = false) {
    const range = linkSelection.current;
    const extend = Boolean(linkWasActive.current && (!range || range.from === range.to));
    if (remove) {
      const c = chain();
      if (range) c.setTextSelection(range);
      if (extend || linkWasActive.current) c.extendMarkRange("link");
      c.unsetLink().run();
      setLink(null);
      setLinkError("");
      linkWasActive.current = false;
      return;
    }
    const result = normalizeLinkUrl(link ?? "");
    if (result.error) {
      setLinkError(result.error);
      return;
    }
    const c = chain();
    if (range) c.setTextSelection(range);
    if (!result.href) {
      if (extend || linkWasActive.current) c.extendMarkRange("link");
      c.unsetLink().run();
    } else {
      if (extend) c.extendMarkRange("link");
      c.setLink({ href: result.href }).run();
    }
    setLink(null);
    setLinkError("");
    linkWasActive.current = false;
    refresh((n) => n + 1);
  }
  async function copyLink(href: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(href);
      } else {
        const ta = document.createElement("textarea");
        ta.value = href;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      setCopiedHref(href);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => {
        setCopiedHref(null);
        copyTimer.current = null;
      }, 1500);
    } catch {
      // Ignore clipboard failures in restricted environments.
    }
  }
  function insertLiveSheet(id: string) {
    chain().insertContent([{ type: "sheetEmbed", attrs: { id } }, { type: "paragraph" }]).run();
    setMenu(null);
  }
  const setCellFill = (color: string | null) => {
    const c = chain();
    if (editor.isActive("tableHeader")) c.updateAttributes("tableHeader", { backgroundColor: color }).run();
    else c.updateAttributes("tableCell", { backgroundColor: color }).run();
    setMenu(null);
  };
  const toggleTableBorders = () => {
    const next = tableBorderStyle === "none" ? "default" : "none";
    chain().updateAttributes("table", { borderStyle: next }).run();
  };

  const pickMenu = (id: string) => setMenu((m) => (m === id ? null : id));
  const sheetItems = items.filter((i) => i.data.type === "sheets" && !i.data.driveTrash);
  const renderAttachment: AttachmentRender = (id, opts) => (
    <EditorAttachment id={id} editable={opts.editable} deleteNode={opts.deleteNode} items={items} onOpen={onOpenAttachment} />
  );

  const printPageCss = `@media print { @page { size: ${pageDims.cssSize}; margin: ${pageSetup.marginTop}in ${pageSetup.marginRight}in ${pageSetup.marginBottom}in ${pageSetup.marginLeft}in; } }`;

  return {
    ...chrome,
    ...floating,
    ...formatting,
    data,
    items,
    printPageCss,
    initialPs,
    localPageSetup,
    setLocalPageSetup,
    pageSetup,
    updatePageSetup,
    currentFontSizeAttr,
    pageDims,
    rulerTicks,
    docStyle,
    goal,
    readMin,
    setStyle,
    toggleFind,
    openLink,
    closeLinkEditor,
    applyLink,
    copyLink,
    insertLiveSheet,
    setCellFill,
    toggleTableBorders,
    pickMenu,
    sheetItems,
    renderAttachment,
    editor,
    latest,
    changeRef,
    imageInput,
    insertImageFileRef,
    refresh,
    headingsCount,
    words,
    selectedWords,
    characters,
  };
}
