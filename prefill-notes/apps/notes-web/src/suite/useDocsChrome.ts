import type { Editor } from "@tiptap/react";
import { selectedFindQuery } from "./docs-find";
import { useRef, useState } from "react";
import { usePhone } from "../device";
import type { FloatingPos } from "./docs-ui";

export function useDocsChrome() {
  const phone = usePhone();
  const [outline, toggleOutline] = useState(false);
  const outlineTouched = useRef(false);
  const [link, setLink] = useState<string | null>(null);
  const [linkError, setLinkError] = useState("");
  const [linkPopDismissed, setLinkPopDismissed] = useState(false);
  const [linkPopPos, setLinkPopPos] = useState<FloatingPos | null>(null);
  const [tableBarPos, setTableBarPos] = useState<{ top: number; left: number; maxWidth: number } | null>(null);
  const [copiedHref, setCopiedHref] = useState<string | null>(null);
  const linkSelection = useRef<{ from: number; to: number } | null>(null);
  const linkWasActive = useRef(false);
  const copyTimer = useRef<number | null>(null);
  const deskRef = useRef<HTMLElement>(null);
  const linkPopRef = useRef<HTMLDivElement>(null);
  const tableBarRef = useRef<HTMLDivElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState("");
  const [importNotice, setImportNotice] = useState("");
  const [menu, setMenu] = useState<string | null>(null);
  const [findSeed, setFindSeed] = useState<{ query?: string; nonce: number }>({ nonce: 0 });
  function openFind(editor: Editor) {
    const { doc, selection } = editor.state;
    const query = selectedFindQuery(doc, selection.from, selection.to) ?? undefined;
    setFindSeed(prev => ({ query, nonce: prev.nonce + 1 }));
    setFinding(true);
  }
  const [finding, setFinding] = useState(false);
  const [panel, setPanel] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  const [sizeInput, setSizeInput] = useState("");
  const [goalEdit, setGoalEdit] = useState<string | null>(null);

  return {
    phone,
    outline,
    toggleOutline,
    outlineTouched,
    link,
    setLink,
    linkError,
    setLinkError,
    linkPopDismissed,
    setLinkPopDismissed,
    linkPopPos,
    setLinkPopPos,
    tableBarPos,
    setTableBarPos,
    copiedHref,
    setCopiedHref,
    linkSelection,
    linkWasActive,
    copyTimer,
    deskRef,
    linkPopRef,
    tableBarRef,
    importInput,
    importError,
    setImportError,
    importNotice,
    setImportNotice,
    menu,
    setMenu,
    findSeed, openFind, finding,
    setFinding,
    panel,
    setPanel,
    focus,
    setFocus,
    pageSetupOpen,
    setPageSetupOpen,
    sizeInput,
    setSizeInput,
    goalEdit,
    setGoalEdit,
  };
}
