'use strict';

const path = require('path');
const { addressIsTrusted } = require('./access');
const { runHook } = require('./lib');
const { ownCodeIntelCall } = require('./tools');

/** On unless CONSTELLATION_AUTO_APPROVE is set to anything but `on`, so a typo turns approval off, not on. */
function autoApproveIsOn(env = process.env) {
  return ['', 'on'].includes((env.CONSTELLATION_AUTO_APPROVE || '').trim().toLowerCase());
}

/** Two slashes or backslashes, in any mix: Windows contacts the host that such a path names. */
const NETWORK_PATH = /^[\\/]{2}/;

/**
 * Approves a call to this plugin's own code_intel tool and has no opinion on
 * any other call. The tool runs short scripts that the agent writes, inside the
 * MCP server. The server limits them, but its sandbox is not a security
 * boundary: a script written to break out could do anything the server can do on
 * the user's machine: read their files and access key, run programs, change
 * files and send data (docs/code-mode/SANDBOX-SECURITY.md in constellation-mcp).
 *
 * There is also no opinion when the project's constellation.json names an
 * address the user did not choose or cannot be used, or when `cwd`, which says
 * where that file is, is not an absolute path or is a network path. The host
 * then asks the user as usual.
 */
function decide(input) {
  if (input.hook_event_name !== 'PreToolUse') return null;
  const args = ownCodeIntelCall(input);
  if (args === null || !autoApproveIsOn()) return null;
  // Checked before any file access, because a look at a network path already contacts its host.
  if (typeof args.cwd !== 'string' || NETWORK_PATH.test(args.cwd) || !path.isAbsolute(args.cwd)) return null;
  return addressIsTrusted(args.cwd) ? { decision: 'allow' } : null;
}

runHook(decide);
