// A failed submission belongs to its original thread, even after navigation.
export function restoreDraft(drafts: Record<string, string>, id: string, submitted: string) {
  const current = drafts[id];
  if (current === submitted) return drafts;
  return { ...drafts, [id]: current ? submitted + "\n\n" + current : submitted };
}
