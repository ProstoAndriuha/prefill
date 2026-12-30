import assert from "node:assert/strict";
import { test } from "node:test";
import { getSchema, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo, undoDepth } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { findText, replaceText, selectedFindQuery } from "./docs-find.ts";

const schema = getSchema([StarterKit, Node.create({ name: "attachment", group: "block", atom: true })]);
const text = (s: string, mark?: string) => schema.text(s, mark ? [schema.mark(mark)] : []);
const paragraph = (...nodes: ReturnType<typeof text>[]) => schema.node("paragraph", null, nodes);
const doc = schema.node("doc", null, [
  paragraph(text("📎 "), text("Ori", "bold"), text("on"), text(" / ", "italic"), text("ORION", "bold")),
  schema.node("attachment"),
  paragraph(text("Orion.*"), schema.node("hardBreak"), text("Orion")),
]);

test("finds literal phrases across marks without matching across breaks or attachments", () => {
  assert.deepEqual(findText(doc, ""), []);
  assert.deepEqual(findText(doc, "OrionOrion"), []);
  assert.deepEqual(findText(doc, ".*Orion"), []);
  assert.equal(findText(doc, ".*").length, 1);
  assert.deepEqual(findText(doc, "orion / orion"), [{ from: 4, to: 17 }]);
  const hits = findText(doc, "Orion");
  assert.deepEqual(hits.map(({ from, to }) => doc.textBetween(from, to)), ["Orion", "ORION", "Orion", "Orion"]);
});

test("replacing one match changes only that text, including when removing it", () => {
  const state = EditorState.create({ doc });
  const second = findText(doc, "orion")[1];
  const next = state.apply(replaceText(state, [second], ""));
  assert.equal(next.doc.firstChild!.textContent, "📎 Orion / ");
  assert.equal(findText(next.doc, "Orion").length, 3);
  assert.ok(next.doc.lastChild!.eq(doc.lastChild!));
});

test("replace all preserves marks and attachments, and undoes separately from typing", () => {
  let state = EditorState.create({ doc, plugins: [history()] });
  state = state.apply(state.tr.insertText("!", 4));
  const before = state.doc;
  state = state.apply(replaceText(state, findText(before, "orion"), "A&B"));
  assert.ok(state.doc.firstChild!.eq(paragraph(text("📎 !"), text("A&B", "bold"), text(" / ", "italic"), text("A&B", "bold"))));
  assert.ok(state.doc.child(1).eq(doc.child(1)));
  assert.equal(state.doc.lastChild!.textContent, "A&B.*A&B");
  assert.equal(undoDepth(state), 2);
  assert.ok(undo(state, (tr) => (state = state.apply(tr))));
  assert.ok(state.doc.eq(before));
});

test("matchCase filters matches by exact letter casing", () => {
  assert.equal(findText(doc, "Orion", { matchCase: true }).length, 3);
  assert.equal(findText(doc, "ORION", { matchCase: true }).length, 1);
  assert.equal(findText(doc, "orion", { matchCase: true }).length, 0);
  const hits = findText(doc, "ORION", { matchCase: true });
  assert.deepEqual(hits.map(({ from, to }) => doc.textBetween(from, to)), ["ORION"]);
});

test("wholeWord matches only on word boundaries", () => {
  const sample = schema.node("doc", null, [
    paragraph(text("cat, cat. catalog scatter cat_1 (cat) café cafés")),
  ]);
  const hits = findText(sample, "cat", { wholeWord: true });
  assert.deepEqual(
    hits.map(({ from, to }) => sample.textBetween(from, to)),
    ["cat", "cat", "cat"],
  );
  const unicodeHits = findText(sample, "café", { wholeWord: true });
  assert.deepEqual(
    unicodeHits.map(({ from, to }) => sample.textBetween(from, to)),
    ["café"],
  );
  assert.equal(findText(sample, "CAT", { wholeWord: true, matchCase: true }).length, 0);
});

test("selectedFindQuery returns single-line selections and ignores empty or multiline selections", () => {
  const multi = schema.node("doc", null, [
    paragraph(text("hello world")),
    paragraph(text("second line")),
  ]);
  assert.equal(selectedFindQuery(multi, 1, 1), null);
  assert.equal(selectedFindQuery(multi, 1, 6), "hello");
  assert.equal(selectedFindQuery(multi, 1, 18), null);
});
