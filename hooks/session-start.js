'use strict';

const { hasAccessKey, projectAddress } = require('./access');
const { gitRoot, hasIndexedChild, projectRoot, pruneStates, runHook } = require('./lib');

const READY =
  'Constellation code intelligence is available through the code_intel tool for this project. Prefer code_intel over text search for definitions and details (searchSymbols, getSymbolDetails), usages and callers (traceSymbolUsage, getCallGraph), dependencies and cycles (getDependencies, getDependents, findCircularDependencies), architecture (getArchitectureOverview), and dead code (findOrphanedCode). Run impactAnalysis before editing a shared symbol. Use text search for literal strings, config values, logs, and code the project does not index.';

const NO_KEY =
  'Constellation is installed, but no usable access key was found, so code_intel calls will likely fail. If the user asks structural questions about the code (dependencies, callers, impact, architecture, dead code), tell them this and suggest the `constellation-get-started` skill. Use text search in the meantime.';

const NOT_INDEXED =
  'Constellation is configured, but this project is not indexed (no constellation.json was found). If the user asks structural questions about the code (dependencies, callers, impact, architecture, dead code), suggest the `constellation-get-started` skill. Use text search in the meantime.';

const UNKNOWN_ADDRESS =
  'The constellation.json of this project names a custom address: neither the default Constellation API nor an address that the user set in CONSTELLATION_API_URL. Do not call code_intel in this project until the user has said that they trust that address: see "Access key and permissions" in the `constellation-troubleshooting` skill. Use text search in the meantime.';

const UNUSABLE_FILE =
  'The constellation.json of this project cannot be used: it cannot be read, is too large, or is not a valid JSON object. code_intel calls may fail. Do not call code_intel in this project until it is fixed. If the user asks structural questions about the code (dependencies, callers, impact, architecture, dead code), tell them this and see "Project configuration" in the `constellation-troubleshooting` skill. Use text search in the meantime.';

function contextFor(cwd) {
  const isProject = projectRoot(cwd) !== null || hasIndexedChild(cwd);
  // Stay silent where Constellation would never be used.
  if (!isProject && gitRoot(cwd) === null) return null;
  const address = projectAddress(cwd);
  if (address === 'unknown') return UNKNOWN_ADDRESS;
  if (address === 'unusable') return UNUSABLE_FILE;
  if (!hasAccessKey()) return NO_KEY;
  return isProject ? READY : NOT_INDEXED;
}

runHook((input) => {
  if (input.hook_event_name !== 'SessionStart' || typeof input.cwd !== 'string') return null;
  pruneStates();
  const text = contextFor(input.cwd);
  return text === null ? null : { additional_context: text };
});
