'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { fixture, project, session, shell } = require('./helpers');

test('no output for other events and malformed input', () => {
  const input = shell(project(), 'rg UserService');
  const run = session();
  assert.strictEqual(run({ ...input, hook_event_name: 'PreToolUse' }), null);
  assert.strictEqual(run({ ...input, cwd: undefined }), null);
  assert.strictEqual(run({ ...input, tool_profile: { name: 'shell' } }), null);
  assert.strictEqual(run({ ...input, tool_profile: { name: 'shell', input: { command: 5 } } }), null);
  assert.strictEqual(run({ ...fixture('copilot/post-search'), tool_input: null }), null);
  for (const text of ['', 'not json', '42', 'null', '[]', '{}', '{"hook_event_name":"PostToolUse"}', '{"hook_event_name":"PostToolUse","cwd":"/"}']) {
    assert.strictEqual(run(text), null, text);
  }
});
