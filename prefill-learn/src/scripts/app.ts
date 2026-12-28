// Everything the shell does in the browser. Preferences and progress stay in localStorage.
const root = document.documentElement;
const $ = <T extends Element = HTMLElement>(q: string) => document.querySelector<T>(q);
const $$ = <T extends Element = HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];
const store = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* not saved, still applied for this visit */
  }
};
const load = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};

// ── Reading settings ────────────────────────────────────────────
const dark = matchMedia('(prefers-color-scheme: dark)');
function applyPrefs() {
  const saved = load('prefill:theme') || load('prefill-theme');
  const theme = saved === 'light' ? 'paper' :
    saved && ['auto', 'paper', 'sepia', 'dark', 'nord', 'terminal'].includes(saved) ? saved : 'auto';
  const size = load('prefill:size') ?? 'm';
  const width = load('prefill:width') ?? 'normal';
  const real = theme === 'auto' ? (dark.matches ? 'dark' : 'paper') : theme;
  root.dataset.theme = real;
  root.dataset.scheme = ['dark', 'nord', 'terminal'].includes(real) ? 'dark' : 'light';
  root.dataset.size = size;
  root.dataset.width = width;
  // the browser's own chrome (mobile address bar) follows the theme
  $('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--paper').trim());
  const now: Record<string, string> = { theme, size, width };
  $$<HTMLButtonElement>('[data-pref]').forEach((b) => b.setAttribute('aria-pressed', String(now[b.dataset.pref!] === b.dataset.value)));
}
dark.addEventListener('change', applyPrefs);

// ── Sidebar: collapses on wide screens, a drawer on narrow ones ─
const narrow = matchMedia('(max-width: 900px)');
const scrim = $('#scrim')!;
const side = $<HTMLElement>('#side')!;
function syncSide() {
  const open = narrow.matches ? root.dataset.drawer === 'open' : root.dataset.side !== 'closed';
  side.inert = !open;
  scrim.hidden = !(narrow.matches && open);
  $$('[data-side-toggle]').forEach((b) => b.setAttribute('aria-expanded', String(open)));
}
function toggleSide() {
  if (narrow.matches) root.dataset.drawer = root.dataset.drawer === 'open' ? '' : 'open';
  else {
    root.dataset.side = root.dataset.side === 'closed' ? '' : 'closed';
    store('prefill:side', root.dataset.side);
  }
  syncSide();
}
narrow.addEventListener('change', () => {
  root.dataset.drawer = '';
  syncSide();
});
$('.side__current')?.scrollIntoView({ block: 'center' });

// ── Progress ────────────────────────────────────────────────────
const DONE = 'prefill-learn:done';
const readDone = (): Set<string> => {
  try {
    return new Set(JSON.parse(load(DONE) ?? '[]'));
  } catch {
    return new Set();
  }
};
function paint() {
  const done = readDone();
  $$('[data-lesson-key]').forEach((el) => (el.dataset.done = String(done.has(el.dataset.lessonKey!))));
  $$('[data-progress]').forEach((el) => {
    const keys = el.dataset.progress!.split(' ').filter(Boolean);
    const n = keys.filter((k) => done.has(k)).length;
    el.style.setProperty('--p', `${keys.length ? Math.round((n / keys.length) * 100) : 0}%`);
    const count = el.querySelector('[data-progress-count]');
    if (count) count.textContent = String(n);
  });
  $$<HTMLAnchorElement>('[data-continue]').forEach((a) => {
    const items = JSON.parse(a.dataset.continue!) as [string, string, string][];
    const next = items.find(([k]) => !done.has(k));
    const started = items.some(([k]) => done.has(k));
    const label = a.querySelector('[data-continue-label]')!;
    a.href = (next ?? items[0])![1];
    label.textContent = !started ? 'Start' : next ? `Continue: ${next[2]}` : 'Read again';
  });
  $$<HTMLButtonElement>('[data-toggle-done]').forEach((b) => {
    const on = done.has(b.dataset.toggleDone!);
    b.setAttribute('aria-pressed', String(on));
    b.querySelector('[data-toggle-label]')!.textContent = on ? 'Done' : 'Mark as done';
  });
}

// ── Clicks ──────────────────────────────────────────────────────
const settings = $<HTMLElement>('#settings')!;
document.addEventListener('click', async (e) => {
  const t = e.target as Element;
  if (t.closest('[data-side-toggle]') || t === scrim) return toggleSide();
  if (t.closest('[data-settings-toggle]')) return void (settings.hidden = !settings.hidden);
  if (!t.closest('#settings')) settings.hidden = true;

  const pref = t.closest<HTMLButtonElement>('[data-pref]');
  if (pref) {
    store(`prefill:${pref.dataset.pref}`, pref.dataset.value!);
    return applyPrefs();
  }
  const toggle = t.closest<HTMLButtonElement>('[data-toggle-done]');
  if (toggle) {
    const done = readDone();
    const key = toggle.dataset.toggleDone!;
    if (!done.delete(key)) done.add(key);
    store(DONE, JSON.stringify([...done]));
    return paint();
  }
  const copy = t.closest<HTMLButtonElement>('[data-copy]');
  const pre = copy?.closest('.code')?.querySelector('pre');
  if (copy && pre) {
    try {
      await navigator.clipboard.writeText(pre.innerText.replace(/\n$/, ''));
      copy.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(pre);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      copy.textContent = 'Selected';
    }
    setTimeout(() => (copy.textContent = 'Copy'), 1400);
  }
});
addEventListener('storage', paint);

// ── Keys: [ ] previous and next lesson, B sidebar, Esc closes ───
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    settings.hidden = true;
    if (root.dataset.drawer === 'open') toggleSide();
    return;
  }
  const t = e.target as HTMLElement;
  if (e.metaKey || e.ctrlKey || e.altKey || t.closest('input, textarea, select, dialog, [contenteditable]')) return;
  if (e.key === 'b') toggleSide();
  if (e.key === '[') $<HTMLAnchorElement>('[data-prev]')?.click();
  if (e.key === ']') $<HTMLAnchorElement>('[data-next]')?.click();
});

// ── Reading position and the section being read ─────────────────
const article = $('[data-article]');
const toc = $$<HTMLAnchorElement>('[data-toc]');
const headings = [...new Set(toc.map((a) => a.dataset.toc!))].map((id) => document.getElementById(id)).filter((h): h is HTMLElement => !!h);
function onScroll() {
  if (!article) return;
  const box = article.getBoundingClientRect();
  // 0 at the top of the lesson, 1 once its end is on screen.
  const read = Math.min(1, Math.max(0, (48 - box.top) / Math.max(1, box.height - innerHeight + 48)));
  const pct = $('#read-pct');
  if (pct) pct.textContent = `${Math.round(read * 100)}%`;
  root.style.setProperty('--read', String(read));
  const left = $('#read-left');
  const minutes = left ? Math.ceil(Number(left.dataset.minutes) * (1 - read)) : 0;
  if (left) left.textContent = minutes > 0 ? `${minutes} min left` : '';
  const here = [...headings].reverse().find((h) => h.getBoundingClientRect().top < 140) ?? headings[0];
  toc.forEach((a) => a.toggleAttribute('aria-current', a.dataset.toc === here?.id));
}
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', onScroll);

// A link to each section, for sharing.
$$('.prose :is(h2, h3)[id]').forEach((h) => {
  const a = document.createElement('a');
  a.className = 'anchor';
  a.href = `#${h.id}`;
  a.textContent = '#';
  a.setAttribute('aria-label', 'Link to this section');
  a.setAttribute('data-pagefind-ignore', '');
  h.appendChild(a);
});

applyPrefs();
syncSide();
paint();
onScroll();
