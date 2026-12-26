'use strict';

const { afterEach, beforeEach, test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const lib = require('../hooks/lib');
const { tmpDir } = require('./helpers');

let data;
beforeEach(() => {
  data = tmpDir();
  process.env.PLUGIN_DATA = data;
});
afterEach(() => {
  delete process.env.PLUGIN_DATA;
});

test('a handler that throws, at once or later, means no output and exit code 0', () => {
  const file = JSON.stringify(path.join(__dirname, '..', 'hooks', 'lib.js'));
  for (const handler of ["() => { throw new Error('x'); }", "async () => { throw new Error('x'); }", "() => { setTimeout(() => { throw new Error('x'); }); }"]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['-e', `require(${file}).runHook(${handler})`], { input: '{}', encoding: 'utf8' });
    assert.deepStrictEqual({ status, stdout, stderr }, { status: 0, stdout: '', stderr: '' }, handler);
  }
});

test('projectRoot and gitRoot find the nearest entry walking up', () => {
  const root = tmpDir();
  const nested = path.join(root, 'a', 'b');
  fs.mkdirSync(nested, { recursive: true });
  for (const [find, name] of [[lib.projectRoot, 'constellation.json'], [lib.gitRoot, '.git']]) {
    assert.strictEqual(find(nested), null);
    fs.writeFileSync(path.join(root, name), '{}');
    assert.strictEqual(find(nested), root);
    fs.writeFileSync(path.join(root, 'a', name), '{}');
    assert.strictEqual(find(nested), path.join(root, 'a'));
    assert.strictEqual(find(undefined), null);
    assert.strictEqual(find(''), null);
  }
});

test('absolute resolves relative, parent and Windows paths', () => {
  assert.strictEqual(lib.absolute('src/../lib', '/work'), '/work/lib');
  assert.strictEqual(lib.absolute('/other/./x', '/work'), '/other/x');
  assert.strictEqual(lib.absolute('..\\x', 'C:\\work\\a'), 'C:/work/x');
});

test('state round trips, and the session id cannot leave the sessions folder', () => {
  assert.strictEqual(lib.saveState('sess/../abc', { count: 2 }), true);
  assert.deepStrictEqual(lib.loadState('sess/../abc'), { count: 2 });
  assert.deepStrictEqual(fs.readdirSync(path.join(data, 'sessions')), ['sessabc.json']);
  assert.deepStrictEqual(lib.loadState('missing'), {});
});

test('without a usable session id or folder nothing is saved and nothing throws', () => {
  assert.strictEqual(lib.saveState('///', { count: 1 }), false);
  assert.strictEqual(lib.saveState(undefined, { count: 1 }), false);
  const file = path.join(data, 'file');
  fs.writeFileSync(file, 'x');
  for (const value of [file, '']) {
    process.env.PLUGIN_DATA = value;
    assert.strictEqual(lib.saveState('abc', { a: 1 }), false);
    assert.deepStrictEqual(lib.loadState('abc'), {});
    lib.pruneStates();
  }
});

test('corrupt state reads as empty', () => {
  fs.mkdirSync(path.join(data, 'sessions'));
  for (const content of ['{broken', '[]', 'null']) {
    fs.writeFileSync(path.join(data, 'sessions', 'abc.json'), content);
    assert.deepStrictEqual(lib.loadState('abc'), {});
  }
});

test("saveState merges only what changed, so overlapping hooks keep each other's writes", () => {
  lib.saveState('abc', { nudges: 1, index: { '/a': 'aaaaaaa' } });
  const first = lib.loadState('abc');
  const second = lib.loadState('abc');
  lib.saveState('abc', { ...second, index: { ...second.index, '/b': 'bbbbbbb' } }, second);
  lib.saveState('abc', { ...first, nudges: 2 }, first);
  assert.deepStrictEqual(lib.loadState('abc'), { nudges: 2, index: { '/a': 'aaaaaaa', '/b': 'bbbbbbb' } });
});

test('pruneStates removes state and leftover temp files older than seven days', () => {
  lib.saveState('new', { a: 1 });
  lib.saveState('old', { a: 1 });
  const sessions = path.join(data, 'sessions');
  fs.writeFileSync(path.join(sessions, 'abc.json.1.2.tmp'), '{}');
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  for (const name of ['old.json', 'abc.json.1.2.tmp']) fs.utimesSync(path.join(sessions, name), eightDaysAgo, eightDaysAgo);
  lib.pruneStates();
  assert.deepStrictEqual(fs.readdirSync(sessions), ['new.json']);
});
