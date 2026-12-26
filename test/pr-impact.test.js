'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { commitFile, git, posix, project, session, shell, tmpDir } = require('./helpers');

/** An indexed git repository on a feature branch that changes `files` against main. */
function repo(files = ['src/a.js', 'src/b.js']) {
  const root = project();
  git(root, 'checkout', '-q', '-b', 'feature');
  for (const file of files) commitFile(root, file);
  return root;
}

/** The section the hook suggests after `command`, or null. */
function call(root, command, env = {}) {
  return session({ CONSTELLATION_PR_IMPACT: 'inform', ...env })(shell(root, command));
}

test('inform mode gives a ready-to-paste Impact section listing the changed files', () => {
  const text = call(repo(), 'gh pr create --title T');
  assert.match(text, /^## Impact$/m);
  assert.match(text, /- `src\/a\.js`/);
  assert.match(text, /- `src\/b\.js`/);
  assert.match(text, /api\.getDependents/);
  assert.match(text, /gh pr edit/);
});

test('the file list is capped at 50 with a count of the rest', () => {
  const root = repo(['a.js']);
  for (let i = 0; i < 52; i++) fs.writeFileSync(path.join(root, `f${i}.js`), 'x');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'many');
  const text = call(root, 'gh pr create');
  assert.match(text, /- \+3 more/);
  assert.strictEqual(text.match(/^- `/gm).length, 50);
});

/** Commits a file by name only, without creating it, because not every file system accepts every name. */
function commitName(root, name) {
  git(root, 'update-index', '--add', '--cacheinfo', `100644,${git(root, 'rev-parse', 'HEAD:README.md')},${name}`);
  git(root, 'commit', '-q', '-m', 'name');
}

/** The lines of the file list in a section. */
const listOf = (text) => text.split('Changed files:\n')[1].split('\n');
const leftOut = (count) => `- ${count} not listed, because the name is too long or has special characters`;

const windows = process.platform === 'win32';
for (const [kind, name, skip] of [
  ['a backtick', 'a`b.js'],
  // Git for Windows refuses these two.
  ['a line break', 'a\n\nb.js', windows],
  ['an escape character', 'a\x1bb.js', windows],
  ['a C1 control character', 'a\u0085b.js'],
  ['a format character', 'a\u202eb.js'],
  ['a zero-width character', 'a\u200bb.js'],
  ['an invisible variation selector', 'a\u{E0100}b.js'],
  ['a line separator', 'a\u2028b.js'],
  ['a paragraph separator', 'a\u2029b.js'],
  ['more than 200 characters', 'a'.repeat(201)],
]) {
  test(`a file name with ${kind} is counted, not listed`, { skip }, () => {
    const root = repo(['src/a.js']);
    commitName(root, name);
    assert.deepStrictEqual(listOf(call(root, 'gh pr create')), ['- `src/a.js`', leftOut(1)]);
  });
}

test('a file name of exactly 200 characters is listed', () => {
  const root = repo(['src/a.js']);
  commitName(root, 'b'.repeat(200));
  assert.deepStrictEqual(listOf(call(root, 'gh pr create')), [`- \`${'b'.repeat(200)}\``, '- `src/a.js`']);
});

test('when no file name can be listed, only their number is given', () => {
  const root = repo([]);
  commitName(root, 'a`b.js');
  commitName(root, 'c`d.js');
  assert.deepStrictEqual(listOf(call(root, 'gh pr create')), [leftOut(2)]);
});

test('names that are not listed do not count toward the rest of a long list', () => {
  const root = repo([]);
  for (let i = 0; i < 52; i++) fs.writeFileSync(path.join(root, `f${i}.js`), 'x');
  git(root, 'add', '.');
  commitName(root, 'a`b.js');
  const list = listOf(call(root, 'gh pr create'));
  assert.strictEqual(list.length, 52);
  assert.deepStrictEqual(list.slice(50), ['- +2 more', leftOut(1)]);
});

/**
 * A clone of a bare origin whose default branch is trunk, on a feature branch
 * cut from origin/trunk after upstream.js landed there. The local trunk is
 * left behind at the first commit, so diffing against it would list upstream.js.
 */
function cloneOfOrigin() {
  const origin = tmpDir();
  git(origin, 'init', '-q', '--bare', '-b', 'trunk');
  const root = project();
  git(root, 'branch', '-m', 'trunk');
  git(root, 'remote', 'add', 'origin', origin);
  commitFile(root, 'upstream.js');
  git(root, 'push', '-q', 'origin', 'trunk');
  git(root, 'remote', 'set-head', 'origin', 'trunk');
  git(root, 'checkout', '-q', '-b', 'feature', 'origin/trunk');
  git(root, 'branch', '-q', '-f', 'trunk', 'trunk~1');
  commitFile(root, 'a.js');
  return root;
}

for (const command of ['gh pr create', 'gh pr create --base trunk']) {
  test(`${command} compares with the base branch as origin has it`, () => {
    const text = call(cloneOfOrigin(), command);
    assert.match(text, /- `a\.js`/);
    assert.doesNotMatch(text, /upstream\.js/);
  });
}

test('--base picks another comparison branch', () => {
  const root = repo();
  git(root, 'branch', 'develop', 'HEAD~1');
  const text = call(root, 'gh pr create --base develop');
  assert.match(text, /src\/b\.js/);
  assert.doesNotMatch(text, /src\/a\.js/);
});

test("in a monorepo only the project's files are listed, relative to its root", () => {
  const root = project(null);
  git(root, 'checkout', '-q', '-b', 'feature');
  for (const file of ['packages/api/constellation.json', 'packages/api/src/user.ts', 'packages/web/src/page.ts']) commitFile(root, file);
  const text = call(path.join(root, 'packages', 'api'), 'gh pr create');
  assert.match(text, /^- `src\/user\.ts`$/m);
  assert.doesNotMatch(text, /packages\/|page\.ts/);
});

test('a renamed file lists both paths, and a non-ASCII path is listed as written', () => {
  const root = repo(['old.js']);
  git(root, 'checkout', '-q', 'main');
  git(root, 'merge', '-q', '--ff-only', 'feature');
  git(root, 'checkout', '-q', '-b', 'rename');
  git(root, 'mv', 'old.js', 'new.js');
  commitFile(root, 'src/文件.js');
  const text = call(root, 'gh pr create');
  for (const file of ['old.js', 'new.js', 'src/文件.js']) assert.ok(text.includes(`\n- \`${file}\``), file);
});

test('commands around gh pr create are followed', () => {
  const root = repo();
  assert.match(call(root, 'git push -u origin HEAD && gh pr create --fill'), /src\/a\.js/);
  assert.match(call(path.dirname(root), `cd ${posix(root)} && gh pr create`), /src\/a\.js/);
});

test('off by default, with any other value, and without a key', () => {
  const root = repo();
  assert.strictEqual(call(root, 'gh pr create', { CONSTELLATION_PR_IMPACT: undefined }), null);
  assert.strictEqual(call(root, 'gh pr create', { CONSTELLATION_PR_IMPACT: 'off' }), null);
  assert.strictEqual(call(root, 'gh pr create', { CONSTELLATION_ACCESS_KEY: undefined }), null);
});

test('git runs three times for gh pr create, and not at all for unrelated commands', { skip: process.platform === 'win32' }, () => {
  const root = repo();
  const bin = tmpDir();
  const log = path.join(bin, 'calls');
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "$@" >> "${log}"\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
  // The first start of a new program can be slow, and the hook gives git little time.
  execFileSync(path.join(bin, 'git'), ['--version']);
  fs.rmSync(log);
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  for (const command of ['git status', 'git pull', 'ls', 'gh pr list', 'npm test']) assert.strictEqual(call(root, command, env), null, command);
  assert.strictEqual(fs.existsSync(log), false);
  assert.match(call(root, 'gh pr create', env), /a\.js/);
  assert.strictEqual(fs.readFileSync(log, 'utf8').trim().split('\n').length, 3);
});

test('a git that hangs and ignores the request to stop ends in no output', { skip: process.platform === 'win32' }, () => {
  const bin = tmpDir();
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\ntrap "" TERM\nexec sleep 30\n', { mode: 0o755 });
  const started = Date.now();
  assert.strictEqual(call(repo(), 'gh pr create', { PATH: `${bin}${path.delimiter}${process.env.PATH}` }), null);
  assert.ok(Date.now() - started < 8000);
});

test('an Impact heading in the body gives nothing', () => {
  const root = repo();
  fs.writeFileSync(path.join(root, 'body.md'), 'Summary\n\n### Impact\n\nStuff\n');
  assert.strictEqual(call(root, 'gh pr create --body "Summary\n\n## Impact\n\nNone"'), null);
  assert.strictEqual(call(root, `gh pr create --body-file ${posix(root)}/body.md`), null);
  assert.strictEqual(call(root, 'gh pr create -F body.md'), null);
});

test('a body without the heading, or one that cannot be read, still gets the section', () => {
  const root = repo();
  for (const flags of ['--body "Mentions Impact in prose"', '--body "#### Impact"', '--body-file missing.md', '--body-file -', '--body-file .']) {
    assert.match(call(root, `gh pr create ${flags}`), /## Impact/, flags);
  }
});

test('a named pipe as the body file is not read', { skip: process.platform === 'win32' }, () => {
  const root = repo();
  execFileSync('mkfifo', [path.join(root, 'pipe')]);
  assert.match(call(root, 'gh pr create --body-file pipe'), /## Impact/);
});

test('once per project and branch in a session', () => {
  const env = { PLUGIN_DATA: tmpDir() };
  const root = repo();
  assert.match(call(root, 'gh pr create', env), /## Impact/);
  assert.strictEqual(call(root, 'gh pr create', env), null);
  assert.match(call(repo(), 'gh pr create', env), /## Impact/);
});

test('nothing on a detached HEAD, without changes, without an index, or when git fails', () => {
  const root = repo();
  assert.strictEqual(call(root, 'gh pr create --base nope'), null);
  assert.strictEqual(call(root, 'gh pr create --base=--output=x'), null);
  git(root, 'checkout', '-q', '--detach');
  assert.strictEqual(call(root, 'gh pr create'), null);
  git(root, 'checkout', '-q', 'main');
  assert.strictEqual(call(root, 'gh pr create'), null);
  git(root, 'checkout', '-q', 'feature');
  fs.unlinkSync(path.join(root, 'constellation.json'));
  assert.strictEqual(call(root, 'gh pr create'), null);
});
