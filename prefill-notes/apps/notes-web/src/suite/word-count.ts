export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
}

const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

export function countCharacters(text: string): number {
  let count = 0;
  // Older browsers without Segmenter can still count code points.
  for (const _ of graphemes?.segment(text) ?? text) count++;
  return count;
}

export function formatWordCount(totalWords: number, selectedWords = 0): string {
  const unit = totalWords === 1 ? "word" : "words";
  if (selectedWords > 0) {
    return `${selectedWords} of ${totalWords} ${unit}`;
  }
  return `${totalWords} ${unit}`;
}
