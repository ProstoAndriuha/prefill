// The search palette (Ctrl/Cmd K or /). Full text comes from Pagefind, which is built with the
// site; in `npm run dev`, or if it can't load, titles, headings and summaries are searched instead.
const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
/** A lesson or glossary term, from /search-index.json (already under the site base). */
type Lesson = {
  kind: 'lesson' | 'term';
  url: string;
  title: string;
  summary: string;
  meta: string;
  keywords: string[];
  headings: { text: string; slug: string }[];
};
type Hit = { url: string; title: string; meta: string; excerpt?: string; html?: boolean; sections: { title: string; url: string }[] };
type Pagefind = {
  search(q: string): Promise<{ results: { data(): Promise<PagefindData> }[] }>;
  debouncedSearch(q: string, o?: object, ms?: number): Promise<{ results: { data(): Promise<PagefindData> }[] } | null>;
};
type PagefindData = { url: string; excerpt: string; meta: { title?: string }; sub_results: { title: string; url: string }[] };

const dialog = document.querySelector<HTMLDialogElement>('#palette')!;
const input = dialog.querySelector('input')!;
const list = dialog.querySelector<HTMLOListElement>('#palette-list')!;
const note = dialog.querySelector<HTMLElement>('#palette-note')!;

let lessons: Promise<Lesson[]> | undefined;
const getLessons = () =>
  (lessons ??= fetch(`${BASE}/search-index.json`)
    .then((r) => (r.ok ? (r.json() as Promise<Lesson[]>) : Promise.reject(r.status)))
    .catch((e) => {
      lessons = undefined;
      throw e;
    }));
let pagefind: Promise<Pagefind | null> | undefined;
const getPagefind = (): Promise<Pagefind | null> => {
  const path = `${BASE}/pagefind/pagefind.js`;
  return (pagefind ??= import.meta.env.DEV ? Promise.resolve(null) : import(/* @vite-ignore */ path).catch(() => null));
};

let active = 0;
let asked = 0;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

/** `text` with the query's words wrapped in <mark>. */
function marked(text: string, words: string[]) {
  const out = document.createDocumentFragment();
  if (!words.length) {
    out.append(text);
    return out;
  }
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  text.split(re).forEach((part, i) => out.append(i % 2 ? el('mark', '', part) : part));
  return out;
}

function show(hits: Hit[], words: string[], empty: string) {
  list.replaceChildren();
  for (const h of hits) {
    const li = el('li', 'hit');
    const a = el('a', 'hit__main');
    a.href = h.url;
    a.dataset.row = '';
    const title = el('span', 'hit__title');
    title.appendChild(marked(h.title, words));
    a.appendChild(title);
    a.appendChild(el('span', 'hit__meta', h.meta));
    if (h.excerpt) {
      const x = el('span', 'hit__excerpt');
      // Pagefind escapes the page text and adds only <mark>.
      if (h.html) x.innerHTML = h.excerpt;
      else x.appendChild(marked(h.excerpt, words));
      a.appendChild(x);
    }
    li.appendChild(a);
    for (const s of h.sections) {
      const sec = el('a', 'hit__section');
      sec.href = s.url;
      sec.dataset.row = '';
      sec.appendChild(el('span', 'hit__hash', '#'));
      sec.appendChild(marked(s.title, words));
      li.appendChild(sec);
    }
    list.appendChild(li);
  }
  note.textContent = hits.length ? '' : empty;
  select(0);
}


async function search() {
  const q = input.value.trim();
  const mine = ++asked;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  try {
    const all = await getLessons();
    if (!q) {
      if (mine !== asked) return;
      // An empty query lists the lessons only; terms show up once you type.
      const lessons = all.filter((l) => l.kind === 'lesson');
      return show(lessons.map((l) => ({ url: l.url, title: l.title, meta: l.meta, sections: [] })), [], 'No lessons yet.');
    }
    const pf = all.length ? await getPagefind() : null;
    if (pf) {
      const res = await pf.debouncedSearch(q, {}, 120);
      if (!res || mine !== asked) return;
      const data = await Promise.all(res.results.slice(0, 12).map((r) => r.data()));
      if (mine !== asked) return;
      const byUrl = new Map(all.map((l) => [l.url, l]));
      return show(
        data.map((d) => {
          const l = byUrl.get(d.url);
          return {
            url: d.url,
            title: d.meta.title ?? d.url,
            meta: l ? l.meta : '',
            excerpt: d.excerpt,
            html: true,
            sections: d.sub_results.filter((s) => s.url !== d.url).slice(0, 3).map((s) => ({ title: s.title, url: s.url })),
          };
        }),
        words,
        `Nothing matches “${q}”.`,
      );
    }
    const scored = all
      .map((l, i) => {
        const sections = l.headings.filter((h) => words.some((w) => h.text.toLowerCase().includes(w)));
        const hay = [l.title, l.summary, ...l.keywords, ...l.headings.map((h) => h.text)].join(' ').toLowerCase();
        const score = words.every((w) => hay.includes(w)) ? 1 + words.filter((w) => l.title.toLowerCase().includes(w)).length * 2 + sections.length : 0;
        return { l, i, score, sections };
      })
      .filter((x) => x.score)
      .sort((a, b) => b.score - a.score || a.i - b.i);
    if (mine !== asked) return;
    show(
      scored.map(({ l, sections }) => ({
        url: l.url,
        title: l.title,
        meta: l.meta,
        excerpt: l.summary,
        sections: sections.slice(0, 3).map((s) => ({ title: s.text, url: `${l.url}#${s.slug}` })),
      })),
      words,
      `Nothing matches “${q}”.`,
    );
  } catch {
    show([], [], 'Search didn’t load. Check your connection and type again.');
  }
}

const rows = () => [...list.querySelectorAll<HTMLAnchorElement>('[data-row]')];
function select(i: number) {
  const all = rows();
  if (!all.length) return input.removeAttribute('aria-activedescendant');
  active = (i + all.length) % all.length;
  all.forEach((r, n) => {
    r.id = `row-${n}`;
    r.classList.toggle('on', n === active);
  });
  input.setAttribute('aria-activedescendant', `row-${active}`);
  all[active]!.scrollIntoView({ block: 'nearest' });
}

function open() {
  if (dialog.open) return;
  dialog.showModal();
  input.select();
  void search();
}

document.addEventListener('click', (e) => {
  const t = e.target as Element;
  if (t.closest('[data-search]')) open();
  // A click on the backdrop, or on a result (which may only scroll this page).
  if (t === dialog || t.closest('#palette [data-row]')) dialog.close();
});
addEventListener('keydown', (e) => {
  const typing = (e.target as HTMLElement).closest('input, textarea, [contenteditable]');
  if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) {
    e.preventDefault();
    if (dialog.open) dialog.close();
    else open();
  }
});
input.addEventListener('input', () => void search());
input.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    select(active + (e.key === 'ArrowDown' ? 1 : -1));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    rows()[active]?.click();
  }
});
