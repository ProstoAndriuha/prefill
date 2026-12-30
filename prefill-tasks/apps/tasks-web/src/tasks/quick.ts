/**
 * What quick add reads out of a typed title. For now, `#tags`: "Ship the worker #backend"
 * becomes the title "Ship the worker" with the tag "backend". Dates in words come later.
 */

const TAG = /(^|\s)#([\p{L}\p{N}][\p{L}\p{N}_-]*)/gu;

export type Parsed = { title: string; tags: string[] };

export function parseQuick(text: string): Parsed {
  const tags: string[] = [];
  const title = text
    .replace(TAG, (_m, lead: string, tag: string) => {
      const t = tag.toLowerCase();
      if (!tags.includes(t)) tags.push(t);
      return lead;
    })
    .replace(/\s{2,}/g, " ")
    .trim();
  return { title, tags };
}

/** A tag name as it is stored: lower case, no "#", spaces become dashes. */
export function cleanTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_-]/gu, "");
}

/** Default tag text for quick add, e.g. when adding from a tag view. */
export function quickTagText(tags?: string[]): string {
  return [...new Set((tags ?? []).map(cleanTag).filter(Boolean))].join(" ");
}

/** Tags from the typed title and the tags field, merged and deduplicated. */
export function collectTags(parsed: string[], typed: string): string[] {
  return [
    ...new Set([
      ...parsed.map(cleanTag).filter(Boolean),
      ...typed
        .split(/[,\s]+/)
        .map(cleanTag)
        .filter(Boolean),
    ]),
  ];
}
