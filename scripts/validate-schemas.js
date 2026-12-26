'use strict';

/*
 * Validates the package's configuration files, and the hook inputs the tests
 * use, against the official Agent Plugins schemas.
 *
 *   node scripts/validate-schemas.js <schemas/1.1.0 folder of agentplugins/agent-plugins-spec>
 */

const fs = require('fs');
const path = require('path');
const Ajv = require('ajv/dist/2020');

const SPEC_VERSION = '1.1.0';
const ROOT = path.join(__dirname, '..');
const FIXTURES = path.join('test', 'fixtures');
const INPUT_DEFINITIONS = {
  SessionStart: 'sessionStartInput',
  PreToolUse: 'preToolUseInput',
  PostToolUse: 'postToolUseInput',
};

const schemaDir = process.argv[2];
if (!schemaDir) {
  console.error('Usage: node scripts/validate-schemas.js <schemas folder>');
  process.exit(2);
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false, validateFormats: false });
let failed = false;

function check(file, schemaId) {
  const validate = ajv.getSchema(schemaId);
  if (!validate) throw new Error(`No schema ${schemaId}`);
  const valid = validate(readJson(path.join(ROOT, file)));
  console.log(`${valid ? 'ok' : 'INVALID'} ${file}`);
  if (valid) return;
  failed = true;
  console.error(ajv.errorsText(validate.errors, { separator: '\n' }));
}

for (const name of ['plugin', 'mcp', 'hooks']) {
  const schema = readJson(path.join(schemaDir, `${name}.schema.json`));
  const id = `https://agent-plugins.org/schemas/${SPEC_VERSION}/${name}.schema.json`;
  if (schema.$id !== id) throw new Error(`Expected ${id}, got ${schema.$id}`);
  ajv.addSchema(schema);
  check(`${name}.json`, id);
}

for (const host of fs.readdirSync(path.join(ROOT, FIXTURES))) {
  for (const name of fs.readdirSync(path.join(ROOT, FIXTURES, host))) {
    const file = path.join(FIXTURES, host, name);
    const event = readJson(path.join(ROOT, file)).hook_event_name;
    check(file, `https://agent-plugins.org/schemas/${SPEC_VERSION}/hooks.schema.json#/$defs/${INPUT_DEFINITIONS[event]}`);
  }
}

process.exitCode = failed ? 1 : 0;
