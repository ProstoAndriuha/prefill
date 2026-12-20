// Drafts only. Review recipients, links and content in Loops before publishing or sending.
import { readFile } from 'node:fs/promises';
import { learnList } from '../prefill-learn/src/lib/newsletter.mjs';

const templates = {
  verify: 'Verify your email for Prefill',
  change: 'Confirm your new email for Prefill',
  notice: 'Important update about your Prefill account',
  welcome: 'Welcome to Prefill',
};

async function post(path, body) {
  if (!process.env.LOOPS_API_KEY) throw new Error('Set LOOPS_API_KEY in the publisher environment.');
  const response = await fetch('https://app.loops.so/api/v1/' + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { Authorization: 'Bearer ' + process.env.LOOPS_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Loops ${path} failed (${response.status}). Check existing drafts before retrying.`);
  return response.json();
}

async function writeDraft(id, expectedRevisionId, subject, lmx) {
  if (!id || !expectedRevisionId) throw new Error('Missing Loops draft revision');
  await post('email-messages/' + encodeURIComponent(id), {
    expectedRevisionId, subject, lmx, fromName: 'Prefill', fromEmail: 'hi', replyToEmail: 'hi@prefill.here',
  });
}

async function account(kind) {
  const lmx = await readFile(new URL('../deploy/loops/' + kind + '.lmx', import.meta.url), 'utf8');
  const draft = await post('transactional-emails', { name: 'Prefill · ' + kind });
  console.log('Created draft', draft.id);
  await writeDraft(draft.draftEmailMessageId, draft.draftEmailMessageContentRevisionId, templates[kind], lmx);
  console.log(`LOOPS_${kind.toUpperCase()}_ID=${draft.id}`);
}

function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('{', '&#123;').replaceAll('}', '&#125;');
}

async function learn(path) {
  const url = new URL(path, 'https://prefill.here');
  if (url.origin !== 'https://prefill.here' || !/^\/learn\/[a-z0-9_/-]+\/$/i.test(url.pathname)
      || url.search || url.hash || url.username || url.password) throw new Error('Expected a published /learn/.../ URL');
  const page = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!page.ok) throw new Error('Learn page unavailable');
  const html = await page.text();
  function meta(key) {
    const value = html.match(new RegExp('<meta property="og:' + key + '" content="([^"]+)"'))?.[1];
    if (!value) throw new Error('Missing page metadata: ' + key);
    return value.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  }
  if (meta('url') !== url.href || meta('type') !== 'article') throw new Error('Expected a canonical Learn article');
  const subject = 'Prefill Learn · ' + meta('title');
  const lmx = `<Paragraph><Strong>${escape(meta('title'))}</Strong></Paragraph>
<Paragraph>${escape(meta('description'))}</Paragraph>
<Button href="${url.href}">Read on Prefill Learn</Button>`;
  if (!learnList) throw new Error('Missing Learn list');
  const draft = await post('campaigns', { name: subject, mailingListId: learnList });
  if (draft.mailingListId !== learnList) throw new Error('Check campaign audience in Loops. Draft left empty.');
  await writeDraft(draft.emailMessageId, draft.emailMessageContentRevisionId, subject, lmx);
  console.log('Review Prefill Learn campaign in Loops:', draft.id);
}

const [command, arg] = process.argv.slice(2);
if (command === 'learn' && arg) await learn(arg);
else if (command === 'account' && Object.hasOwn(templates, arg)) await account(arg);
else if (command === 'account' && !arg) {
  for (const kind of Object.keys(templates)) await account(kind);
} else throw new Error('Usage: node scripts/loops.mjs account [verify|change|notice|welcome] or learn /learn/series/lesson/');
