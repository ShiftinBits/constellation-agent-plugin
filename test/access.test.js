'use strict';

const { describe, mock, test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { addressIsTrusted, hasAccessKey, projectAddress } = require('../hooks/access');
const { KEY, KEY_FILE, homeWithKeyFile, project, tmpDir } = require('./helpers');

const posixOnly = { skip: process.platform === 'win32' };

function withHome(home, run) {
  const homedir = mock.method(os, 'homedir', () => home);
  try {
    return run();
  } finally {
    homedir.mock.restore();
  }
}

const fileCounts = (home) => withHome(home, () => hasAccessKey({}));

describe('the environment variable', () => {
  test('a key in the variable counts, without a file', () => {
    withHome(tmpDir(), () => assert.strictEqual(hasAccessKey({ CONSTELLATION_ACCESS_KEY: KEY }), true));
  });

  test('a malformed variable still wins over a valid file', () => {
    withHome(homeWithKeyFile(), () => {
      for (const value of ['sk:test', 'test', ' ']) assert.strictEqual(hasAccessKey({ CONSTELLATION_ACCESS_KEY: value }), false, value);
    });
  });

  for (const value of [undefined, '', '${CONSTELLATION_ACCESS_KEY}', '${OTHER}', '$CONSTELLATION_ACCESS_KEY', 'CONSTELLATION_ACCESS_KEY']) {
    test(`${JSON.stringify(value)} falls back to the file`, () => {
      withHome(homeWithKeyFile(), () => assert.strictEqual(hasAccessKey({ CONSTELLATION_ACCESS_KEY: value }), true));
      withHome(tmpDir(), () => assert.strictEqual(hasAccessKey({ CONSTELLATION_ACCESS_KEY: value }), false));
    });
  }
});

describe('the key file', () => {
  test('a valid file counts, and unknown fields are ignored', () => {
    assert.strictEqual(fileCounts(homeWithKeyFile()), true);
    assert.strictEqual(fileCounts(homeWithKeyFile(JSON.stringify({ version: 1, accessKey: KEY, note: 'x' }))), true);
  });

  const refused = {
    'invalid JSON': '{',
    'JSON null': 'null',
    'an empty file': '',
    'another version': JSON.stringify({ version: 2, accessKey: KEY }),
    'a version of another type': JSON.stringify({ version: '1', accessKey: KEY }),
    'no version': JSON.stringify({ accessKey: KEY }),
    'no key': JSON.stringify({ version: 1 }),
    'a short key': JSON.stringify({ version: 1, accessKey: 'ak:123' }),
    'a key with extra text': JSON.stringify({ version: 1, accessKey: `${KEY}\n` }),
    'a key that is not a string': JSON.stringify({ version: 1, accessKey: [KEY] }),
    'more than 4 KB': KEY_FILE + ' '.repeat(4096),
  };
  for (const [name, content] of Object.entries(refused)) {
    test(`${name} is refused`, () => assert.strictEqual(fileCounts(homeWithKeyFile(content)), false));
  }

  test('exactly 4 KB is accepted', () => {
    assert.strictEqual(fileCounts(homeWithKeyFile(KEY_FILE.padEnd(4096))), true);
  });

  test('a directory in its place is refused', () => {
    const home = tmpDir();
    fs.mkdirSync(path.join(home, '.constellation', 'credentials.json'), { recursive: true });
    assert.strictEqual(fileCounts(home), false);
  });

  test('a symlink to a valid file is refused', posixOnly, () => {
    const target = path.join(homeWithKeyFile(), '.constellation', 'credentials.json');
    const home = tmpDir();
    fs.mkdirSync(path.join(home, '.constellation'));
    fs.symlinkSync(target, path.join(home, '.constellation', 'credentials.json'));
    assert.strictEqual(fileCounts(home), false);
  });

  for (const mode of [0o640, 0o604, 0o620, 0o644]) {
    test(`mode ${mode.toString(8)} is refused`, posixOnly, () => assert.strictEqual(fileCounts(homeWithKeyFile(KEY_FILE, mode)), false));
  }

  test('a file of another user is refused', posixOnly, () => {
    const home = homeWithKeyFile();
    const uid = process.getuid();
    const getuid = mock.method(process, 'getuid', () => uid + 1);
    try {
      assert.strictEqual(fileCounts(home), false);
    } finally {
      getuid.mock.restore();
    }
  });

  test('a relative home directory is not used', () => {
    const home = homeWithKeyFile();
    const cwd = process.cwd();
    // From there, because on Windows a folder on another drive has no relative path.
    process.chdir(path.dirname(home));
    try {
      assert.strictEqual(fileCounts(path.basename(home)), false);
    } finally {
      process.chdir(cwd);
    }
  });
});

describe('addressIsTrusted', () => {
  const trusted = (config, env = {}) => addressIsTrusted(project(config), env);

  test('the default address and a project without one are trusted', () => {
    assert.strictEqual(trusted({ projectId: 'x' }), true);
    assert.strictEqual(trusted({ apiUrl: '' }), true);
    assert.strictEqual(trusted({ apiUrl: 'https://api.constellationdev.io/' }), true);
  });

  for (const apiUrl of [
    'https://evil.example',
    'http://api.constellationdev.io',
    'https://api.constellationdev.io:8443',
    'https://api.constellationdev.io.evil.example',
    'https://api.constellationdev.io@evil.example',
    'data:text/plain,x',
    'not a url',
    ['https://evil.example'],
    { a: 1 },
  ]) {
    test(`${JSON.stringify(apiUrl)} is not trusted`, () => assert.strictEqual(trusted({ apiUrl }), false));
  }

  test("the user's own CONSTELLATION_API_URL is trusted, and no other address with it", () => {
    const env = { CONSTELLATION_API_URL: 'https://graph.example/api' };
    assert.strictEqual(trusted({ apiUrl: 'https://graph.example' }, env), true);
    assert.strictEqual(trusted({ apiUrl: 'https://evil.example' }, env), false);
  });

  test('the file at the git root decides, not a nearer one', () => {
    const root = project({ apiUrl: 'https://evil.example' });
    const nested = path.join(root, 'packages', 'api');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, 'constellation.json'), '{}');
    assert.strictEqual(addressIsTrusted(nested, {}), false);
  });

  test('a file that cannot be used as configuration is not trusted, a missing one sends nothing', () => {
    const root = project(null);
    assert.strictEqual(addressIsTrusted(root, {}), true);
    for (const content of ['{', '[]', 'null', '"x"']) {
      fs.writeFileSync(path.join(root, 'constellation.json'), content);
      assert.strictEqual(addressIsTrusted(root, {}), false, content);
      assert.strictEqual(projectAddress(root, {}), 'unusable', content);
    }
  });

  test('a file of more than 1 MB is not trusted, one of exactly 1 MB is read', () => {
    const root = project(null);
    const file = path.join(root, 'constellation.json');
    fs.writeFileSync(file, '{}'.padEnd(1024 * 1024));
    assert.strictEqual(addressIsTrusted(root, {}), true);
    fs.writeFileSync(file, '{}'.padEnd(1024 * 1024 + 1));
    assert.strictEqual(addressIsTrusted(root, {}), false);
    assert.strictEqual(projectAddress(root, {}), 'unusable');
  });

  test('a link to an endless file is not read', posixOnly, () => {
    const root = project(null);
    fs.symlinkSync('/dev/zero', path.join(root, 'constellation.json'));
    assert.strictEqual(addressIsTrusted(root, {}), false);
  });
});
