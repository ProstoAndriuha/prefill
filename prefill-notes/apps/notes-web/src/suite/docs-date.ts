/** The local calendar date as Docs inserts it: "19 December 2026". */
export function docDate(day = new Date()): string {
  return day.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}
