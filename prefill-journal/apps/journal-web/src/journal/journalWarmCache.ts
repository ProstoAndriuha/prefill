import { onClearCaches } from "../../../../../prefill-web/src/spa";
import type { Entry } from "./types";

type WarmJournals = { userId: string; entries: Map<string, Entry>; cursor: number };
let warmJournals: WarmJournals | null = null;
onClearCaches(() => { warmJournals = null; });

export function readWarmJournals() { return warmJournals; }
export function cacheJournals(value: WarmJournals) { warmJournals = value; }
