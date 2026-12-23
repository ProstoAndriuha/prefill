import { test } from "node:test";
import assert from "node:assert/strict";
import { formatTestPushNote } from "./pushNote.ts";

test("formatTestPushNote distinguishes no enabled devices from provider rejection", () => {
  assert.match(formatTestPushNote({ sent: 0, attempted: 0, failed: 0, expired: 0 }), /No enabled devices/);
  assert.match(formatTestPushNote({ sent: 0, attempted: 1, failed: 1, expired: 0 }), /push provider rejected/i);
  assert.match(formatTestPushNote({ sent: 0, attempted: 1, failed: 0, expired: 1 }), /expired and was removed/i);
});

test("formatTestPushNote reports full and partial delivery accurately", () => {
  assert.equal(formatTestPushNote({ sent: 1, attempted: 1, failed: 0, expired: 0 }), "Sent to one device.");
  assert.equal(formatTestPushNote({ sent: 2, attempted: 2, failed: 0, expired: 0 }), "Sent to 2 devices.");
  assert.equal(
    formatTestPushNote({ sent: 2, attempted: 5, failed: 2, expired: 1 }),
    "Sent to 2 of 5 devices (2 rejected by push provider, 1 expired and removed).",
  );
  assert.equal(
    formatTestPushNote({ sent: 0, attempted: 2, failed: 1, expired: 1 }),
    "No device received it (1 rejected by push provider, 1 expired and removed).",
  );
});
