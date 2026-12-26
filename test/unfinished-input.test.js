'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');

const { hookEnv } = require('./helpers');

for (const name of ['session-start', 'pre-tool-use', 'post-tool-use']) {
  test(`${name} ends by itself, with exit code 0 and no output, when the host never finishes the input`, async () => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'hooks', `${name}.js`)], { env: hookEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.stdin.on('error', () => {});
    child.stdin.write('{"hook_event_name":');
    const guard = setTimeout(() => child.kill(), 10000);
    const code = await new Promise((resolve) => child.on('close', resolve));
    clearTimeout(guard);
    assert.strictEqual(code, 0);
    assert.strictEqual(output, '');
  });
}
