import { useMemo, type ReactNode } from "react";
import { marked, type MarkedToken, type Token } from "marked";
import { CodeBlock, safeHref } from "./ResponsePrimitives";
import "./response.css";

// Render tokens as React elements. Raw HTML is displayed as text and remote images
// are represented by their alt text, so a response cannot execute scripts or
// trigger requests to third-party image hosts.
function renderTokens(tokens: Token[]): ReactNode[] {
  return tokens.map((raw, index) => {
    const token = raw as MarkedToken;
    const children = (nested: Token[]) => renderTokens(nested);
    switch (token.type) {
      case "space": case "def": case "checkbox": return null;
      case "paragraph": return <p key={index}>{children(token.tokens)}</p>;
      case "heading": {
        const Heading = `h${Math.min(token.depth + 1, 6)}` as "h2" | "h3" | "h4" | "h5" | "h6";
        return <Heading key={index}>{children(token.tokens)}</Heading>;
      }
      case "blockquote": return <blockquote key={index}>{children(token.tokens)}</blockquote>;
      case "strong": return <strong key={index}>{children(token.tokens)}</strong>;
      case "em": return <em key={index}>{children(token.tokens)}</em>;
      case "del": return <del key={index}>{children(token.tokens)}</del>;
      case "codespan": return <code key={index} className="code-inline">{token.text}</code>;
      case "code": return <CodeBlock key={index} text={token.text} language={token.lang} />;
      case "br": return <br key={index} />;
      case "hr": return <hr key={index} />;
      case "link": {
        const href = safeHref(token.href);
        return href ? <a key={index} href={href} target={href.startsWith("#") ? undefined : "_blank"} rel="noopener noreferrer" title={token.title ?? undefined}>{children(token.tokens)}</a>
          : <span key={index}>{children(token.tokens)}</span>;
      }
      case "image": return <span key={index}>[Image: {token.text || "image"}]</span>;
      case "list": {
        const items = token.items.map((item, i) => <li key={i} className={item.task ? "response-task" : undefined}>
          {item.task && <input type="checkbox" checked={Boolean(item.checked)} disabled aria-label={item.checked ? "Completed" : "Not completed"} />}
          {children(item.tokens)}
        </li>);
        return token.ordered ? <ol key={index} start={typeof token.start === "number" ? token.start : undefined}>{items}</ol> : <ul key={index}>{items}</ul>;
      }
      case "table": return <div className="response-table-scroll" key={index}><table>
        <thead><tr>{token.header.map((cell, i) => <th key={i} scope="col" style={{ textAlign: cell.align ?? undefined }}>{children(cell.tokens)}</th>)}</tr></thead>
        <tbody>{token.rows.map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c} style={{ textAlign: cell.align ?? undefined }}>{children(cell.tokens)}</td>)}</tr>)}</tbody>
      </table></div>;
      case "text": return <span key={index}>{token.tokens ? children(token.tokens) : decodeText(token.text)}</span>;
      case "escape": return <span key={index}>{token.text}</span>;
      case "html": return <span key={index}>{token.text}</span>;
      default: return <span key={index}>{raw.raw}</span>;
    }
  });
}

function decodeText(text: string): string {
  const names: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
  return text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (original, entity: string) => {
    if (entity[0] !== "#") return names[entity.toLowerCase()] ?? original;
    const n = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : original;
  });
}

export function MarkdownView({ text }: { text: string }) {
  const tokens = useMemo(() => marked.lexer(text, { gfm: true }), [text]);
  return <div className="code-md response-markdown">{renderTokens(tokens)}</div>;
}
