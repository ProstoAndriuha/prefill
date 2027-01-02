import { useCallback, useEffect, useRef, useState } from "react";
import { init } from "@ironcalc/workbook";
import { BorderStyle, Model, type CellStyle } from "@ironcalc/wasm-xlsx";
import { motionElement, useSheetMotion } from "./product-motion";
import { encode, initialize, openWorkbook, type WorkbookData } from "./workbook";
import { type Selection } from "./viz";
import { DEFAULT_FIND_OPTIONS, type FindMatch, type FindOptions } from "./sheets-find";
import { burstOn } from "../celebrate";
import { usePhone } from "../device";
import { formulaHelp } from "./sheet-ui";
import { FitState, restoreFit, applyFit } from "./sheet-fit";

export function useSheetSession(data: WorkbookData & { name: string }, change: (bytes: string) => void) {
  const dataName = data.name;
  const phone = usePhone();
  const [model, setModel] = useState<Model>();
  const [modelKey] = useState(0);
  const [redraw, setRedraw] = useState(0);
  const [error, fail] = useState("");
  const [notice, setNotice] = useState("");
  const [, setTick] = useState(0);
  const [recordVersion, setRecordVersion] = useState(0);
  const [menu, setMenu] = useState<string | null>(null);
  const [popover, setPopover] = useState<"textColor" | "fillColor" | "borders" | "merge" | "numFmt" | "hAlign" | "vAlign" | "functions" | "table" | null>(null);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [cfOpen, setCfOpen] = useState(false);
  const [gotoOpen, setGotoOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [borderStyle, setBorderStyle] = useState<BorderStyle>(BorderStyle.Thin);
  const [borderColor, setBorderColor] = useState("#202124");
  const [sortHasHeader, setSortHasHeader] = useState(true);
  const [painterStyle, setPainterStyle] = useState<CellStyle | null>(null);
  const [viz, setViz] = useState<{ sel: Selection; suggested: boolean } | null>(null);
  const [mobileView, setMobileView] = useState<"grid" | "records" | "form">("grid");
  const [fit, setFit] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findExpanded, setFindExpanded] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findReplace, setFindReplace] = useState("");
  const [findOpts, setFindOpts] = useState<FindOptions>(DEFAULT_FIND_OPTIONS);
  const [findMatches, setFindMatches] = useState<FindMatch[]>([]);
  const [findIndex, setFindIndex] = useState(0);
  const findInputRef = useRef<HTMLInputElement>(null);
  const fitRef = useRef<FitState | null>(null);
  const [assist, setAssist] = useState<ReturnType<typeof formulaHelp>>(null);
  const [renaming, setRenaming] = useState<{ index: number; value: string } | null>(null);
  const lastCellRef = useRef<string>("");
  const noticeTimer = useRef(0);
  const initial = useRef(data);
  const save = useRef(change);
  save.current = change;
  const stage = useRef<HTMLDivElement>(null);
  useSheetMotion(stage, Boolean(model));
  const importInput = useRef<HTMLInputElement>(null);
  const modelRef = useRef<Model | undefined>(undefined);
  modelRef.current = model;
  const painterRef = useRef<CellStyle | null>(null);
  painterRef.current = painterStyle;

  const repaint = useCallback(() => {
    setRedraw((r) => r + 1);
    setTick((t) => t + 1);
  }, []);

  const focusSheet = useCallback(() => {
    queueMicrotask(() => {
      stage.current?.querySelector<HTMLElement>(".ic-workbook-container")?.focus({ preventScroll: true });
    });
  }, []);

  const flash = useCallback((text: string, target?: Element | null) => {
    setNotice(text);
    const kind = /^Sorted/.test(text) ? "sort" : /^Values pasted/.test(text) ? "paste" : /^Inserted/.test(text) ? "insert" : "save";
    if (target) motionElement(target, kind);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 2000);
    if (target) requestAnimationFrame(() => burstOn(document.querySelector(".sheet-toast"), { count: 12, distance: 30, size: 3 }));
  }, []);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  const encodeStable = useCallback(() => {
    const book = modelRef.current;
    if (!book) return "";
    const f = fitRef.current;
    if (!f) return encode(book);
    restoreFit(book, f);
    try {
      return encode(book);
    } finally {
      applyFit(book, f);
    }
  }, []);

  const commit = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      book.flushSendQueue();
      save.current(encodeStable());
      fail("");
    } catch {
      fail("Could not save the spreadsheet. Keep this tab open and export a copy.");
    }
  }, [encodeStable]);

  useEffect(() => {
    let closed = false;
    let book: Model | undefined;
    let dirty = false;
    function sync() {
      if (!book || closed) return;
      try {
        if (book.flushSendQueue().length > 1) dirty = true;
        if (dirty) {
          save.current(encodeStable());
          dirty = false;
          fail("");
        }
      } catch {
        fail("Could not save the spreadsheet. Keep this tab open and export a copy.");
      }
    }
    const afterEdit = () => queueMicrotask(sync);
    const events = ["keydown", "pointerdown", "beforeunload", "visibilitychange"];
    events.forEach((name) => window.addEventListener(name, sync, true));
    const edits = ["keyup", "click", "paste", "cut", "pointerup", "focusout"];
    edits.forEach((name) => window.addEventListener(name, afterEdit, true));
    const timer = window.setInterval(sync, 400);
    void initialize()
      .then(() => init())
      .then(() => {
        if (closed) return;
        book = openWorkbook(initial.current);
        book.flushSendQueue();
        setModel(book);
      })
      .catch(() => fail("Could not open this workbook. The saved file is unchanged."));
    return () => {
      closed = true;
      clearInterval(timer);
      events.forEach((name) => window.removeEventListener(name, sync, true));
      edits.forEach((name) => window.removeEventListener(name, afterEdit, true));
      if (modelRef.current === book) modelRef.current = undefined;
      book?.free();
    };
  }, [encodeStable]);
  return {
    dataName, phone, model, modelKey, redraw, error, fail, notice, setTick, recordVersion,
    setRecordVersion, menu, setMenu, popover, setPopover, linkDialogOpen, setLinkDialogOpen,
    cfOpen, setCfOpen, gotoOpen, setGotoOpen, splitOpen, setSplitOpen, shortcutsOpen,
    setShortcutsOpen, borderStyle, setBorderStyle, borderColor, setBorderColor,
    sortHasHeader, setSortHasHeader, painterStyle, setPainterStyle, viz, setViz, mobileView,
    setMobileView, fit, setFit, formatOpen, setFormatOpen, findOpen, setFindOpen,
    findExpanded, setFindExpanded, findQuery, setFindQuery, findReplace, setFindReplace,
    findOpts, setFindOpts, findMatches, setFindMatches, findIndex, setFindIndex,
    findInputRef, fitRef, assist, setAssist, renaming, setRenaming, lastCellRef, save,
    stage, importInput, modelRef, painterRef, repaint, focusSheet, flash, encodeStable,
    commit,
  };
}
