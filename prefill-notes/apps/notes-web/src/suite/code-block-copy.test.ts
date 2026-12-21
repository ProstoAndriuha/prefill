import assert from "node:assert/strict";
import { test } from "node:test";
import StarterKit from "@tiptap/starter-kit";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import type { JSONContent } from "@tiptap/core";
import { CodeBlockCopy, copyCodeText, extractCodeBlockText, isCopyableCode } from "./code-block-copy.ts";
import { docxBlob } from "./docx.ts";

test("isCopyableCode hides action on empty or whitespace-only blocks", () => {
  assert.equal(isCopyableCode(""), false);
  assert.equal(isCopyableCode("   \n\t\n  "), false);
  assert.equal(isCopyableCode("echo hi"), true);
});

test("extractCodeBlockText preserves indentation, blank lines, and HTML-like characters verbatim", () => {
  const block: JSONContent = {
    type: "codeBlock",
    content: [
      {
        type: "text",
        text: "  if (a < b && c > d) {\n\n    return \"<tag>&amp;\";\n  }",
      },
    ],
  };
  assert.equal(
    extractCodeBlockText(block),
    "  if (a < b && c > d) {\n\n    return \"<tag>&amp;\";\n  }",
  );
});

test("adjacent code blocks extract independently without bleeding into each other", () => {
  const first: JSONContent = {
    type: "codeBlock",
    content: [{ type: "text", text: "curl -s https://example.com?a=1&b=2" }],
  };
  const second: JSONContent = {
    type: "codeBlock",
    content: [{ type: "text", text: "  indented()\n\n  done()" }],
  };
  assert.equal(extractCodeBlockText(first), "curl -s https://example.com?a=1&b=2");
  assert.equal(extractCodeBlockText(second), "  indented()\n\n  done()");
});

test("copyCodeText confirms success and handles clipboard denial or absence", async () => {
  let written = "";
  const ok = await copyCodeText("  a < b && c", async (v) => {
    written = v;
  });
  assert.deepEqual(ok, { ok: true });
  assert.equal(written, "  a < b && c");

  const denied = await copyCodeText("secret", async () => {
    throw new Error("NotAllowedError");
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, "Copy failed");
});

test("saved document, Markdown export, and DOCX export stay free of copy controls", async () => {
  const doc: JSONContent = {
    type: "doc",
    content: [
      { type: "codeBlock", content: [{ type: "text", text: "const x = a < b && c;\n\nconsole.log(x);" }] },
      { type: "codeBlock", content: [{ type: "text", text: "  echo ok" }] },
    ],
  };
  const manager = new MarkdownManager({ extensions: [StarterKit, Markdown, CodeBlockCopy] });
  const md = manager.serialize(doc);
  assert.ok(md.includes("const x = a < b && c;"));
  assert.ok(md.includes("  echo ok"));
  assert.equal(md.includes("Copy code"), false);
  assert.equal(md.includes("Copied"), false);

  const blob = docxBlob("Code test", doc);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const raw = new TextDecoder().decode(bytes);
  assert.equal(raw.includes("Copy code"), false);
});
