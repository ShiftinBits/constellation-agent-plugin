'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { commitFile, fixture, git, project, session, shell } = require('./helpers');

const STALE = /which is not the current HEAD/;

/** A code_intel call of `host` whose result reflects `commit`. */
function codeIntel(root, commit, host = 'copilot') {
  const placeholder = '0123456789abcdef0123456789abcdef01234567';
  return JSON.parse(JSON.stringify(fixture(`${host}/post-code-intel`, root)).replaceAll(placeholder, commit));
}

for (const host of ['copilot', 'antigravity', 'grok']) {
  test(`${host}: once per HEAD, after a git command that moves it`, () => {
    const root = project();
    const run = session();
    assert.strictEqual(run(codeIntel(root, git(root, 'rev-parse', 'HEAD'), host)), null);
    assert.strictEqual(run(shell(root, 'git commit -m x', host)), null);
    commitFile(root, 'a.txt');
    const text = run(shell(root, 'git commit -m x', host));
    assert.match(text, STALE);
    assert.match(text, /\(1 commit behind\)/);
    assert.strictEqual(run(shell(root, 'git pull', host)), null);
    commitFile(root, 'b.txt');
    assert.match(run(shell(root, 'git pull', host)), /\(2 commits behind\)/);
  });
}

test("Antigravity's eager form of the tool name is recorded too", () => {
  const root = project();
  const run = session();
  const { tool_input, ...input } = codeIntel(root, 'abcdef0', 'antigravity');
  run({ ...input, tool_name: 'mcp_constellation_constellation_code_intel', tool_input: tool_input.Arguments });
  assert.match(run(shell(root, 'git pull', 'antigravity')), STALE);
});

test('nothing for other commands, or while the indexed commit is unknown', () => {
  const root = project();
  const run = session();
  assert.strictEqual(run(shell(root, 'git pull')), null);
  run(codeIntel(root, 'abcdef0'));
  for (const command of ['git status', 'git log', 'ls', 'npm run commit']) assert.strictEqual(run(shell(root, command)), null, command);
  assert.match(run(shell(root, 'git pull')), STALE);
});

test('an unusable commit from the server is not stored', () => {
  const root = project();
  const run = session();
  run(codeIntel(root, '--upload-pack=x'));
  assert.strictEqual(run(shell(root, 'git pull')), null);
});

test('comes together with a nudge in one output', () => {
  const root = project();
  const run = session();
  run(codeIntel(root, 'abcdef0'));
  const text = run(shell(root, 'rg UserService; git pull'));
  assert.match(text, STALE);
  assert.match(text, /looks like a symbol/);
});
