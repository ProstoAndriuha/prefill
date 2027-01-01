import { useEffect, useRef, useState } from "react";
import { collectTags, parseQuick, quickTagText } from "./quick";
import { parseEstimate, parseSentence, tokenKey, type Token } from "./sentence";
import { firstDue } from "./when";
import { type PickerFocus, type Schedule } from "./DatePicker";
import type { Entry, List, Priority, Task } from "./types";

export type QuickDefaults = { list: string; due: string | null; section?: string | null; tags?: string[] };

export const examples = [
  "Buy groceries tomorrow",
  "Call Alex Friday at 3pm",
  "Read every day at 8pm",
  "Review every Monday and Wednesday",
  "Standup every weekday at 9am",
  "Clean desk every 2 weeks",
  "Pay rent on the 1st of every month",
  "Write article 45m",
  "Buy groceries #personal",
  "Submit proposal !1",
  "Submit proposal !high",
];

export const suggestions = ["day", "weekday", "week", "Monday", "month", "year"];

export const field = "h-10 min-w-0 border border-hair bg-card px-2 text-sm focus:border-ink";

export const modKey = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘" : "Ctrl";

export type Panel = "examples" | "estimate" | "tags" | "priority";

export function useQuickAddController({
  defaults,
  today,
  lists,
  sentence = false,
  remindDefault,
  onAdd,
  onClose,
}: {
  defaults: QuickDefaults;
  today: string;
  lists: Entry<List>[];
  sentence?: boolean;
  remindDefault: number | null;
  onAdd: (task: Partial<Task> & { title: string }) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [notes, setNotes] = useState("");
  const [priority, setPriority] = useState<Priority>(0);
  const [list, setList] = useState(defaults.list);
  const [section, setSection] = useState(defaults.section);
  const [schedule, setSchedule] = useState<Schedule>({ due: defaults.due, time: null, repeat: null, remind: null });
  const [estimate, setEstimate] = useState("");
  const [tags, setTags] = useState(() => quickTagText(defaults.tags));
  const [picking, setPicking] = useState<PickerFocus | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [added, setAdded] = useState(0);
  const [literal, setLiteral] = useState(false);
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(new Set());
  const title = useRef<HTMLTextAreaElement>(null);
  const listSelect = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);

  const s =
    sentence && !literal
      ? parseSentence(
          text,
          today,
          lists.map((l) => ({ id: l.id, name: l.data.name })),
          ignored,
          schedule.due,
        )
      : null;
  const parsed = s ?? (literal ? { title: text.trim(), tags: [] } : parseQuick(text));
  const toList = s?.list ?? list;
  const sections = lists.find((l) => l.id === toList)?.data.sections ?? [];
  const toSection = sections.find((x) => x.id === section)?.id ?? sections[0]?.id ?? null;
  const level = s?.priority ?? priority;
  const repeat = s?.repeat ?? schedule.repeat;
  const due = s?.due ?? schedule.due;
  const time = s?.time ?? schedule.time;
  const current: Schedule = {
    due: due && repeat ? firstDue(due, repeat) : due,
    time,
    repeat,
    remind: s?.time && !schedule.time ? (schedule.remind ?? remindDefault) : schedule.remind,
  };
  const minutes = s?.estimate ?? parseEstimate(estimate.trim());
  const allTags = collectTags(parsed.tags, tags);
  const suggest = s && /(?:^|\s)every\s*$/i.test(text);
  const uncertain = s && !suggest && /\b(every|starting|until|biweekly|fortnightly|except)\b/i.test(s.title);
  const invalid = !parsed.title || (!!estimate.trim() && !minutes) || !!(current.due && repeat?.until && repeat.until < current.due);
  const focusTitle = () => title.current?.focus();
  // A manual edit consumes just the matching words. Keep the rest of the sentence editable.
  function consume(...kinds: Token["kind"][]) {
    if (!s) return;
    let value = text;
    for (const t of [...s.tokens].reverse()) if (kinds.includes(t.kind)) value = value.slice(0, t.start) + value.slice(t.end);
    if (suggest && kinds.includes("repeat")) value = value.replace(/\bevery\s*$/i, "");
    const next = value.replace(/\s+/g, " ").trim();
    // Removing a schedule must not turn title words like "Daily" into a new schedule.
    if (kinds.includes("repeat")) {
      const leftover = parseSentence(next, today, [], ignored);
      setIgnored(new Set([...ignored, ...leftover.tokens.filter((t) => t.kind === "repeat").map(tokenKey)]));
    }
    setText(next);
  }
  function apply(next: Schedule) {
    consume("date", "repeat", "time");
    setSchedule(next);
    setPicking(null);
    focusTitle();
  }
  function changePriority(value: Priority) {
    consume("priority");
    setPriority(value);
    setPanel(null);
    focusTitle();
  }
  function toggle(next: Panel) {
    if (next === "tags" && panel !== "tags") {
      if (s) consume("tag");
      else if (!literal) setText(parsed.title);
      setTags(allTags.join(" "));
    }
    if (next === "estimate" && s?.estimate) {
      consume("estimate");
      setEstimate(s.estimate + "m");
    }
    setPanel(panel === next ? null : next);
  }
  function submit(again: boolean) {
    if (invalid) return;
    onAdd({ title: parsed.title, notes: notes.trim(), tags: allTags, list: toList, section: toSection, priority: level, estimate: minutes, ...current });
    if (!again) return onClose();
    setText("");
    setNotes("");
    setEstimate("");
    setTags(quickTagText(defaults.tags));
    setPanel(null);
    setLiteral(false);
    setSchedule({ ...schedule, repeat: null, time: null, remind: null });
    setIgnored(new Set());
    setAdded((n) => n + 1);
    focusTitle();
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape" && panel) {
      e.preventDefault();
      setPanel(null);
      focusTitle();
      return;
    }
    if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.target === title.current || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit(e.ctrlKey || e.metaKey);
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.code === "KeyD") {
        e.preventDefault();
        apply(current.due ? { due: null, time: null, repeat: null, remind: null } : { ...current, due: today });
      }
      if (e.code === "KeyP") {
        e.preventDefault();
        changePriority(((level + 1) % 4) as Priority);
      }
      if (e.code === "KeyM") {
        e.preventDefault();
        listSelect.current?.focus();
      }
    }
  }

  return {
    __model: true as const,
    today,
    lists,
    onClose,
    sentence,
    text,
    setText,
    notes,
    setNotes,
    setList,
    setSection,
    estimate,
    setEstimate,
    tags,
    setTags,
    setPicking,
    panel,
    setPanel,
    added,
    literal,
    setLiteral,
    setIgnored,
    title,
    listSelect,
    s,
    parsed,
    toList,
    sections,
    toSection,
    level,
    repeat,
    time,
    current,
    minutes,
    allTags,
    suggest,
    uncertain,
    invalid,
    focusTitle,
    consume,
    apply,
    changePriority,
    toggle,
    submit,
    onKey,
    remindDefault,
    picking,
  };
}

export type QuickAddModel = Extract<ReturnType<typeof useQuickAddController>, { __model: true }>;
