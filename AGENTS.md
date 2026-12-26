# constellation-agent-plugin

The portable Constellation plugin, on [Agent Plugins 1.1](https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.1.0.md). It serves Copilot, Cursor (Grok Build) and Antigravity. Codex rejects 1.1 plugins and has its own repo, `constellation-codex`. This repo is public.

## Layout

- `plugin.json`, `mcp.json`, `hooks.json`: the package's configuration. All three must name the same specification version. Never edit `version`: releases set it.
- `skills/`: **generated, never edit** (see below).
- `hooks/`: the hook scripts. `hooks.json` runs the first three:
  - `session-start.js`, `pre-tool-use.js`, `post-tool-use.js`: one per event.
  - `tools.js`: every host-specific tool name and input field.
  - `access.js`: whether there is an access key, and whether the project's server is one the user chose.
  - `classify.js`: what a shell line does. `freshness.js`: the stale index note. `pr-impact.js`: the pull request note. `lib.js`: input, output, paths and session state.
- `test/`: tests, with one folder of hook inputs per host in `test/fixtures/`. The Copilot inputs were recorded in Copilot CLI 1.0.129. The others were written from the hosts' docs and the specification; the few names that no docs give are assumptions, and `tools.js` marks them.
- `scripts/validate-schemas.js`: checks the configuration and the fixtures against the official schemas.

## Commands

```bash
npm test
npm ci && npm run validate -- <agent-plugins-spec>/schemas/1.1.0
node <constellation-mcp>/scripts/export-skills.mjs --host agent-plugin --out skills --check
```

CI runs all three on Linux, macOS and Windows.

## Generated skills

The skills come from `constellation-mcp`, at the commit in `skills.lock.json`. To update them:

1. Check out the new `constellation-mcp` commit. It must be on `main`; CI checks this.
2. Run the export command above without `--check`. Delete any file it lists as extra.
3. Put the full commit hash in `skills.lock.json`, and commit both together.

`mcp.json` starts the server with `--no-skills`, so that a host never sees the same skills twice.

## Hook rules

- **Plain Node, no dependencies.** Users get the repo as it is, without an install step.
- **Never block or break a tool call.** On any error, bad input or timeout: no output and exit code 0. Run every hook through `runHook`.
- **Be fast.** Portable hooks have no tool-name filter, so they run on every tool call. Rule out what you can from the input before reading a file, and load `child_process` only when git is needed.
- **Output only what the specification allows:** `{"additional_context": "..."}` or `{"decision": "allow"}`, or nothing. `{}` is invalid.
- **Never output the access key,** the content of its file, or a project's `apiUrl`, which can hold a password or text aimed at the model.
- **Approve only our own tool.** Compare whole names, never parts or patterns. If a host doesn't say which server a call goes to, or another server can produce the same name, don't approve. Never approve a call that would send the key to a server the user didn't choose.
- **Keep `access.js` in step** with `src/config/access-key.ts` and `config-cache.ts` in `constellation-mcp`.
- **Never start a program in the user's project.** Windows looks for it there first, so a cloned repo could supply its own `git.exe`. Use `git()` from `freshness.js`.
- **Test new host behavior** in the real host, or say in `tools.js` that it comes from the docs.
