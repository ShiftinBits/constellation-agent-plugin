'use strict';

/*
 * How each host reports the tool calls the hooks care about. Portable hooks
 * have no tool-name filter, and a host's own names are not part of the
 * standard, so every host-specific name lives here.
 *
 * Copilot CLI   `<server>-<tool>` plus an `mcp` profile. Observed in 1.0.129.
 * Antigravity   `call_mcp_tool` with ServerName and ToolName, or
 *               `mcp_<server>_<tool>`. It sends no profiles. From its docs, not
 *               observed. Assumption: a plugin's server is named
 *               `<plugin>_<server>`, which its docs say only for plugins in its
 *               own format.
 * Grok Build    `MCP:<tool>`, without the server. From its docs, not observed.
 *
 * Names marked as assumptions below are in no docs either. If one is wrong, the
 * search reminder does not appear in that host.
 */

const { isRecord } = require('./lib');

const TOOL = 'code_intel';
const COPILOT_NAME = 'constellation-code_intel';
const ANTIGRAVITY_MCP_TOOL = 'call_mcp_tool';
const ANTIGRAVITY_EAGER_NAME = `mcp_constellation_constellation_${TOOL}`;
const GROK_NAME = `MCP:${TOOL}`;
const ANTIGRAVITY_SHELL = 'run_command';

/** Built-in text search tools, by exact name: the input fields that hold the pattern and the path. */
const SEARCH_TOOLS = new Map([
  // Copilot CLI; the name depends on the model. `paths` is one path or a list.
  ['grep', { pattern: 'pattern', paths: ['paths', 'path'] }],
  ['rg', { pattern: 'pattern', paths: ['paths', 'path'] }],
  // Grok Build. Assumption: the field names.
  ['Grep', { pattern: 'pattern', paths: ['path'] }],
  // Antigravity. Assumption: the tool name and the field names.
  ['grep_search', { pattern: 'Query', paths: ['SearchPath'] }],
]);

/** The profile's portable input when the call has the profile `name`, else null. */
function profileInput(input, name) {
  const profile = input.tool_profile;
  return isRecord(profile) && profile.name === name && isRecord(profile.input) ? profile.input : null;
}

/**
 * The arguments of a call to this plugin's own code_intel tool, or null when
 * the call is anything else. Used to approve calls, so it knows only Copilot:
 * Grok Build does not say which server a call goes to, and Antigravity asks the
 * user whatever a hook returns, according to its docs.
 *
 * Compares whole names only. Copilot joins server and tool with `-`, which
 * both may contain, so its name counts only together with the tool name from
 * the profile: what is left can then only be the server `constellation`.
 */
function ownCodeIntelCall(input) {
  const mcp = profileInput(input, 'mcp');
  const isOurs = mcp !== null && input.tool_name === COPILOT_NAME && mcp.name === TOOL;
  return isOurs && isRecord(mcp.arguments) ? mcp.arguments : null;
}

/**
 * The arguments of a call to a tool named code_intel on any server, or null.
 * Not strict enough to approve a call: see ownCodeIntelCall.
 */
function anyCodeIntelCall(input) {
  const mcp = profileInput(input, 'mcp');
  if (mcp !== null) return mcp.name === TOOL && isRecord(mcp.arguments) ? mcp.arguments : null;
  const native = input.tool_input;
  if (!isRecord(native)) return null;
  if (input.tool_name === GROK_NAME || input.tool_name === ANTIGRAVITY_EAGER_NAME) return native;
  const isLazyCall = input.tool_name === ANTIGRAVITY_MCP_TOOL && native.ToolName === TOOL;
  return isLazyCall && isRecord(native.Arguments) ? native.Arguments : null;
}

/** The command line of a terminal call, or null. */
function shellCommand(input) {
  const shell = profileInput(input, 'shell');
  const command =
    shell !== null ? shell.command : input.tool_name === ANTIGRAVITY_SHELL && isRecord(input.tool_input) ? input.tool_input.CommandLine : null;
  return typeof command === 'string' ? command : null;
}

/** The `{ pattern, path }` of a call to a built-in search tool, or null. `path` is undefined for the working directory. */
function builtInSearch(input) {
  const fields = SEARCH_TOOLS.get(input.tool_name);
  if (fields === undefined || input.tool_profile !== undefined || !isRecord(input.tool_input)) return null;
  const pattern = input.tool_input[fields.pattern];
  if (typeof pattern !== 'string') return null;
  const path = fields.paths.map((field) => input.tool_input[field]).flat().find((value) => typeof value === 'string');
  return { pattern, path };
}

module.exports = { anyCodeIntelCall, builtInSearch, ownCodeIntelCall, shellCommand };
