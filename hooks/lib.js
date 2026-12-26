'use strict';

const fs = require('fs');
const path = require('path');

const PROJECT_FILE = 'constellation.json';
const GIT_ENTRY = '.git';
const STDIN_DEADLINE_MS = 1000;
const STATE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function readStdin(deadlineMs) {
  return new Promise((resolve) => {
    let data = '';
    const finish = () => {
      clearTimeout(timer);
      // An input the host never closes must not keep the process alive.
      process.stdin.destroy();
      resolve(data);
    };
    const timer = setTimeout(finish, deadlineMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

/** Parsed stdin JSON, or {} when stdin is empty, invalid, or does not arrive in time. */
async function readInput() {
  try {
    const parsed = JSON.parse(await readStdin(STDIN_DEADLINE_MS));
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Runs one hook: `handle` gets the parsed input and returns the output object,
 * or null for no output. Any error means no output, and the exit code is
 * always 0, so a broken hook can never block or fail the user's tool call.
 */
function runHook(handle) {
  process.on('uncaughtException', () => process.exit(0));
  process.stdout.on('error', () => process.exit(0));
  readInput()
    .then(handle)
    .then((output) => {
      if (output) process.stdout.write(JSON.stringify(output));
    })
    .catch(() => {});
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Resolves `target` against `cwd` into an absolute, forward-slash path with no `.` or `..` segments. */
function absolute(target, cwd) {
  const full = target.replace(/\\/g, '/');
  const joined = /^([A-Za-z]:)?\//.test(full) ? full : `${cwd.replace(/\\/g, '/')}/${full}`;
  const rootMatch = /^([A-Za-z]:)?\//.exec(joined);
  const root = rootMatch ? rootMatch[0] : '/';
  const segments = [];
  for (const segment of joined.slice(root.length).split('/')) {
    if (segment === '..') segments.pop();
    else if (segment !== '' && segment !== '.') segments.push(segment);
  }
  return root + segments.join('/');
}

/** The nearest directory at or above `start` that holds `name`, or null. */
function findUp(start, name) {
  if (typeof start !== 'string' || start === '') return null;
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, name))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** The nearest directory at or above `cwd` holding a constellation.json, or null. */
function projectRoot(cwd) {
  return findUp(cwd, PROJECT_FILE);
}

/** The nearest directory at or above `cwd` holding a .git entry (directory or file), or null. */
function gitRoot(cwd) {
  return findUp(cwd, GIT_ENTRY);
}

/** True when a directory directly under `cwd` holds a constellation.json, as in a workspace of indexed projects. */
function hasIndexedChild(cwd) {
  try {
    return fs
      .readdirSync(cwd, { withFileTypes: true })
      .some((entry) => entry.isDirectory() && fs.existsSync(path.join(cwd, entry.name, PROJECT_FILE)));
  } catch {
    return false;
  }
}

/** The file holding a session's state, or null without PLUGIN_DATA or a usable session id. */
function stateFile(sessionId) {
  const id = typeof sessionId === 'string' ? sessionId.replace(/[^A-Za-z0-9_-]/g, '') : '';
  const base = process.env.PLUGIN_DATA;
  return base && id ? path.join(base, 'sessions', `${id}.json`) : null;
}

/** The saved state for a session, or {} on any error. */
function loadState(sessionId) {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile(sessionId), 'utf8'));
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The entries of `next` that differ from `prev`, compared at the top level and one level down. */
function changes(prev, next) {
  const patch = {};
  for (const [key, value] of Object.entries(next)) {
    if (value === prev[key]) continue;
    if (isRecord(value) && isRecord(prev[key])) {
      const sub = {};
      for (const [subKey, subValue] of Object.entries(value)) {
        if (subValue !== prev[key][subKey]) sub[subKey] = subValue;
      }
      patch[key] = sub;
    } else {
      patch[key] = value;
    }
  }
  return patch;
}

/**
 * Atomically saves session state and returns whether that worked; never
 * throws. Hooks for one session run as separate processes that can overlap, so
 * only what changed between `prev` (the state the caller loaded) and `next` is
 * merged into the state on disk, re-read just before writing. Two hooks that
 * do this at the same instant can still lose one update.
 */
function saveState(sessionId, next, prev = {}) {
  try {
    const file = stateFile(sessionId);
    if (file === null) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const merged = loadState(sessionId);
    for (const [key, value] of Object.entries(changes(prev, next))) {
      merged[key] = isRecord(value) && isRecord(merged[key]) ? { ...merged[key], ...value } : value;
    }
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(merged));
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

/** Deletes session state files, and temp files left by an interrupted save, older than seven days; never throws. */
function pruneStates() {
  try {
    const dir = path.join(process.env.PLUGIN_DATA, 'sessions');
    const cutoff = Date.now() - STATE_MAX_AGE_MS;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json') && !name.endsWith('.tmp')) continue;
      try {
        const file = path.join(dir, name);
        if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file);
      } catch {
        // Skip files that cannot be inspected.
      }
    }
  } catch {
    // Nothing to prune.
  }
}

module.exports = {
  PROJECT_FILE,
  absolute,
  gitRoot,
  hasIndexedChild,
  isRecord,
  loadState,
  projectRoot,
  pruneStates,
  runHook,
  saveState,
};
