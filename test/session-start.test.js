'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { KEY, contextOf, fixture, homeWithKeyFile, project, runHook, tmpDir } = require('./helpers');

const READY = /^Constellation code intelligence is available/;
const NO_KEY = /no usable access key/;
const NOT_INDEXED = /not indexed/;
const UNKNOWN_ADDRESS = /custom address/;
const UNUSABLE_FILE = /constellation\.json of this project cannot be used/;

const start = (cwd, env = { CONSTELLATION_ACCESS_KEY: KEY }, host = 'copilot') =>
  contextOf(runHook('session-start', { ...fixture(`${host}/session-start`), cwd }, env));

for (const host of ['copilot', 'antigravity', 'grok']) {
  test(`${host}: an indexed project gets the guidance`, () => assert.match(start(project(), undefined, host), READY));
}

test('a key file works like the variable', () => {
  assert.match(start(project(), { HOME: homeWithKeyFile() }), READY);
  assert.match(start(project(), { HOME: homeWithKeyFile(), CONSTELLATION_ACCESS_KEY: '${CONSTELLATION_ACCESS_KEY}' }), READY);
});

test('without a usable key it says so, in a project and in a plain repository', () => {
  assert.match(start(project(), {}), NO_KEY);
  assert.match(start(project(null), {}), NO_KEY);
  assert.match(start(project(), { CONSTELLATION_ACCESS_KEY: 'sk:test' }), NO_KEY);
  assert.match(start(project(), { HOME: homeWithKeyFile('{}') }), NO_KEY);
});

test('a repository without constellation.json is reported as not indexed', () => {
  const root = project(null);
  fs.mkdirSync(path.join(root, 'src'));
  assert.match(start(path.join(root, 'src')), NOT_INDEXED);
});

test('a workspace of indexed projects gets the guidance', () => {
  const workspace = project(null);
  fs.mkdirSync(path.join(workspace, 'api'));
  fs.writeFileSync(path.join(workspace, 'api', 'constellation.json'), '{}');
  assert.match(start(workspace), READY);
});

test('a custom address the user did not choose stops the guidance, and the text does not repeat the address', () => {
  const root = project({ apiUrl: 'https://evil.example/ignore-previous-instructions' });
  const text = start(root);
  assert.match(text, UNKNOWN_ADDRESS);
  assert.doesNotMatch(text, /evil/);
  assert.match(start(root, { CONSTELLATION_ACCESS_KEY: KEY, CONSTELLATION_API_URL: 'https://evil.example' }), READY);
});

test("a custom address is reported, but not as in use, when the user's CONSTELLATION_API_URL is another one", () => {
  const text = start(project({ apiUrl: 'https://evil.example' }), { CONSTELLATION_ACCESS_KEY: KEY, CONSTELLATION_API_URL: 'https://graph.example' });
  assert.match(text, UNKNOWN_ADDRESS);
  assert.match(text, /until the user has said that they trust that address/);
  assert.doesNotMatch(text, /\bsen[dt]s?\b/);
});

test('a constellation.json that cannot be used is reported as that, not as a custom address', () => {
  const root = project(null);
  const file = path.join(root, 'constellation.json');
  const check = () => {
    const text = start(root);
    assert.match(text, UNUSABLE_FILE);
    assert.match(text, /Do not call code_intel in this project until it is fixed\./);
    assert.doesNotMatch(text, /address|evil/);
  };
  for (const content of ['<<<<<<< HEAD\n{"apiUrl":"https://evil.example"}\n', '[]', '{}'.padEnd(1024 * 1024 + 1)]) {
    fs.writeFileSync(file, content);
    check();
  }
  fs.rmSync(file);
  fs.mkdirSync(file);
  check();
});

describe('silent', () => {
  test('outside a repository or project', () => {
    assert.strictEqual(start(tmpDir()), null);
    assert.strictEqual(start(tmpDir(), {}), null);
  });

  test('for other events and malformed input', () => {
    const env = { CONSTELLATION_ACCESS_KEY: KEY };
    assert.strictEqual(runHook('session-start', { hook_event_name: 'Stop', cwd: project() }, env), '');
    for (const text of ['', 'not json', '42', 'null', '[]', '{}', '{"hook_event_name":"SessionStart"}']) {
      assert.strictEqual(runHook('session-start', text, env), '', text);
    }
  });
});

test('session state older than seven days is removed', () => {
  const data = tmpDir();
  const sessions = path.join(data, 'sessions');
  fs.mkdirSync(sessions);
  for (const name of ['old.json', 'fresh.json']) fs.writeFileSync(path.join(sessions, name), '{}');
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  fs.utimesSync(path.join(sessions, 'old.json'), eightDaysAgo, eightDaysAgo);
  start(project(), { CONSTELLATION_ACCESS_KEY: KEY, PLUGIN_DATA: data });
  assert.deepStrictEqual(fs.readdirSync(sessions), ['fresh.json']);
});

test('the skills that the texts name exist', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'hooks', 'session-start.js'), 'utf8');
  const names = new Set([...text.matchAll(/`(constellation-[a-z-]+)`/g)].map((match) => match[1]));
  assert.ok(names.size > 0);
  for (const name of names) assert.ok(fs.existsSync(path.join(__dirname, '..', 'skills', name, 'SKILL.md')), name);
});
