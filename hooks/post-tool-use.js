'use strict';

const { addressIsTrusted, hasAccessKey } = require('./access');
const { bashSearch, ghPrCreate, movesHead, symbolOf } = require('./classify');
const { absolute, hasIndexedChild, loadState, projectRoot, runHook, saveState } = require('./lib');
const { anyCodeIntelCall, builtInSearch, shellCommand } = require('./tools');

const DEFAULT_NUDGE_LIMIT = 3;

/** The per-session nudge limit from CONSTELLATION_NUDGE_LIMIT: a non-negative integer, else the default. */
function nudgeLimit(env = process.env) {
  const raw = (env.CONSTELLATION_NUDGE_LIMIT || '').trim();
  return /^\d+$/.test(raw) ? Number(raw) : DEFAULT_NUDGE_LIMIT;
}

function nudgeText(symbol) {
  return `\`${symbol}\` looks like a symbol. code_intel api.searchSymbols / traceSymbolUsage finds its definition and every usage across files, including ones text search misses. Use text search for literal strings, config values, and logs.`;
}

/** The nudge for a text search and the session state it leaves, or null when none applies. */
function nudgeFor(search, cwd, state) {
  const symbol = search === null ? null : symbolOf(search.pattern);
  if (symbol === null) return null;
  // `cwd` is the session's, not the command's, so a session started above indexed projects counts too.
  const target = absolute(search.path === undefined ? '.' : search.path, cwd);
  if (projectRoot(target) === null && !hasIndexedChild(target)) return null;
  if (!addressIsTrusted(target)) return null;
  const sent = Number.isInteger(state.nudges) ? state.nudges : 0;
  if (sent >= nudgeLimit()) return null;
  return { text: nudgeText(symbol), state: { ...state, nudges: sent + 1 } };
}

/**
 * Every tool call runs this hook, so whatever can be ruled out from the input
 * alone is ruled out before any file is read, and the modules that start git
 * are loaded only for the commands that need them.
 */
function handle(input) {
  if (input.hook_event_name !== 'PostToolUse' || typeof input.cwd !== 'string' || input.cwd === '') return null;

  const query = anyCodeIntelCall(input);
  if (query !== null) {
    require('./freshness').recordIndex(query, input);
    return null;
  }

  const command = shellCommand(input);
  const search = command === null ? builtInSearch(input) : bashSearch(command);
  const movedHead = command !== null && movesHead(command);
  const opensPr = command !== null && process.env.CONSTELLATION_PR_IMPACT === 'inform' && ghPrCreate(command) !== null;
  if (search === null && !movedHead && !opensPr) return null;
  if (!hasAccessKey()) return null;

  const before = loadState(input.session_id);
  let state = before;
  const texts = [];
  for (const note of [
    (current) => (movedHead ? require('./freshness').freshnessNotice(input.cwd, current) : null),
    (current) => nudgeFor(search, input.cwd, current),
    (current) => (opensPr ? require('./pr-impact').prImpactFor(command, input, current) : null),
  ]) {
    const result = note(state);
    if (result === null) continue;
    texts.push(result.text);
    state = result.state;
  }
  if (texts.length === 0) return null;
  // Without saved state the limits cannot hold, so say nothing rather than repeat it on every call.
  return saveState(input.session_id, state, before) ? { additional_context: texts.join('\n\n') } : null;
}

runHook(handle);
