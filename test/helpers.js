'use strict';

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** An obvious dummy. */
const KEY = 'ak:00000000000000000000000000000000';
const KEY_FILE = JSON.stringify({ version: 1, accessKey: KEY });

const created = [];
process.on('exit', () => {
  for (const dir of created) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

/** A new temporary directory, removed when the test process ends. */
function tmpDir() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-plugin-test-')));
  created.push(dir);
  return dir;
}

/** A path as a user writes it in a shell line, where a backslash would be an escape. */
const posix = (file) => file.split(path.sep).join('/');

/** A recorded-style hook input, `<host>/<name>`, for a project at `root`. */
function fixture(name, root = '/work/project') {
  const text = fs.readFileSync(path.join(__dirname, 'fixtures', `${name}.json`), 'utf8');
  return JSON.parse(text, (key, value) => (typeof value === 'string' ? value.replaceAll('/work/project', root) : value));
}

/** A home directory whose key file holds `content`. */
function homeWithKeyFile(content = KEY_FILE, mode = 0o600) {
  const home = tmpDir();
  fs.mkdirSync(path.join(home, '.constellation'), { mode: 0o700 });
  const file = path.join(home, '.constellation', 'credentials.json');
  fs.writeFileSync(file, content);
  fs.chmodSync(file, mode);
  return home;
}

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

let emptyRepository;

/** A git repository with one commit whose constellation.json holds `config`; null leaves the file out. */
function project(config = { projectId: 'proj:test' }) {
  if (emptyRepository === undefined) {
    emptyRepository = tmpDir();
    git(emptyRepository, 'init', '-q', '-b', 'main', '--template=');
  }
  const root = tmpDir();
  // Copying is much faster than `git init`.
  fs.cpSync(emptyRepository, root, { recursive: true });
  if (config !== null) fs.writeFileSync(path.join(root, 'constellation.json'), JSON.stringify(config));
  fs.writeFileSync(path.join(root, 'README.md'), 'x');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'first');
  return root;
}

function commitFile(root, file) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), 'x');
  git(root, 'add', file);
  git(root, 'commit', '-q', '-m', file);
  return git(root, 'rev-parse', 'HEAD');
}

/** The environment a hook gets: no Constellation settings and an empty home, unless `extra` sets them. */
function hookEnv(extra = {}) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('CONSTELLATION_')) delete env[name];
  const home = extra.HOME ?? tmpDir();
  Object.assign(env, { PLUGIN_DATA: tmpDir() }, extra, { HOME: home, USERPROFILE: home });
  for (const [name, value] of Object.entries(env)) if (value === undefined) delete env[name];
  return env;
}

/** Runs hooks/<name>.js as a host does and returns its stdout. Fails on a non-zero exit, on stderr output, or when the key is printed. */
function runHook(name, input, env = {}) {
  const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'hooks', `${name}.js`)], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    env: hookEnv(env),
    encoding: 'utf8',
    timeout: 15000,
  });
  if (result.status !== 0 || result.stderr !== '') throw new Error(`exit ${result.status}: ${result.stderr}`);
  if (result.stdout.includes(KEY)) throw new Error('the hook printed the access key');
  return result.stdout;
}

/** The additional_context a hook returned, or null when it returned nothing. Fails on any other output. */
function contextOf(stdout) {
  if (stdout === '') return null;
  const { additional_context: context, ...rest } = JSON.parse(stdout);
  if (typeof context !== 'string' || context === '' || Object.keys(rest).length > 0) throw new Error(`unexpected output: ${stdout}`);
  return context;
}

/** One session: post-tool-use calls that share a data directory. */
function session(env = {}) {
  const shared = { CONSTELLATION_ACCESS_KEY: KEY, PLUGIN_DATA: tmpDir(), ...env };
  return (input) => contextOf(runHook('post-tool-use', input, shared));
}

/** The finished terminal call of `host`, with another command. */
function shell(root, command, host = 'copilot') {
  const input = fixture(`${host}/post-shell`, root);
  if (host === 'antigravity') input.tool_input.CommandLine = command;
  else input.tool_input.command = input.tool_profile.input.command = command;
  return input;
}

module.exports = { KEY, KEY_FILE, commitFile, contextOf, fixture, git, homeWithKeyFile, hookEnv, posix, project, runHook, session, shell, tmpDir };
