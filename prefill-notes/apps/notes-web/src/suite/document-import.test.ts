import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { documentParts } from "./document-import.ts";

test("archive reader accepts required parts and rejects invalid archives", () => {
  const archive = zipSync({ "word/document.xml": strToU8("<document/>"), "ignored.bin": new Uint8Array(100) });
  const parts = documentParts(archive, "docx");
  assert.equal(parts.get("word/document.xml"), "<document/>");
  assert.equal(parts.has("ignored.bin"), false);
  assert.throws(() => documentParts(archive, "odt"), /not a valid ODT/);
  assert.throws(() => documentParts(new Uint8Array([1, 2, 3]), "docx"));
});

test("archive reader rejects oversized declared XML", () => {
  const archive = zipSync({ "content.xml": strToU8("x".repeat(16 * 1024 * 1024 + 1)) });
  assert.throws(() => documentParts(archive, "odt"), /expands beyond/);
});
