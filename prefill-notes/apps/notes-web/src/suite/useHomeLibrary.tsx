import { Concealed, DocLines } from "./home-tools";
import { useMemo } from "react";

import { handOffTo } from "../cross";

import { docText, excerpt, kindOf, SheetThumb, ImageThumb, FileGlyph } from "./bits";

import { isFile } from "./storage";
import { noteText, dayTitle, Card } from "./home-tools";
import type { HomeProps } from "./useHomePreferences";
import type { useHomePreferences } from "./useHomePreferences";

export function useHomeLibrary(previous: HomeProps & ReturnType<typeof useHomePreferences>) {
  const {
    items,
    onOpenItem,
    widgets,
    revealed,
    setRevealed,
    notes,
    journals,
    privateMode,
    journalTextVisible,
    canRevealJournal,
  } = previous;
  const recentNotes = useMemo(() => [...notes].sort((a, b) => (b.data.updated ?? b.data.created ?? 0) - (a.data.updated ?? a.data.created ?? 0)), [notes]);
  const recentJournal = useMemo(() => [...journals].sort((a, b) => (b.data.updated ?? 0) - (a.data.updated ?? 0)), [journals]);
  const docs = useMemo(
    () => items.filter((i) => i.data.type === "docs" && !i.data.driveTrash).sort((a, b) => (b.data.updated ?? b.data.created) - (a.data.updated ?? a.data.created)),
    [items],
  );
  const sheets = useMemo(
    () => items.filter((i) => i.data.type === "sheets" && !i.data.driveTrash).sort((a, b) => (b.data.updated ?? b.data.created) - (a.data.updated ?? a.data.created)),
    [items],
  );
  const files = useMemo(() => items.filter((i) => isFile(i) && !i.data.driveTrash).sort((a, b) => (b.data.updated ?? b.data.created) - (a.data.updated ?? a.data.created)), [items]);


  const cards: Card[] = [];
  if (recentNotes[0])
    cards.push({
      key: "note:" + recentNotes[0].id,
      kind: "note",
      appId: "notes",
      app: "Notes",
      title: recentNotes[0].data.title || "Untitled",
      preview: privateMode ? <Concealed>Hidden in Private mode</Concealed> : excerpt(noteText(recentNotes[0].data.body), 140) || "Empty page",
      when: recentNotes[0].data.updated ?? recentNotes[0].data.created ?? 0,
      open: () => void handOffTo("notes", `/notes/#${recentNotes[0].id}`),
      concealed: privateMode,
    });
  if (docs[0])
    cards.push({
      key: "doc:" + docs[0].id,
      kind: "doc",
      appId: "docs",
      app: "Docs",
      title: docs[0].data.name,
      preview: privateMode ? <Concealed>Hidden in Private mode</Concealed> : <DocLines text={docText(docs[0].data)} />,
      when: docs[0].data.updated ?? docs[0].data.created,
      open: () => onOpenItem(docs[0]),
      concealed: privateMode,
    });
  if (sheets[0])
    cards.push({
      key: "sheet:" + sheets[0].id,
      kind: "sheet",
      appId: "sheets",
      app: "Sheets",
      title: sheets[0].data.name,
      preview: privateMode ? (
        <Concealed>Hidden in Private mode</Concealed>
      ) : (
        <span className="home-sheet-preview">
          <SheetThumb data={sheets[0].data} version={sheets[0].version} />
        </span>
      ),
      when: sheets[0].data.updated ?? sheets[0].data.created,
      open: () => onOpenItem(sheets[0]),
      concealed: privateMode,
    });
  if (widgets.journal && recentJournal[0]) {
    const j = recentJournal[0];
    const visible = journalTextVisible;
    cards.push({
      key: "journal:" + j.id,
      kind: "journal",
      appId: "journal",
      app: "Journal",
      title: dayTitle(j.data.day ?? ""),
      preview: privateMode ? (
        <Concealed>Hidden in Private mode</Concealed>
      ) : visible ? (
        excerpt(j.data.body ?? "", 140) || "A page with pictures"
      ) : (
        <Concealed>Hidden for privacy</Concealed>
      ),
      reveal: canRevealJournal ? { label: revealed ? "Hide preview" : "Reveal preview", action: () => setRevealed((v) => !v) } : undefined,
      concealed: !visible,
      when: j.data.updated ?? 0,
      open: () => void handOffTo("journal", `/journal/#${j.id}`),
    });
  }
  if (files[0]) {
    const f = files[0];
    const isImage = kindOf(f) === "image";
    cards.push({
      key: "file:" + f.id,
      kind: kindOf(f),
      appId: "drive",
      app: "Drive",
      title: f.data.name,
      preview: privateMode ? (
        <Concealed>Hidden in Private mode</Concealed>
      ) : isImage ? (
        <ImageThumb item={f} className="home-card-img" />
      ) : (
        <span className="home-file-preview">
          <FileGlyph kind={kindOf(f)} size={20} tile />
          {f.data.size ? `${Math.max(1, Math.round(f.data.size / 1024))} KB` : "File in Drive"}
        </span>
      ),
      when: f.data.updated ?? f.data.created,
      open: () => onOpenItem(f),
      concealed: privateMode,
    });
  }

  return {
    docs,
    sheets,
    files,
    cards,
  };
}
