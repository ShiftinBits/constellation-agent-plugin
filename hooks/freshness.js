'use strict';

const { execFileSync } = require('child_process');
const { absolute, isRecord, loadState, projectRoot, saveState } = require('./lib');

/** A commit id as git prints it. Anything else from the server never reaches a git argument. */
const COMMIT = /^[0-9a-f]{7,64}$/i;

const GIT = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.allow=never'];
/** The user waits for this hook, so all git calls of one run share this much time. */
const GIT_BUDGET_MS = 2000;
let gitDeadline;

function fromBody(body) {
  if (!isRecord(body) || typeof body.success !== 'boolean') return null;
  return { asOfCommit: body.asOfCommit };
}

function fromText(text) {
  if (typeof text !== 'string') return null;
  try {
    return fromBody(JSON.parse(text.replace(/^Error:\s*/, '')));
  } catch {
    return null;
  }
}

/**
 * The commit a code_intel result reflects, as `{ asOfCommit }`, read from
 * structuredContent or else from the first text block. Null when neither holds
 * a code_intel result.
 */
function envelopeOf(toolResult) {
  if (typeof toolResult === 'string') return fromText(toolResult);
  if (!isRecord(toolResult)) return null;
  const structured = fromBody(toolResult.structuredContent);
  if (structured !== null) return structured;
  if (!Array.isArray(toolResult.content)) return null;
  const block = toolResult.content.find((item) => isRecord(item) && item.type === 'text');
  return block === undefined ? null : fromText(block.text);
}

/** Output of a git command in `root`. Throws when git fails or the time for this run is used up. */
function git(root, args) {
  if (gitDeadline === undefined) gitDeadline = Date.now() + GIT_BUDGET_MS;
  const timeout = gitDeadline - Date.now();
  if (timeout <= 0) throw new Error('out of time');
  // Not started in the project: Windows would run a git.exe it finds there.
  return execFileSync('git', ['-C', root, ...GIT, ...args], {
    cwd: __dirname,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    timeout,
    // git could ignore the default signal. These commands only read, so there is nothing to clean up.
    killSignal: 'SIGKILL',
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

/**
 * Where HEAD is against `asOfCommit` in the repository at `root`: the full HEAD
 * and how many commits HEAD is past `asOfCommit` (null when the count cannot
 * be taken). Null when git fails.
 */
function localState(root, asOfCommit) {
  try {
    const head = git(root, ['rev-parse', 'HEAD']);
    if (head === '') return null;
    if (head.startsWith(asOfCommit)) return { head, behind: 0 };
    let behind = null;
    try {
      const counted = git(root, ['rev-list', '--count', `${asOfCommit}..HEAD`, '--']);
      if (/^\d+$/.test(counted)) behind = Number(counted);
    } catch {
      // The count stays unknown.
    }
    return { head, behind };
  } catch {
    return null;
  }
}

function warningText(asOfCommit, behind) {
  const count = behind === null || behind === 0 ? '' : ` (${behind} commit${behind === 1 ? '' : 's'} behind)`;
  return `code_intel results reflect \`${asOfCommit.slice(0, 7)}\`${count}, which is not the current HEAD. Treat recently changed files with care.`;
}

/**
 * The freshness notice after a command that moved HEAD as `{ text, state }`, or
 * null.
 * Spawns git only in a project with a known, valid indexed commit, and only
 * warns once per HEAD. The caller saves the state.
 */
function freshnessNotice(cwd, state, probe = localState) {
  const root = projectRoot(cwd);
  if (root === null) return null;
  const asOfCommit = isRecord(state.index) ? state.index[root] : undefined;
  if (typeof asOfCommit !== 'string' || !COMMIT.test(asOfCommit)) return null;

  const local = probe(root, asOfCommit);
  if (local === null || local.head.startsWith(asOfCommit)) return null;
  const warned = isRecord(state.warnedHead) ? state.warnedHead : {};
  if (warned[root] === local.head) return null;
  return { text: warningText(asOfCommit, local.behind), state: { ...state, warnedHead: { ...warned, [root]: local.head } } };
}

/** Remembers the commit the index reflects after a code_intel call, which the freshness notice compares HEAD against. */
function recordIndex(query, input) {
  const profile = input.tool_profile;
  const envelope = envelopeOf(isRecord(profile) ? profile.result : input.tool_result);
  if (envelope === null || typeof envelope.asOfCommit !== 'string' || !COMMIT.test(envelope.asOfCommit)) return;
  // The project that answered is the call's own cwd, which can differ from the session cwd.
  const root = projectRoot(typeof query.cwd === 'string' && query.cwd !== '' ? absolute(query.cwd, input.cwd) : input.cwd);
  if (root === null) return;
  const state = loadState(input.session_id);
  if (isRecord(state.index) && state.index[root] === envelope.asOfCommit) return;
  saveState(input.session_id, { ...state, index: { ...state.index, [root]: envelope.asOfCommit } }, state);
}

module.exports = {
  COMMIT,
  envelopeOf,
  freshnessNotice,
  git,
  localState,
  recordIndex,
};
