import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { useEditor } from "@tiptap/react";
import { getTextBetween, getTextSerializersFromSchema } from "@tiptap/core";
import { type Data, type Item } from "./storage";
import { countCharacters, countWords } from "./word-count";
import { normalizeLinkUrl } from "./docs-format";
import { makeExtensions } from "./docs-extensions";
import { embedIds, fileToImageDataUrl } from "./docs-io";
import { motionElement } from "./product-motion";

export function useDocumentEditor({ data, change, items, insertRef, setLinkPopDismissed, setImportError }: {
  data: Data;
  change: (data: Data) => void;
  items: Item[];
  insertRef?: MutableRefObject<((id: string) => void) | null>;
  setLinkPopDismissed: (value: boolean) => void;
  setImportError: (value: string) => void;
}) {
  const [, refresh] = useState(0);
  const [headingsCount, setHeadingsCount] = useState(0);
  const [words, setWords] = useState(0);
  const [selectedWords, setSelectedWords] = useState(0);
  const [characters, setCharacters] = useState(0);
  const imageInput = useRef<HTMLInputElement>(null);
  const latest = useRef(data);
  latest.current = data;
  const changeRef = useRef(change);
  changeRef.current = change;
  const sheetsRef = useRef<{ id: string; name: string }[]>([]);
  sheetsRef.current = items.filter((i) => i.data.type === "sheets" && !i.data.driveTrash).map((i) => ({ id: i.id, name: i.data.name }));

  const insertImageFileRef = useRef<(file: File) => void>(() => {});
  const extensions = useRef(makeExtensions(() => sheetsRef.current, () => imageInput.current?.click()));

  const editor = useEditor({
    extensions: extensions.current,
    content: data.document ?? data.body ?? "",
    contentType: data.document ? "json" : "markdown",
    editorProps: {
      attributes: { class: "page-body prose-placeholder", "aria-label": "Document body" },
      handleClick: (view, _pos, event) => {
        const anchor = (event.target as Element | null)?.closest("a");
        if (!anchor || !view.dom.contains(anchor)) return false;
        if (event.metaKey || event.ctrlKey) {
          const rawHref = anchor.getAttribute("href") ?? "";
          const parsed = normalizeLinkUrl(rawHref);
          if (parsed.href) {
            event.preventDefault();
            event.stopPropagation();
            window.open(parsed.href, "_blank", "noopener,noreferrer");
            return true;
          }
          return false;
        }
        setLinkPopDismissed(false);
        return false;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
        if (!files.length) return false;
        event.preventDefault();
        files.forEach((f) => insertImageFileRef.current(f));
        return true;
      },
      handleDrop: (_view, event, _slice, moved) => {
        if (moved) return false;
        const files = Array.from(event.dataTransfer?.files ?? []).filter((f) => f.type.startsWith("image/"));
        if (!files.length) return false;
        event.preventDefault();
        files.forEach((f) => insertImageFileRef.current(f));
        return true;
      },
    },
    onUpdate: ({ editor, transaction }) => {
      // Animate newly inserted blocks after ProseMirror has rendered them.
      if (document.documentElement.dataset.motion !== "reduced") {
        const blocks = new Set<number>();
        transaction.mapping.maps.forEach((map, index) => {
          map.forEach((_oldStart, _oldEnd, start, end) => {
            if (start === end || blocks.size >= 4) return;
            const later = transaction.mapping.slice(index + 1);
            const from = later.map(start, 1);
            const to = later.map(end, -1);
            if (to <= from) return;
            transaction.doc.nodesBetween(from, to, (node, pos) => {
              if (pos < from) return;
              if (["table", "docImage", "sheetEmbed", "pageBreak"].includes(node.type.name) && blocks.size < 4) {
                blocks.add(pos);
                return false;
              }
            });
          });
        });
        if (blocks.size) requestAnimationFrame(() => {
          if (editor.isDestroyed || editor.state.doc !== transaction.doc) return;
          for (const pos of blocks) {
            const node = editor.view.nodeDOM(pos);
            if (node instanceof Element) motionElement(node, "insert");
          }
        });
      }
      const doc = editor.getJSON();
      const ids = embedIds(doc);
      changeRef.current({
        ...latest.current,
        body: undefined,
        document: doc,
        links: ids.length ? ids : undefined,
      });
    },
  });

  insertImageFileRef.current = (file: File) => {
    void fileToImageDataUrl(file)
      .then((src) => {
        if (editor && !editor.isDestroyed) {
          editor.chain().focus().insertContent([{ type: "docImage", attrs: { src, alt: file.name.replace(/\.[^.]+$/, ""), width: "75%", align: "left" } }, { type: "paragraph" }]).run();
        }
      })
      .catch((err) => setImportError(err instanceof Error ? err.message : "Could not insert image."));
  };

  // Old docs kept attachments only in `links`. Move those into the document body once, in place.
  useEffect(() => {
    if (!editor) return;
    const existing = new Set(embedIds(editor.getJSON()));
    const missing = (latest.current.links ?? []).filter((id) => !existing.has(id));
    if (!missing.length) return;
    const content = missing.flatMap((id) => [{ type: "attachment", attrs: { id } }, { type: "paragraph" }]);
    editor.chain().focus("end").insertContent(content).run();
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const textOptions = { blockSeparator: "\n", textSerializers: getTextSerializersFromSchema(editor.schema) };
    let countedDoc: typeof editor.state.doc | undefined;
    let totalCharacters = 0;
    let prevFrom = editor.state.selection.from;
    let prevTo = editor.state.selection.to;
    const update = () => {
      refresh((n) => n + 1);
      const { doc, selection } = editor.state;
      if (selection.from !== prevFrom || selection.to !== prevTo) {
        prevFrom = selection.from;
        prevTo = selection.to;
        setLinkPopDismissed(false);
      }
      if (doc !== countedDoc) {
        countedDoc = doc;
        const text = editor.getText(textOptions);
        setWords(countWords(text));
        totalCharacters = countCharacters(text);
        let n = 0;
        doc.descendants((node) => {
          if (node.type.name === "heading" && node.attrs.level <= 4 && node.textContent.trim().length > 0) n++;
        });
        setHeadingsCount(n);
      }
      const selected = selection.empty ? "" : getTextBetween(doc, selection, textOptions);
      setSelectedWords(countWords(selected));
      setCharacters(selection.empty ? totalCharacters : countCharacters(selected));
    };
    update();
    editor.on("transaction", update);
    return () => {
      editor.off("transaction", update);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor || !insertRef) return;
    insertRef.current = (id: string) => {
      editor
        .chain()
        .focus()
        .insertContent([
          { type: "attachment", attrs: { id } },
          { type: "paragraph" },
        ])
        .run();
    };
    return () => {
      insertRef.current = null;
    };
  }, [editor, insertRef]);

  return { editor, latest, changeRef, imageInput, insertImageFileRef, refresh, headingsCount, words, selectedWords, characters };
}
