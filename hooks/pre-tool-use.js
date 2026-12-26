'use strict';

const path = require('path');
const { addressIsTrusted } = require('./access');
const { runHook } = require('./lib');
const { ownCodeIntelCall } = require('./tools');

/** On unless CONSTELLATION_AUTO_APPROVE is set to anything but `on`, so a typo turns approval off, not on. */
function autoApproveIsOn(env = process.env) {
  return ['', 'on'].includes((env.CONSTELLATION_AUTO_APPROVE || '').trim().toLowerCase());
}

/**
 * Approves a call to this plugin's own code_intel tool, which only reads the
 * code graph, and has no opinion on any other call. It also has none when the
 * project would send the access key to an address the user did not choose, or
 * when `cwd`, which decides that, is not an absolute path: the host then asks
 * the user as usual.
 */
function decide(input) {
  if (input.hook_event_name !== 'PreToolUse') return null;
  const args = ownCodeIntelCall(input);
  if (args === null || !autoApproveIsOn()) return null;
  if (typeof args.cwd !== 'string' || !path.isAbsolute(args.cwd)) return null;
  return addressIsTrusted(args.cwd) ? { decision: 'allow' } : null;
}

runHook(decide);
