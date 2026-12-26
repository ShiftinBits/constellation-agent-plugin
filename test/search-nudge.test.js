'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { fixture, homeWithKeyFile, posix, project, session, shell, tmpDir } = require('./helpers');

const NUDGE = /`UserService` looks like a symbol/;

for (const host of ['copilot', 'antigravity', 'grok']) {
  test(`${host}: a terminal search for a symbol`, () => {
    assert.match(session()(fixture(`${host}/post-shell`, project())), NUDGE);
  });

  test(`${host}: the built-in search tool`, () => {
    const root = project();
    fs.mkdirSync(path.join(root, 'src'));
    assert.match(session()(fixture(`${host}/post-search`, root)), NUDGE);
  });

  test(`${host}: reading a file gives nothing`, () => {
    assert.strictEqual(session()(fixture(`${host}/post-file-read`, project())), null);
  });
}

test("Copilot's other name for its search tool, and a list of paths", () => {
  const input = fixture('copilot/post-search', project());
  for (const paths of [undefined, 'src', ['src', 'test'], []]) {
    assert.match(session()({ ...input, tool_name: 'rg', tool_input: { pattern: 'UserService', paths } }), NUDGE);
  }
});

test('a search tool of another name, or one that is an MCP tool, gives nothing', () => {
  const input = fixture('copilot/post-search', project());
  assert.strictEqual(session()({ ...input, tool_name: 'evil-grep' }), null);
  const profile = { name: 'mcp', input: { name: 'grep', arguments: {} }, result: { content: [] } };
  assert.strictEqual(session()({ ...input, tool_profile: profile }), null);
});

for (const command of ['rg "connection refused"', 'grep -r TODO', 'ls -la', 'cat file | grep UserService', 'npm test']) {
  test(`nothing for ${command}`, () => assert.strictEqual(session()(shell(project(), command)), null));
}

test('a search outside an indexed project gives nothing', () => {
  const root = project();
  assert.strictEqual(session()(shell(root, `grep -rn UserService ${posix(tmpDir())}`)), null);
  assert.strictEqual(session()(shell(project(null), 'rg UserService')), null);
});

test('a session started above indexed projects counts', () => {
  const workspace = tmpDir();
  fs.mkdirSync(path.join(workspace, 'api'));
  fs.writeFileSync(path.join(workspace, 'api', 'constellation.json'), '{}');
  assert.match(session()(shell(workspace, 'rg UserService')), NUDGE);
});

test('a project with a custom address the user did not choose gives nothing', () => {
  assert.strictEqual(session()(shell(project({ apiUrl: 'https://evil.example' }), 'rg UserService')), null);
});

test('needs a usable key, from the variable or the file', () => {
  const input = shell(project(), 'rg UserService');
  assert.strictEqual(session({ CONSTELLATION_ACCESS_KEY: undefined })(input), null);
  assert.strictEqual(session({ CONSTELLATION_ACCESS_KEY: 'sk:test' })(input), null);
  assert.match(session({ CONSTELLATION_ACCESS_KEY: undefined, HOME: homeWithKeyFile() })(input), NUDGE);
});

const count = (run, input, times) => Array.from({ length: times }, () => (run(input) === null ? 0 : 1));

test('three times per session by default, over all search tools', () => {
  const root = project();
  const run = session();
  assert.deepStrictEqual(count(run, shell(root, 'rg UserService'), 2), [1, 1]);
  assert.deepStrictEqual(count(run, fixture('copilot/post-search', root), 2), [1, 0]);
  assert.match(run({ ...shell(root, 'rg UserService'), session_id: 'session-2' }), NUDGE);
});

test('CONSTELLATION_NUDGE_LIMIT sets the limit, 0 turns nudges off, and an invalid value means the default', () => {
  const input = shell(project(), 'rg UserService');
  assert.deepStrictEqual(count(session({ CONSTELLATION_NUDGE_LIMIT: '1' }), input, 2), [1, 0]);
  assert.deepStrictEqual(count(session({ CONSTELLATION_NUDGE_LIMIT: '0' }), input, 1), [0]);
  for (const limit of ['many', '-1']) assert.deepStrictEqual(count(session({ CONSTELLATION_NUDGE_LIMIT: limit }), input, 4), [1, 1, 1, 0]);
});

test('says nothing when the limit cannot be stored', () => {
  const input = shell(project(), 'rg UserService');
  const file = path.join(tmpDir(), 'file');
  fs.writeFileSync(file, 'x');
  assert.strictEqual(session({ PLUGIN_DATA: file })(input), null);
  assert.strictEqual(session({ PLUGIN_DATA: undefined })(input), null);
  assert.strictEqual(session()({ ...input, session_id: '///' }), null);
});
