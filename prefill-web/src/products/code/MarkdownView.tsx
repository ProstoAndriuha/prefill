import type { ReactNode } from "react";

interface Block {
  type: "code" | "text";
  lang?: string;
  content: string;
}

function splitFences(md: string): Block[] {
  const blocks: Block[] = [];
  const regex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(md)) !== null) {
    if (match.index > last) {
      blocks.push({ type: "text", content: md.slice(last, match.index) });
    }
    blocks.push({ type: "code", lang: match[1] || "text", content: match[2].replace(/\n$/, "") });
    last = match.index + match[0].length;
  }
  if (last < md.length) {
    blocks.push({ type: "text", content: md.slice(last) });
  }
  return blocks;
}

function renderInline(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("`")) {
      out.push(<code key={key++} className="code-inline">{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith("**")) {
      out.push(<strong key={key++}>{tok.slice(2, -2)}</strong>);
    }
    last = m.index + tok.length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

export function MarkdownView({ text }: { text: string }) {
  const blocks = splitFences(text);
  return (
    <div className="code-md">
      {blocks.map((block, i) =>
        block.type === "code" ? (
          <div key={i} className="code-fence">
            <div className="code-fence-head">
              <span>{block.lang}</span>
              <button
                type="button"
                className="code-mini-btn"
                onClick={() => void navigator.clipboard?.writeText(block.content)}
              >
                Copy
              </button>
            </div>
            <pre><code>{block.content}</code></pre>
          </div>
        ) : (
          <div key={i} className="code-md-text">
            {block.content.split("\n").map((line, li) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={li} style={{ height: 6 }} />;
              if (trimmed.startsWith("### ")) return <h4 key={li}>{renderInline(trimmed.slice(4))}</h4>;
              if (trimmed.startsWith("## ")) return <h3 key={li}>{renderInline(trimmed.slice(3))}</h3>;
              if (trimmed.startsWith("# ")) return <h2 key={li}>{renderInline(trimmed.slice(2))}</h2>;
              if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
                return <div key={li} className="code-md-li">• {renderInline(trimmed.slice(2))}</div>;
              }
              return <p key={li}>{renderInline(line)}</p>;
            })}
          </div>
        ),
      )}
    </div>
  );
}
