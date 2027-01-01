import { useEffect, useRef, useState } from "react";
import { cleanTag } from "./quick";
import { dueLabel, timeLabel } from "./dates";
import { moveSubtask } from "./views";
import { type Entry, type List, type Subtask, type Task } from "./types";
import type { PickerFocus } from "./DatePicker";
import { errorMessage } from "../api";
import { preserveAttachment, fileStore, sizeLabel, viewable, type FileStore } from "./files";
import type { Attachment } from "./types";

export type DetailFocus = "title" | "list" | "tag" | "estimate" | "file" | null;

export function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function Grow(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { inputRef?: React.Ref<HTMLTextAreaElement> }) {
  const { inputRef, ...rest } = props;
  const local = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = local.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [rest.value]);
  return (
    <textarea
      rows={1}
      {...rest}
      ref={(el) => {
        local.current = el;
        if (typeof inputRef === "function") inputRef(el);
        else if (inputRef) (inputRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
      }}
    />
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-10 items-center gap-3 border-b border-row py-1 max-md:min-h-[52px] max-md:px-4">
      <span className="w-20 flex-none font-mono text-[12px] text-muted">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

export const pick = "flex h-8 items-center gap-2 border border-hair bg-transparent px-1.5 text-left text-[14px] hover:border-ink focus:border-ink max-md:h-10";

export function useDetailController({
  task,
  lists,
  today,
  phone,
  focus,
  onEdit,
  onToggle,
  onDelete,
  onDuplicate,
  onTag,
  onPick,
  onClose,
  files,
  onPlace,
  onFocusDone,
  onFocusMode,
}: {
  task: Entry<Task>;
  lists: Entry<List>[];
  today: string;
  phone: boolean;
  focus: DetailFocus;
  onEdit: (patch: Partial<Task>) => void;
  onToggle: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onTag: (name: string) => void;
  onPick: (focus: PickerFocus) => void;
  onClose: () => void;
  /** Where attached files are kept, or null where they can't be. */
  files: FileStore | null;
  onPlace: () => void;
  /** The focus asked for has been acted on, so the same key can ask again. */
  onFocusDone: () => void;
  /** Open Focus mode: one task, a timer and its subtasks. */
  onFocusMode?: () => void;
}) {
  const t = task.data;
  const done = t.done !== null;
  const [newTag, setNewTag] = useState("");
  const [newSub, setNewSub] = useState("");
  const [menu, setMenu] = useState(false);
  const [celebrate, setCelebrate] = useState(0);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLSelectElement>(null);
  const tagRef = useRef<HTMLInputElement>(null);
  const estRef = useRef<HTMLInputElement>(null);
  const [est, setEst] = useState<string | null>(null);
  const subRefs = useRef(new Map<string, HTMLInputElement>());

  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  // The record is edited after each upload finishes, so later ones must build on the newest list.
  const filesNow = useRef(t.files);
  filesNow.current = t.files;

  const addFiles = async (list: FileList | File[]) => {
    if (!files) return;
    setFileError(null);
    const max = await files.limit();
    if (!max) return setFileError("File storage isn't set up on this server.");
    for (const f of Array.from(list)) {
      if (f.size === 0) continue;
      if (f.size > max) {
        setFileError(`${f.name} is larger than ${sizeLabel(max)}.`);
        continue;
      }
      const att: Attachment = { id: crypto.randomUUID(), name: f.name || "file", mime: f.type || "application/octet-stream", size: f.size, added: Date.now() };
      setUploading((u) => [...u, att.name]);
      try {
        await files.upload(att.id, f);
        onEdit({ files: [...filesNow.current, att] });
        filesNow.current = [...filesNow.current, att];
      } catch (e) {
        setFileError(`${att.name}: ${errorMessage(e)}`);
      } finally {
        setUploading((u) => {
          const i = u.indexOf(att.name);
          return i < 0 ? u : [...u.slice(0, i), ...u.slice(i + 1)];
        });
      }
    }
  };
  const openFile = async (a: Attachment) => {
    if (!files) return;
    // Opened before the download so the browser keeps it tied to the click.
    const win = viewable(a.mime) ? window.open("", "_blank") : null;
    try {
      const url = await files.url(a.id, a.mime);
      if (win) win.location.href = url;
      else {
        const link = document.createElement("a");
        link.href = url;
        link.download = a.name;
        link.click();
      }
    } catch (e) {
      win?.close();
      setFileError(`${a.name}: ${e instanceof Error ? e.message : errorMessage(e)}`);
    }
  };
  const removeFile = async (a: Attachment) => {
    if(files===fileStore){
      try{await preserveAttachment(a)}catch(e){setFileError(errorMessage(e));return}
    }
    onEdit({ files: filesNow.current.filter((x) => x.id !== a.id) });
  };

  useEffect(() => {
    if (focus === "file") {
      if (files) fileRef.current?.click();
      onFocusDone();
    }
    if (focus === "title") titleRef.current?.focus();
    if (focus === "list") listRef.current?.focus();
    if (focus === "tag") tagRef.current?.focus();
    if (focus === "estimate") estRef.current?.focus();
  }, [focus, task.id]);

  const list = lists.find((l) => l.id === t.list);
  const subs = t.subtasks;
  const setSubs = (next: Subtask[]) => onEdit({ subtasks: next });
  const moveSubBtnRefs = useRef(new Map<string, HTMLButtonElement>());
  const reorderSub = (id: string, delta: -1 | 1, focusTarget: "input" | "button") => {
    const next = moveSubtask(subs, id, delta);
    if (next === subs) return;
    setSubs(next);
    const to = next.findIndex((x) => x.id === id);
    const hitEdge = (delta === -1 && to === 0) || (delta === 1 && to === next.length - 1);
    // At the boundary keep focus on the enabled arrow without raising the phone keyboard.
    const key = `${id}:${(delta === -1) !== hitEdge ? "up" : "down"}`;
    requestAnimationFrame(() => {
      if (focusTarget === "button") {
        moveSubBtnRefs.current.get(key)?.focus();
      } else {
        subRefs.current.get(id)?.focus();
      }
    });
  };
  const addSub = () => {
    const title = newSub.trim();
    if (!title) return;
    setSubs([...subs, { id: crypto.randomUUID(), title, done: false }]);
    setNewSub("");
  };
  const addTag = () => {
    const tag = cleanTag(newTag);
    if (tag && !t.tags.includes(tag)) onEdit({ tags: [...t.tags, tag] });
    setNewTag("");
  };
  const stop = (e: React.KeyboardEvent) => {
    // Typing in a field never reaches the list's shortcuts; Esc leaves the field first.
    e.stopPropagation();
    if (e.key === "Escape") (e.currentTarget as HTMLElement).blur?.();
  };

  const due = t.due ? `${dueLabel(t.due, today)}${t.time ? `, ${timeLabel(t.time)}` : ""}` : "No date";

  return {
    __model: true as const,
    phone,
    onEdit,
    onToggle,
    onDelete,
    onDuplicate,
    onClose,
    onFocusMode,
    t,
    done,
    menu,
    setMenu,
    celebrate,
    setCelebrate,
    titleRef,
    list,
    stop,
    lists,
    today,
    onTag,
    onPick,
    onPlace,
    newTag,
    setNewTag,
    listRef,
    tagRef,
    estRef,
    est,
    setEst,
    addTag,
    due,
    files,
    fileRef,
    uploading,
    fileError,
    setFileError,
    dragOver,
    setDragOver,
    filesNow,
    addFiles,
    openFile,
    removeFile,
    newSub,
    setNewSub,
    subRefs,
    subs,
    setSubs,
    moveSubBtnRefs,
    reorderSub,
    addSub,
  };
}

export type DetailModel = Extract<ReturnType<typeof useDetailController>, { __model: true }>;
