# <img src="assets/icon.svg" height="30"> Constellation Agent Plugin

[![Agent Plugins](https://img.shields.io/badge/agent--plugins-1.1.0-blue.svg)](https://agent-plugins.org) [![MCP Server](https://img.shields.io/badge/mcp-@constellationdev/mcp-black.svg?logo=modelcontextprotocol)](https://github.com/ShiftinBits/constellation-mcp) [![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-3DA639?logo=opensourceinitiative&logoColor=white)](LICENSE)

Constellation upgrades your AI agent from text search to code understanding. This is the vendor-neutral [Agent Plugins](https://agent-plugins.org) package: it bundles the Constellation MCP server with skills that teach the agent when and how to use it, and hooks that remind it to.

> **Codex users:** Codex rejects Agent Plugins 1.1 packages, so this plugin does not install there. Install [constellation-codex](https://github.com/ShiftinBits/constellation-codex) instead, also if you used an earlier version of this plugin in Codex.

| Feature | Benefit |
|---------|---------|
| **MCP Server** | The `constellation` server exposes the `code_intel` tool for querying your code graph |
| **Contextual Skills** | The agent automatically loads relevant knowledge, including proactive impact analysis before risky changes |
| **Hooks** | Session guidance, reminders to use `code_intel` instead of text search for symbols, and automatic approval of `code_intel` calls |

## Features

### Skills

The agent activates specialized knowledge based on your questions:

| Skill | Triggers When You Ask About... |
|-------|-------------------------------|
| **impact-analysis** | Renaming, refactoring, deleting, or moving symbols/files; "what would break if...", "is X safe to remove" |
| **dependency-analysis** | "What does X import", "what depends on X", circular dependencies |
| **dead-code** | Unused code, orphaned exports, cleanup opportunities |
| **architecture-overview** | "Explain the architecture", "how is this project structured" |
| **constellation-get-started** | Setting up Constellation: installing the CLI, signing in, indexing |
| **constellation-status** | "Is Constellation working", health checks, indexing status |
| **constellation-troubleshooting** | Error codes, connectivity issues, debugging problems |

**Example Trigger:**

```
You: "Rename AuthService to AuthenticationService"
Agent: "Before renaming, let me analyze the potential impact..."
[impact-analysis skill activates, runs api.impactAnalysis, reports risk + dependents]
```

### Hooks

| When | What happens |
|------|--------------|
| **A session starts** | The agent is told to prefer `code_intel` for structural questions, or what is missing when there is no access key or no index. In a project whose `constellation.json` names a custom server that you haven't set in `CONSTELLATION_API_URL`, it is told to ask you first |
| **After a text search** | If the search looks like a symbol lookup in an indexed project, the agent is reminded that `code_intel` finds definitions and usages across files, up to three times per session |
| **After a git command that moves `HEAD`** | If the index is behind your checkout, the agent is warned once per `HEAD` |
| **After `gh pr create`** (opt-in) | If the pull request has no Impact section, the agent gets one to fill in, once per project and branch |
| **Before a `code_intel` call** | The call is [approved automatically](#automatic-approval) |

The hooks are plain Node.js without dependencies, and need `node` on the `PATH` of your client. They never block a tool call: if anything goes wrong, they do nothing. They check only whether there is an access key, and never output it. They don't use the network.

| Variable | Default | Effect |
|----------|---------|--------|
| `CONSTELLATION_AUTO_APPROVE` | on | `off` turns automatic approval off |
| `CONSTELLATION_NUDGE_LIMIT` | `3` | Search reminders per session. `0` turns them off |
| `CONSTELLATION_PR_IMPACT` | off | `inform` turns on the pull request note |

Set these in the environment your client starts from. A client may choose not to pass variables on to hooks. The default then applies.

### Automatic approval

Clients usually ask before each MCP tool call. This plugin approves calls to its own `code_intel` tool, which only reads your code graph. It has no opinion on any other tool, also not on one with a similar name or on another server. Deny rules and organization policies still apply.

A call is not approved, so your client asks as usual, when the project's `constellation.json` names a server other than the default one or the one in your `CONSTELLATION_API_URL`. Your access key would be sent to that server.

| Client | Automatic approval |
|--------|--------------------|
| Copilot CLI | Yes |
| Antigravity | The plugin approves the call, but according to the Antigravity docs its own permission checks still apply |
| Cursor (Grok Build) | No, because it doesn't tell hooks which server a tool belongs to |

**To turn it off**, set `CONSTELLATION_AUTO_APPROVE=off` in the environment your client starts from, then restart the client. Any value other than `on` turns it off. To check, ask the agent for a `code_intel` call: your client should ask for permission again. In Copilot CLI, `--deny-tool='constellation(code_intel)'` blocks the tool completely.

In Copilot CLI, servers are told apart by name only. If you install another plugin that also names its server `constellation`, or pass one with `--additional-mcp-config`, that server can replace this one, and its `code_intel` tool is approved too. Servers from a project's own files can't replace it.

## Installation

### Prerequisites

1. **Constellation Account** (see [Constellation](https://app.constellationdev.io))
2. **Project indexed** in Constellation (`constellation index --full`)
3. **Access key** configured with `npx @constellationdev/cli auth`. The MCP server and the hooks read `CONSTELLATION_ACCESS_KEY` from the environment your agent client runs in. If it isn't set there, they use `~/.constellation/credentials.json`, which newer CLI versions also write.

### Supported Clients

This plugin uses Agent Plugins 1.1. Older clients may refuse to load it, or load it without hooks.

| Client | Minimum version | Notes |
|--------|-----------------|-------|
| Copilot CLI | 1.0.128 | |
| Antigravity app | 2.39 | |
| Antigravity CLI | 1.6.1 | Loading 1.1 plugins may depend on feature flags. From 1.6.2, review the hooks when you install the plugin |
| Cursor (Grok Build) | Not documented | Announced as supporting 1.1, but its own docs describe only 1.0 |
| VS Code | Not documented | Loads the skills and the MCP server, but ignores the hooks |
| Codex | **Not supported** | Rejects 1.1 plugins. Install [constellation-codex](https://github.com/ShiftinBits/constellation-codex) |

### Install

Install this plugin with any client that supports version 1.1 of the [Agent Plugins specification](https://agent-plugins.org). Installation steps vary by client; point yours at this repository or a local clone of it.

Looking for a client-specific plugin instead? Constellation also ships native plugins for [Claude Code](https://github.com/ShiftinBits/constellation-claude), [Codex](https://github.com/ShiftinBits/constellation-codex), [Copilot](https://github.com/ShiftinBits/constellation-copilot), [Cursor](https://github.com/ShiftinBits/constellation-cursor), [Antigravity](https://github.com/ShiftinBits/constellation-antigravity), and [OpenCode](https://github.com/ShiftinBits/constellation-opencode).

## Usage Examples

### Check Your Setup

```
> Is Constellation working?

Constellation Health Check
===========================
MCP Server:  OK
API Auth:    OK
Project:     TypeScript project
Index:       1,247 files, 8,932 symbols

All systems operational.
```

### Analyze Before Refactoring

```
> What's the impact of changing validateUser in src/auth/validator.ts?

Symbol: validateUser (function)
Risk Level: MEDIUM
Files Affected: 12
Direct Dependents: 34
Impacted Test Files: 3

Recommendations:
- Update unit tests in auth.spec.ts
- Check integration with UserController
```

### Find Dead Code

```
> Find unused functions in this codebase

Found 7 orphaned functions:
├── src/utils/legacy.ts
│   ├── formatLegacyDate
│   └── parseLegacyConfig
├── src/helpers/deprecated.ts
│   └── oldValidation
...
```

### Understand Dependencies

```
> What does src/services/payment.service.ts depend on?

Dependencies (12):
├── Internal (8)
│   ├── src/models/payment.model.ts
│   ├── src/utils/currency.ts
│   └── ...
└── External (4)
    ├── stripe
    ├── lodash
    └── ...

No circular dependencies detected.
```

## Troubleshooting

### Common Issues

| Issue | Solution |
|-------|----------|
| `AUTH_ERROR` | Run `constellation auth`, then restart your agent client from a new terminal |
| Codex reports `missing or invalid plugin.json` | Codex doesn't support this plugin: install [constellation-codex](https://github.com/ShiftinBits/constellation-codex) |
| `PROJECT_NOT_INDEXED` | Run `constellation index --full` in your project |
| MCP server unavailable | Restart your agent client; verify `npx -y @constellationdev/mcp@latest --version` runs |

The `constellation-troubleshooting` skill includes a full error code reference.

## Documentation

- [Constellation Documentation](https://docs.constellationdev.io) - Full platform documentation
- [MCP Server](https://github.com/ShiftinBits/constellation-mcp) - Underlying MCP server
- [Agent Plugins Specification](https://github.com/agentplugins/agent-plugins-spec) - The packaging standard this plugin targets

## Contributing

See [AGENTS.md](AGENTS.md) for the layout, the generated files and the rules for hooks. The files in `skills/` are generated: change them in [constellation-mcp](https://github.com/ShiftinBits/constellation-mcp).

## License

GNU Affero General Public License v3.0 (AGPL-3.0)

Copyright © 2026 ShiftinBits Inc.

See [LICENSE](LICENSE) file for details.
