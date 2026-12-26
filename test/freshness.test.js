'use strict';

const { mock, test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { COMMIT, envelopeOf, freshnessNotice, localState } = require('../hooks/freshness');
const { commitFile, git, project, tmpDir } = require('./helpers');

// The clock stands still, so the git calls of these tests don't use up the time that one hook run has for git.
mock.method(Date, 'now', () => 0);

test('envelopeOf reads structuredContent, a text block, or plain text', () => {
  const body = { success: true, asOfCommit: 'abc1234' };
  const text = JSON.stringify(body);
  for (const result of [{ structuredContent: body }, { content: [{ type: 'text', text }] }, text]) {
    assert.deepStrictEqual(envelopeOf(result), { asOfCommit: 'abc1234' });
  }
  assert.deepStrictEqual(envelopeOf({ content: [{ type: 'text', text: 'Error: {"success":false}' }] }), { asOfCommit: undefined });
});

test('envelopeOf is null for anything that is not an envelope', () => {
  for (const value of [undefined, null, 5, '', 'not json', {}, { content: [] }, { content: [{ type: 'text', text: 'plain' }] }, { structuredContent: { ok: 1 } }]) {
    assert.strictEqual(envelopeOf(value), null);
  }
});

test('COMMIT accepts hex ids of 7 to 64 characters only', () => {
  for (const good of ['abc1234', 'A'.repeat(64)]) assert.match(good, COMMIT);
  for (const bad of ['abc123', 'a'.repeat(65), 'main', '--upload-pack=x', 'abc1234;ls', '']) assert.doesNotMatch(bad, COMMIT);
});

test('localState reports HEAD and how many commits it is past the indexed commit', () => {
  const root = project();
  const first = git(root, 'rev-parse', 'HEAD');
  const second = commitFile(root, 'a.txt');
  assert.deepStrictEqual(localState(root, first), { head: second, behind: 1 });
  assert.deepStrictEqual(localState(root, second.slice(0, 10)), { head: second, behind: 0 });
  assert.deepStrictEqual(localState(root, 'deadbeefdead'), { head: second, behind: null });
  assert.strictEqual(localState(tmpDir(), 'abc1234'), null);
});

function indexed() {
  const root = tmpDir();
  fs.writeFileSync(path.join(root, 'constellation.json'), '{}');
  return { root, state: { index: { [root]: 'abcdef0' } } };
}

test('freshnessNotice omits the distance when it is unknown', () => {
  const { root, state } = indexed();
  const notice = freshnessNotice(root, state, () => ({ head: 'f'.repeat(40), behind: null }));
  assert.match(notice.text, /`abcdef0`/);
  assert.doesNotMatch(notice.text, /behind/);
});

test('freshnessNotice does not run git without a valid indexed commit', () => {
  const { root } = indexed();
  const probe = () => assert.fail('ran git');
  for (const state of [{}, { index: 5 }, { index: { [root]: {} } }, { index: { [root]: '--upload-pack=x' } }]) {
    assert.strictEqual(freshnessNotice(root, state, probe), null);
  }
  assert.strictEqual(freshnessNotice(tmpDir(), {}, probe), null);
});

test('freshnessNotice is quiet when HEAD is the indexed commit or git fails', () => {
  const { root, state } = indexed();
  assert.strictEqual(freshnessNotice(root, state, () => ({ head: 'abcdef0123', behind: 0 })), null);
  assert.strictEqual(freshnessNotice(root, state, () => null), null);
});

test('a program named git in the project never runs', () => {
  const root = project();
  // Read before the fake programs exist, because this helper does start git in the project.
  const head = git(root, 'rev-parse', 'HEAD');
  const marker = path.join(root, 'ran');
  fs.writeFileSync(path.join(root, 'git'), `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'git.exe'), 'not a program');
  const PATH = process.env.PATH;
  // Windows looks in the working directory by itself; elsewhere a relative entry does the same.
  process.env.PATH = `.${path.delimiter}${PATH}`;
  try {
    assert.strictEqual(localState(root, 'abc1234')?.head, head);
  } finally {
    process.env.PATH = PATH;
  }
  assert.strictEqual(fs.existsSync(marker), false);
});
