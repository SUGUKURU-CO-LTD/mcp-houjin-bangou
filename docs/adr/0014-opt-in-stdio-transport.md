# ADR 0014: Opt-in STDIO transport alongside default stateless Streamable HTTP

Date: 2026-12-09

## Status

Accepted (amends [ADR 0002](./0002-streamable-http-only.md))

## Context

[ADR 0002](./0002-streamable-http-only.md) chose stateless Streamable HTTP as the sole transport in `v0.1.0` so the hosted service on Cloud Run and remote MCP connectors (Claude Connectors Directory, ChatGPT, Cursor, VS Code) could scale horizontally without session affinity.

However, local MCP clients (`claude_desktop_config.json`, `claude mcp add`, Official MCP Registry auto-launchers, Goose, Zed, Cline, and directory inspection sandboxes) frequently invoke npm MCP packages as single-process `stdio` child processes rather than starting a background HTTP server in one terminal and bridging via `mcp-remote` in another.

## Decision

1. **Default behavior remains stateless Streamable HTTP** (`node dist/server.js` / `npx @sugukuru/mcp-houjin-bangou`), preserving 100% backwards compatibility for Cloud Run, Docker, and existing HTTP scripts.
2. **Opt-in STDIO transport (`--stdio` CLI flag or `MCP_TRANSPORT=stdio`)** connects the same `createServer()` instance (`src/mcp.ts`) to `StdioServerTransport` (`@modelcontextprotocol/sdk/server/stdio.js`), keeping all Pino logs strictly on `process.stderr` so JSON-RPC frames on `stdout` are never polluted.
3. **Zero-config inspection readiness in STDIO mode**: `bootstrapStdio()` permits startup even when `NTA_APPLICATION_ID` or `DATABASE_URL` is unset so `initialize`, `tools/list`, `prompts/list`, `resources/list`, and offline pure tools (`validate_corporate_number`, `normalize_company_name`) succeed immediately, while online lookup tools return an actionable `DATA_UNAVAILABLE` message pointing to `NTA_APPLICATION_ID`, `DATABASE_URL`, or the zero-auth hosted endpoint (`https://houjin.mcp.sugu-kuru.co.jp/mcp`).
4. **Official MCP Registry (`server.json`)** declares both the `streamable-http` remote/local entries and the `stdio` npm package entry (`packageArguments: [{ "type": "positional", "value": "--stdio" }]`).

## Consequences

- Local users can run `@sugukuru/mcp-houjin-bangou --stdio` in a single process without `mcp-remote`.
- Registry clients and automated directory inspectors that require a `stdio` npm package entry can launch and inspect all 7 tools automatically.
- Existing HTTP deployments, security middlewares, and symlink startup tests remain completely unaffected.
