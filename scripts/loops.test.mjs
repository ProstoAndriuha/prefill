import { test } from 'node:test';
import assert from 'node:assert/strict';
import { learnList } from '../prefill-learn/src/lib/newsletter.mjs';

test('Loops drafts only', async t => {
  const before = process.argv;
  const key = process.env.LOOPS_API_KEY;
  process.env.LOOPS_API_KEY = 'fixture';
  t.after(() => {
    process.argv = before;
    if (key === undefined) delete process.env.LOOPS_API_KEY;
    else process.env.LOOPS_API_KEY = key;
  });
  const writes = [];
  let list = learnList;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url instanceof URL) {
      assert.equal(options.headers, undefined);
      return new Response(`<meta property="og:url" content="${url.href}"><meta property="og:type" content="article"><meta property="og:title" content="A &amp; B"><meta property="og:description" content="&lt;Test&gt;">`);
    }
    const path = new URL(url).pathname;
    assert.equal(options.method, 'POST');
    assert.match(path, /^\/api\/v1\/(transactional-emails|campaigns|email-messages\/draft)$/);
    writes.push(JSON.parse(options.body));
    return Response.json({ id: 'test', mailingListId: list, emailMessageId: 'draft', emailMessageContentRevisionId: 'rev',
      draftEmailMessageId: 'draft', draftEmailMessageContentRevisionId: 'rev' });
  });
  process.argv = ['node', 'loops', 'account'];
  await import('./loops.mjs?account');
  assert.equal(writes.length, 8);
  assert.match(writes[1].lmx, /href="\{data.link\}"/);
  assert.match(writes[7].lmx, /#tour/);
  process.argv = ['node', 'loops', 'learn', '/learn/test/page/'];
  await import('./loops.mjs?learn');
  assert.deepEqual(writes[8], { name: 'Prefill Learn · A & B', mailingListId: learnList });
  assert.match(writes[9].lmx, /&lt;Test&gt;/);
  list = null;
  await assert.rejects(import('./loops.mjs?wrong-list'), /audience/);
  assert.equal(writes.length, 11);
});
