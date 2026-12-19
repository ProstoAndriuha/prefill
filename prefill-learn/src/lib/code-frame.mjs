// A Shiki transformer that wraps each highlighted block in a frame:
//
//   ┌ src/main.rs ─────────────── Copy ┐
//   │ fn main() { ... }                │
//   └──────────────────────────────────┘
//
// The header shows `title="..."` from the fence's meta string, or the
// language when there is no title. Add `output` to the meta string
// (```text output) to show the block as terminal output.
// The Copy button is wired up by a small script in Base.astro.

const LABELS = {
  rs: 'rust',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  console: 'terminal',
  py: 'python',
  ts: 'typescript',
  js: 'javascript',
  cu: 'cuda',
  txt: 'text',
  plaintext: 'text',
};

/** @param {string} raw */
function readMeta(raw) {
  /** @type {Record<string, string | true>} */
  const meta = {};
  for (const m of raw.matchAll(/(\w+)(?:=(?:"([^"]*)"|'([^']*)'|(\S+)))?/g)) {
    meta[m[1]] = m[2] ?? m[3] ?? m[4] ?? true;
  }
  return meta;
}

/** @returns {import('shiki').ShikiTransformer} */
export function codeFrame() {
  return {
    name: 'prefill-learn-code-frame',
    root(root) {
      const pre = root.children.find((n) => n.type === 'element' && n.tagName === 'pre');
      if (!pre || pre.type !== 'element') return;
      const lang = String(this.options.lang ?? 'text').toLowerCase();
      const meta = readMeta(String(this.options.meta?.__raw ?? ''));
      const isOutput = meta.output === true;
      const label = typeof meta.title === 'string' ? meta.title : isOutput ? 'output' : (LABELS[lang] ?? lang);
      const header = {
        type: 'element',
        tagName: 'div',
        properties: { className: ['code__bar'] },
        children: [
          {
            type: 'element',
            tagName: 'span',
            properties: { className: ['code__label'] },
            children: [{ type: 'text', value: label }],
          },
          {
            type: 'element',
            tagName: 'button',
            properties: { type: 'button', className: ['code__copy'], 'data-copy': '' },
            children: [{ type: 'text', value: 'Copy' }],
          },
        ],
      };
      root.children = [
        {
          type: 'element',
          tagName: 'div',
          properties: { className: isOutput ? ['code', 'code--output'] : ['code'], 'data-lang': lang },
          children: [header, pre],
        },
      ];
    },
  };
}
