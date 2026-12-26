'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { commitFile, git, project, session, shell, tmpDir } = require('./helpers');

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

/** Paths as a user writes them in a shell line. */
const posix = (file) => file.split(path.sep).join('/');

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
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  for (const command of ['git status', 'git pull', 'ls', 'gh pr list', 'npm test']) assert.strictEqual(call(root, command, env), null, command);
  assert.strictEqual(fs.existsSync(log), false);
  assert.match(call(root, 'gh pr create', env), /a\.js/);
  assert.strictEqual(fs.readFileSync(log, 'utf8').trim().split('\n').length, 3);
});

test('a git that hangs ends in no output', { skip: process.platform === 'win32' }, () => {
  const bin = tmpDir();
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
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
