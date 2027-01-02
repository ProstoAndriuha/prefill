type IconName = "check" | "copy" | "search" | "edit" | "chevron" | "more" | "sidebar" | "plus" | "threads" | "panel" | "terminal" | "spark" | "bug" | "test" | "arrow" | "settings" | "book" | "cloud" | "close";

const paths: Record<IconName, React.ReactNode> = {
  check: <path d="m4 12 5 5L20 6" strokeWidth="2" />,
  copy: <><rect x="8" y="8" width="12" height="13" rx="2" /><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1" /></>,
  search: <><circle cx="10" cy="10" r="6.5" /><path d="m15 15 5 5" /></>,
  edit: <path d="m15 5 4 4M4 20l5-1L21 7l-4-4L5 15z" />,
  chevron: <path d="m9 5 7 7-7 7" strokeWidth="2" />,
  more: <g fill="currentColor" stroke="none">{[5,12,19].map(x => <circle key={x} cx={x} cy="12" r="1.7" />)}</g>,
  sidebar: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  threads: <><path d="M5 5h14v11H9l-4 3z" /><path d="M8 9h8M8 12h5" /></>,
  panel: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></>,
  terminal: <><path d="m5 7 5 5-5 5M12 17h7" /></>,
  spark: <><path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z" /></>,
  bug: <><rect x="8" y="8" width="8" height="12" rx="4" /><path d="m9 5 2 3m4-3-2 3M4 11h4m8 0h4M4 16h4m8 0h4M12 9v10" /></>,
  test: <><path d="M9 3h6M10 3v6l-6 9a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3l-6-9V3M7 15h10" /></>,
  arrow: <path d="M12 19V5m-6 6 6-6 6 6" />,
  settings: <><circle cx="12" cy="12" r="3" /><path d="m10 3-.6 2.3-2 .9-2.1-1.1-2 3.5 1.8 1.7v2.5l-1.8 1.7 2 3.5 2.1-1.1 2 .9L10 21h4l.6-2.2 2-.9 2.1 1.1 2-3.5-1.8-1.7v-2.5l1.8-1.7-2-3.5-2.1 1.1-2-.9L14 3z" /></>,
  book: <><path d="M4 5h6a3 3 0 0 1 3 3v12a4 4 0 0 0-4-2H4zM20 5h-4a3 3 0 0 0-3 3v12a4 4 0 0 1 4-2h3z" /></>,
  cloud: <path d="M7 18a5 5 0 0 1-1-9.9A7 7 0 0 1 19.5 10a4 4 0 0 1-.5 8z" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
};

export function CodeIcon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
