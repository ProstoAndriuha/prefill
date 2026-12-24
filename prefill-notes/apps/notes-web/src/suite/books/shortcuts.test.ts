import assert from "node:assert/strict";
import test from "node:test";
import { resolveReaderShortcut, type ReaderShortcutEvent, type ReaderShortcutState } from "./shortcuts.ts";

function keyEvent(key: string, mods: Partial<ReaderShortcutEvent> = {}): ReaderShortcutEvent {
  return {
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  };
}

const baseState: ReaderShortcutState = {
  inEditable: false,
  tool: "Select",
  hasGrouped: false,
  hasSelection: true,
  rtl: false,
};

test("unmodified H and N create highlight and note when text is selected", () => {
  assert.deepEqual(resolveReaderShortcut(keyEvent("h"), baseState), {
    type: "highlight",
    withNote: false,
    preventDefault: true,
  });
  assert.deepEqual(resolveReaderShortcut(keyEvent("n"), baseState), {
    type: "highlight",
    withNote: true,
    preventDefault: true,
  });
});

test("modified H and N combinations do not annotate or cancel browser shortcuts", () => {
  const modifiers: Array<Partial<ReaderShortcutEvent>> = [
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { shiftKey: true },
    { ctrlKey: true, shiftKey: true },
  ];
  for (const key of ["h", "H", "n", "N"]) {
    for (const mods of modifiers) {
      assert.equal(resolveReaderShortcut(keyEvent(key, mods), baseState), null);
    }
  }
});

test("Find, Undo, and Redo shortcuts continue to work with modifiers", () => {
  assert.deepEqual(resolveReaderShortcut(keyEvent("f", { ctrlKey: true }), baseState), {
    type: "find",
    preventDefault: true,
  });
  assert.deepEqual(resolveReaderShortcut(keyEvent("f", { metaKey: true }), baseState), {
    type: "find",
    preventDefault: true,
  });
  assert.deepEqual(resolveReaderShortcut(keyEvent("z", { ctrlKey: true }), baseState), {
    type: "history",
    redo: false,
    preventDefault: true,
  });
  assert.deepEqual(resolveReaderShortcut(keyEvent("Z", { metaKey: true, shiftKey: true }), baseState), {
    type: "history",
    redo: true,
    preventDefault: true,
  });
});

test("typing in an editable field never annotates the book", () => {
  const editable = { ...baseState, inEditable: true };
  assert.equal(resolveReaderShortcut(keyEvent("h"), editable), null);
  assert.equal(resolveReaderShortcut(keyEvent("n"), editable), null);
  assert.equal(resolveReaderShortcut(keyEvent("f", { ctrlKey: true }), editable), null);
  assert.deepEqual(resolveReaderShortcut(keyEvent("Escape"), editable), {
    type: "close",
    preventDefault: false,
  });
});

test("H and N do nothing when no text is selected", () => {
  const noSel = { ...baseState, hasSelection: false };
  assert.equal(resolveReaderShortcut(keyEvent("h"), noSel), null);
  assert.equal(resolveReaderShortcut(keyEvent("n"), noSel), null);
});
