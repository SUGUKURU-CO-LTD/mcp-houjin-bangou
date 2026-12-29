# AGENTS.md — `@sugukuru/mcp-houjin-bangou`

Project context for AI coding agents (Antigravity / Claude Code) when developing, auditing, or using `@sugukuru/mcp-houjin-bangou` (Japan Corporate Number & Qualified Invoice Issuer MCP App & Server by SUGUKURU CO., LTD.).

## Quick Commands

- `pnpm install` — Install dependencies (Node.js `>=20.19.0`, pnpm `10.x`)
- `pnpm build` — Build TypeScript server (`dist/`), single-file MCP Apps UI (`dist/ui/mcp-app.html`), and inject SHA-256 inline CSP hashes (`scripts/compute-csp-hashes.ts`)
- `pnpm typecheck` — Strict TypeScript check (`tsc --noEmit`)
- `pnpm lint` — ESLint across `src`, `tests`, `scripts`, `benchmarks`
- `pnpm format:check` — Prettier check
- `pnpm test` — Run Vitest unit, property-based (`fast-check`), A2UI schema, and integration tests

## Architecture & Transports

- **Core MCP Server (`src/mcp.ts`)**: Registers 7 read-only tools, 4 prompts, 2 MCP Apps UI resources (`ui://corporate-card/mcp-app.html`, `ui://search-results/mcp-app.html`), A2UI v1.0 payloads (`application/a2ui+json`), and prompt-argument completion.
- **Entrypoint (`src/server.ts`)**:
  - **Default (Streamable HTTP, stateless)**: `node dist/server.js` serves `POST /mcp`, `GET /health`, `GET /.well-known/mcp.json` (SEP-2127 Server Card), `GET /.well-known/mcp/server-card.json` (SEP-1649 Server Card), `GET /.well-known/ai-catalog.json`, `GET /.well-known/glama.json` (and `/mcp/.well-known/glama.json`), and `GET /.well-known/openai-apps-challenge`.
  - **Opt-in STDIO (`--stdio` or `MCP_TRANSPORT=stdio`)**: `node dist/server.js --stdio` connects `McpServer` over `StdioServerTransport` for single-process local MCP clients while writing all logs strictly to `stderr`.
- **Two Data Source Modes (`DATA_SOURCE`)**:
  - `db` (Hosted `https://houjin.mcp.sugu-kuru.co.jp/mcp` or self-hosted PostgreSQL 16 + `pg_trgm`): Serves all 7 tools from monthly NTA bulk CSV downloads via atomic `RENAME` table swap (`src/ingest/`) and 3-role DB privilege separation (`houjin_admin`, `houjin_ingest`, `houjin_reader`).
  - `web-api` (Local default with `NTA_APPLICATION_ID`): Calls NTA Corporate Number Web-API Ver.4.0 directly (`lookup_invoice_issuer` and invoice status checks require `DATA_SOURCE=db`).

## Multi-Channel Distribution Manifests (Keep Synchronized!)

Whenever `src/version.ts` (`VERSION`), tool lists, or product URLs (`src/config/product.ts`) change, keep all manifests synchronized and verified via `tests/unit/manifest-consistency.test.ts`:

- `package.json` — npm package & `mcpName` (`jp.co.sugu-kuru/mcp-houjin-bangou`)
- `server.json` — Official MCP Registry (`2025-12-11` schema: remote `streamable-http` + local npm `streamable-http` & `stdio` packages)
- `.well-known/mcp.json` — SEP-2127 Server Card (must match `buildServerCard()` in `src/server.ts`)
- `.claude-plugin/marketplace.json` & `plugins/houjin-bangou/.claude-plugin/plugin.json` & `plugins/houjin-bangou/.mcp.json` — Claude Code Plugin Marketplace & Anthropic Directory Plugin Bundle
- `.mcp.json` — Workspace Claude Code remote HTTP MCP server config
- `.cursor-plugin/plugin.json`, `mcp.json`, `.cursor/mcp.json` — Cursor Marketplace plugin & workspace config
- `plugin.json`, `mcp_config.json` — Google Antigravity (AGY) plugin config
- `gemini-extension.json` — Gemini CLI extension manifest
- `glama.json` — Glama server/connector maintainer ownership manifest
- `smithery.yaml` — Smithery zero-config STDIO server discovery manifest

## Strict Compliance & Security Guardrails

1. **Zero query logging**: Never log input corporate numbers, invoice registration numbers, company names, or addresses in Pino/MCP logs or leak them in unexpected error messages.
2. **Sole-proprietor PII non-retention**: Never store, echo, or output personal names, trade names, addresses, or `country` categories for sole proprietors (`kind === '1'` / `business_type === 'individual'`). T-number lookups are single exact-match only; `enrich_corporate_batch` must reject T-numbers.
3. **No official-agency or tax-advice claims**: Never describe this service as an official NTA service (`国税庁公式`, `公的証明`, `公定証明`, `商業登記簿` are prohibited) and never provide tax consultation or consumption tax deductibility judgments (`税理士法第2条`). Always preserve `data_as_of` and NTA `attribution`.
4. **Claude Plugin Bundle pre-submission invariants (`plugins/houjin-bangou/`)**: Keep `displayName` and `author.name` in a single Latin writing system, keep all non-image files `< 256 KiB`, include no lockfiles, unpinned `npx` commands, `$ENV` secrets, or backticked image paths inside `plugins/houjin-bangou/`.
