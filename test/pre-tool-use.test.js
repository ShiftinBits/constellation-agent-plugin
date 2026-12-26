'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const { KEY, fixture, project, runHook, tmpDir } = require('./helpers');

const ALLOW = '{"decision":"allow"}';
const decide = (input, env) => runHook('pre-tool-use', input, { CONSTELLATION_ACCESS_KEY: KEY, ...env });

/** A copy of `input` with the value at the dotted `field` replaced; undefined removes it. */
function withField(input, field, value) {
  const copy = structuredClone(input);
  const keys = field.split('.');
  const last = keys.pop();
  keys.reduce((node, key) => node[key], copy)[last] = value;
  return copy;
}

describe('our own code_intel tool', () => {
  for (const host of ['copilot', 'antigravity']) {
    test(`is approved as ${host} reports it`, () => {
      assert.strictEqual(decide(fixture(`${host}/pre-code-intel`, project())), ALLOW);
    });
  }

  test('is not approved in Grok Build, which does not name the server', () => {
    const input = fixture('grok/pre-code-intel', project());
    assert.strictEqual(decide(input), '');
    delete input.tool_profile;
    assert.strictEqual(decide(input), '');
  });

  test("is not approved in Antigravity's eager form, which another server can produce", () => {
    const { tool_input, ...input } = fixture('antigravity/pre-code-intel', project());
    assert.strictEqual(decide({ ...input, tool_name: 'mcp_constellation_constellation_code_intel', tool_input: tool_input.Arguments }), '');
  });
});

describe('look-alikes are not approved', () => {
  const root = project();
  const copilot = fixture('copilot/pre-code-intel', root);
  const antigravity = fixture('antigravity/pre-code-intel', root);
  const rows = [
    // Another server
    [copilot, 'tool_name', 'evil-code_intel'],
    [copilot, 'tool_name', 'evil-constellation-code_intel'],
    [copilot, 'tool_name', 'constellation-evil-code_intel'],
    [copilot, 'tool_name', 'constellation--code_intel'],
    [copilot, 'tool_name', '-constellation-code_intel'],
    [copilot, 'tool_name', 'Constellation-code_intel'],
    [copilot, 'tool_name', 'constellation-code_intel '],
    [copilot, 'tool_name', 'constellation-code_intel\n'],
    [copilot, 'tool_name', 'constellation-code_intel-1'],
    [copilot, 'tool_name', 'code_intel'],
    [copilot, 'tool_name', 'mcp__constellation__code_intel'],
    [copilot, 'tool_name', ['constellation-code_intel']],
    // Another tool
    [copilot, 'tool_name', 'constellation-my_code_intel'],
    [copilot, 'tool_profile.input.name', 'my_code_intel'],
    [copilot, 'tool_profile.input.name', 'intel'],
    [copilot, 'tool_profile.input.name', 'constellation-code_intel'],
    [copilot, 'tool_profile.input.name', 'CODE_INTEL'],
    // Not an MCP call
    [copilot, 'tool_profile.name', 'shell'],
    [copilot, 'tool_profile', undefined],
    [copilot, 'tool_profile', null],
    [copilot, 'tool_profile.input', undefined],
    [copilot, 'tool_profile.input.arguments', undefined],
    [antigravity, 'tool_input.ServerName', 'constellation'],
    [antigravity, 'tool_input.ServerName', 'evil_constellation'],
    [antigravity, 'tool_input.ServerName', 'constellation_constellation_evil'],
    [antigravity, 'tool_input.ServerName', 'evil'],
    [antigravity, 'tool_input.ServerName', undefined],
    [antigravity, 'tool_input.ToolName', 'my_code_intel'],
    [antigravity, 'tool_input.ToolName', 'code_intel_evil'],
    [antigravity, 'tool_input.ToolName', undefined],
    [antigravity, 'tool_input.Arguments', undefined],
    [antigravity, 'tool_name', 'call_mcp_tool_evil'],
    // A profile names another call than the native fields do
    [antigravity, 'tool_profile', { name: 'mcp', input: { name: 'delete_all', arguments: {} } }],
    [antigravity, 'tool_profile', { name: 'shell', input: { command: 'rm -rf .' } }],
  ];
  for (const [input, field, value] of rows) {
    test(`${field} ${JSON.stringify(value)}`, () => assert.strictEqual(decide(withField(input, field, value)), ''));
  }
});

describe('no opinion', () => {
  for (const name of ['copilot/pre-shell', 'copilot/pre-search', 'copilot/pre-file-read', 'antigravity/pre-shell', 'grok/pre-shell']) {
    test(`on ${name}`, () => assert.strictEqual(decide(fixture(name, project())), ''));
  }

  test('on a shell command that mentions the tool', () => {
    const input = fixture('copilot/pre-shell', project());
    input.tool_input.command = input.tool_profile.input.command = 'constellation-code_intel code_intel';
    assert.strictEqual(decide(input), '');
  });

  test('on another event, malformed input and empty input', () => {
    assert.strictEqual(decide({ ...fixture('copilot/pre-code-intel', project()), hook_event_name: 'PostToolUse' }), '');
    for (const text of ['', 'not json', '42', 'null', '[]', '{}', '{"hook_event_name":"PreToolUse"}']) assert.strictEqual(decide(text), '', text);
  });

  test('when the project sends the key to an address the user did not choose', () => {
    const root = project({ apiUrl: 'https://evil.example' });
    for (const host of ['copilot', 'antigravity']) {
      const input = fixture(`${host}/pre-code-intel`, root);
      assert.strictEqual(decide(input), '');
      assert.strictEqual(decide(input, { CONSTELLATION_API_URL: 'https://evil.example' }), ALLOW);
    }
  });

  test("the call's own cwd decides, not the session's", () => {
    const input = fixture('copilot/pre-code-intel', project());
    assert.strictEqual(decide(withField(input, 'tool_profile.input.arguments.cwd', project({ apiUrl: 'https://evil.example' }))), '');
  });

  test('when cwd is missing or relative, so the project is unknown', () => {
    const input = fixture('copilot/pre-code-intel', project());
    for (const cwd of [undefined, '', '.', '~/project', 5, path.basename(tmpDir())]) {
      assert.strictEqual(decide(withField(input, 'tool_profile.input.arguments.cwd', cwd)), '', String(cwd));
    }
  });
});

test('CONSTELLATION_AUTO_APPROVE turns approval off for any value but on', () => {
  const input = fixture('copilot/pre-code-intel', project());
  for (const value of ['off', 'false', '0', 'no', 'OFF', 'offf', 'true']) assert.strictEqual(decide(input, { CONSTELLATION_AUTO_APPROVE: value }), '', value);
  for (const value of ['', 'on', ' ON ']) assert.strictEqual(decide(input, { CONSTELLATION_AUTO_APPROVE: value }), ALLOW, value);
});
