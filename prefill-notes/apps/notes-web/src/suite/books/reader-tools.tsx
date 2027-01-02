export const styles = ["Highlight", "Underline", "Strike", "Wavy"];

export const defaults = {
  theme: "System",
  font: "Georgia",
  publisher: false,
  hyphens: true,
  boldness: 400,
  tracking: 0,
  size: 20,
  spacing: 1.6,
  margin: 8,
  zoom: 1,
  fit: false,
  crop: false,
  offsetCover: false,
  leftHand: false,
  rotation: 0,
  align: "start",
  dim: false,
  vertical: false,
  transition: "Slide",
};

export const readingPresets = [
  { name: "Paper", theme: "System", font: "Georgia", size: 20, spacing: 1.6, margin: 8 },
  { name: "Quiet", theme: "Light", font: "Prefill Sans", size: 18, spacing: 1.7, margin: 8 },
  { name: "Night", theme: "Dark", font: "Georgia", size: 19, spacing: 1.65, margin: 6 },
  { name: "Large Print", theme: "Light", font: "Georgia", size: 26, spacing: 1.75, margin: 5 },
] as const;

export function ReaderGlyph({ name }: { name: "back" | "contents" | "search" | "bookmark" }) {
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === "back" && <path d="m15 5-7 7 7 7" />}
      {name === "contents" && <><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h1M4 12h1M4 18h1" /></>}
      {name === "search" && <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 4.5 4.5" /></>}
      {name === "bookmark" && <path d="M6.5 20V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v15L12 16z" />}
    </svg>
  );
}
