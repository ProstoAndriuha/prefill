import { Extension, type JSONContent } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";

export type CopyResult = { ok: true } | { ok: false; reason: string };

/** True when a code block contains at least one non-whitespace character worth copying. */
export function isCopyableCode(text: string): boolean {
  return text.trim().length > 0;
}

/** Extract verbatim plain text from a ProseMirror node or TipTap JSON codeBlock node. */
export function extractCodeBlockText(node: { textContent?: string } | JSONContent): string {
  if ("textContent" in node && typeof node.textContent === "string") {
    return node.textContent;
  }
  const json = node as JSONContent;
  if (typeof json.text === "string") return json.text;
  if (!Array.isArray(json.content)) return "";
  return json.content.map((child) => extractCodeBlockText(child)).join("");
}

/** Copy plain text to the clipboard, returning a structured result instead of throwing on denial. */
export async function copyCodeText(
  text: string,
  writeText?: (value: string) => Promise<void>,
): Promise<CopyResult> {
  const writer =
    writeText ??
    (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function"
      ? (v: string) => navigator.clipboard.writeText(v)
      : null);
  if (!writer) {
    return { ok: false, reason: "Clipboard unavailable" };
  }
  try {
    await writer(text);
    return { ok: true };
  } catch {
    return { ok: false, reason: "Copy failed" };
  }
}

function createCodeBlockNodeView(initialNode: PMNode): NodeView {
  let currentNode = initialNode;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const dom = document.createElement("div");
  dom.className = "doc-code-block";

  const bar = document.createElement("div");
  bar.className = "doc-code-block__bar";
  bar.setAttribute("contenteditable", "false");

  const button = document.createElement("button");
  button.type = "button";
  button.className = "doc-code-block__copy";
  button.textContent = "Copy code";
  button.setAttribute("aria-label", "Copy code");

  const live = document.createElement("span");
  live.className = "sr-only";
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");

  bar.append(button, live);

  const pre = document.createElement("pre");
  const code = document.createElement("code");
  pre.append(code);
  dom.append(bar, pre);

  const sync = (node: PMNode) => {
    const lang = typeof node.attrs?.language === "string" ? node.attrs.language.trim() : "";
    code.className = lang ? `language-${lang}` : "";
    const copyable = isCopyableCode(node.textContent);
    bar.hidden = !copyable;
    button.disabled = !copyable;
  };

  const resetLabel = () => {
    button.textContent = "Copy code";
    button.dataset.state = "";
    live.textContent = "";
    timer = null;
  };

  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const text = extractCodeBlockText(currentNode);
    if (!isCopyableCode(text)) return;
    if (timer) clearTimeout(timer);
    void copyCodeText(text).then((res) => {
      if (res.ok) {
        button.textContent = "Copied";
        button.dataset.state = "copied";
        live.textContent = "Code copied to clipboard";
      } else {
        button.textContent = res.reason;
        button.dataset.state = "error";
        live.textContent = `${res.reason}. Select and copy manually.`;
      }
      timer = setTimeout(resetLabel, 2000);
    });
  });

  sync(currentNode);

  return {
    dom,
    contentDOM: code,
    update(updatedNode) {
      if (updatedNode.type !== currentNode.type) return false;
      currentNode = updatedNode;
      sync(currentNode);
      return true;
    },
    stopEvent(event) {
      return event.target instanceof globalThis.Node && bar.contains(event.target);
    },
    ignoreMutation(mutation) {
      if (mutation.type === "selection") return false;
      return bar.contains(mutation.target);
    },
    destroy() {
      if (timer) clearTimeout(timer);
    },
  };
}

/**
 * Adds a keyboard- and touch-accessible "Copy code" control to every nonempty code block
 * via a ProseMirror NodeView, keeping the control completely out of the document model and exports.
 */
export const CodeBlockCopy = Extension.create({
  name: "codeBlockCopy",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("codeBlockCopy"),
        props: {
          nodeViews: {
            codeBlock(node) {
              return createCodeBlockNodeView(node);
            },
          },
        },
      }),
    ];
  },
});
