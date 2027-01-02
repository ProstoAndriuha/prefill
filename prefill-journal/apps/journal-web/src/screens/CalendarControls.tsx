import { monthTitle } from "../journal/look";
import { ToolButton } from "../ui";
import type { CalendarModel } from "./useCalendarController";
export function CalendarControls({ c }: { c: CalendarModel }) {
  const {
    todayKey,
    filter,
    setFilter,
    mode,
    setMode,
    month,
    chips,
    pick,
    shift,
    yearKey,
  } = c;
  return (
<><div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-[26px] font-semibold tracking-[-0.02em]">{mode === "month" ? monthTitle(month) : yearKey}</h1>
        <div className="seg" role="group" aria-label="View">
          {(["month", "year"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === "month" ? "Month" : "Year"}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5">
          <ToolButton onClick={() => shift(-1)} aria-label={mode === "month" ? "Previous month" : "Previous year"} className="w-8 px-0">
            ‹
          </ToolButton>
          <ToolButton onClick={() => pick(todayKey)}>Today</ToolButton>
          <ToolButton onClick={() => shift(1)} aria-label={mode === "month" ? "Next month" : "Next year"} className="w-8 px-0">
            ›
          </ToolButton>
        </div>
      </div>

      {chips.length > 1 && (
        <div role="group" aria-label="Journal" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1">
          {[{ key: "all", name: "All" }, ...chips].map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={filter === c.key}
              onClick={() => setFilter(c.key)}
              className={`h-8 shrink-0 border px-3 text-[13px] font-medium ${filter === c.key ? "border-ink bg-ink text-paper" : "border-hair bg-sheet hover:border-ink"}`}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}</>
  );
}
