'use strict';

/*
 * Mirrors how the MCP server (constellation-mcp, src/config/access-key.ts and
 * config-cache.ts) finds the access key and the address it is sent to. The
 * hooks only learn whether there is a key. Nothing here returns or logs the
 * key, the content of the key file, or why the file was refused.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { PROJECT_FILE, gitRoot, isRecord } = require('./lib');

const DEFAULT_API_URL = 'https://api.constellationdev.io';
const MAX_KEY_FILE_BYTES = 4096;
const MAX_PROJECT_FILE_BYTES = 1024 * 1024;
const FILE_KEY = /^ak:[0-9a-f]{32}$/i;
/** What a host that does not expand variables passes on, as the server recognizes it. */
const UNEXPANDED_PLACEHOLDER = /^\s*(?:\$\{[^}]*\}|\$?CONSTELLATION_ACCESS_KEY)\s*$/;

/**
 * True when the server would find an access key of the right form. A variable
 * that is set always wins, so a malformed one means no, whatever the file holds.
 */
function hasAccessKey(env = process.env) {
  const key = env.CONSTELLATION_ACCESS_KEY;
  if (key && !UNEXPANDED_PLACEHOLDER.test(key)) return key.startsWith('ak:');
  return keyFileIsUsable();
}

function keyFileIsUsable() {
  let fd;
  try {
    const home = os.homedir();
    // A relative home would resolve against a directory the user did not choose.
    if (!path.isAbsolute(home)) return false;
    const file = path.join(home, '.constellation', 'credentials.json');
    // lstat covers platforms without O_NOFOLLOW; the open file is checked again below.
    if (!fs.lstatSync(file).isFile()) return false;
    const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
    fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    if (!isPrivateFile(fs.fstatSync(fd))) return false;

    // One byte over the limit shows that the file is too large.
    const buffer = Buffer.alloc(MAX_KEY_FILE_BYTES + 1);
    const length = fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (length > MAX_KEY_FILE_BYTES) return false;
    const data = JSON.parse(buffer.toString('utf8', 0, length));
    return data.version === 1 && typeof data.accessKey === 'string' && FILE_KEY.test(data.accessKey);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function isPrivateFile(stats) {
  if (!stats.isFile()) return false;
  // Windows relies on the user profile's default permissions.
  if (process.platform === 'win32') return true;
  return stats.uid === process.getuid() && (stats.mode & 0o077) === 0;
}

function originOf(address) {
  try {
    const { origin } = new URL(address);
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

/**
 * True unless the project at `dir` sends its requests, and the access key with
 * them, to an address the user did not choose. A cloned repository can name
 * any server in its constellation.json, so only the default API and the user's
 * own CONSTELLATION_API_URL count as chosen. Like the server, this reads the
 * constellation.json at the git root, not the nearest one. Without that file
 * the server sends nothing.
 */
function addressIsTrusted(dir, env = process.env) {
  const root = gitRoot(dir);
  if (root === null) return true;
  const file = path.join(root, PROJECT_FILE);
  let config;
  try {
    const stats = fs.statSync(file);
    if (!stats.isFile() || stats.size > MAX_PROJECT_FILE_BYTES) return false;
    config = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return error.code === 'ENOENT';
  }
  if (!isRecord(config)) return false;
  if (!config.apiUrl) return true;
  const origin = typeof config.apiUrl === 'string' ? originOf(config.apiUrl) : null;
  return origin !== null && (origin === DEFAULT_API_URL || origin === originOf(env.CONSTELLATION_API_URL));
}

module.exports = { addressIsTrusted, hasAccessKey };
