# @sugukuru/mcp-houjin-bangou

> **Model Context Protocol (MCP) server for looking up and verifying Japanese Corporate Numbers (法人番号) and Qualified Invoice Issuers (適格請求書発行事業者) published by the National Tax Agency of Japan.**

[![Add to Claude](https://img.shields.io/badge/Claude-Add_Connector-D97757?logo=claude&logoColor=white)](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Japan%20Corporate%20%26%20Invoice%20Check&connectorUrl=https%3A%2F%2Fhoujin.mcp.sugu-kuru.co.jp%2Fmcp)
[![Add to Cursor](https://img.shields.io/badge/Cursor-Add_MCP_Server-111111?logo=cursor&logoColor=white)](https://cursor.com/install-mcp?name=houjin-bangou&config=eyJ1cmwiOiJodHRwczovL2hvdWppbi5tY3Auc3VndS1rdXJ1LmNvLmpwL21jcCJ9)
[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_MCP-0098FF?logo=visualstudiocode&logoColor=white)](https://vscode.dev/redirect/mcp/install?name=houjin-bangou&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fhoujin.mcp.sugu-kuru.co.jp%2Fmcp%22%7D)
[![ChatGPT Plugin](https://img.shields.io/badge/ChatGPT-Plugin_Live-10A37F?logo=openai&logoColor=white)](https://chatgpt.com/plugins/plugin_asdk_app_6ad88b300a4c819195c181cb6cd456e2)
[![Official MCP Registry](https://img.shields.io/badge/MCP_Registry-jp.co.sugu--kuru-1F4E79)](https://registry.modelcontextprotocol.io/v0/servers?search=jp.co.sugu-kuru/mcp-houjin-bangou)
[![Glama MCP](https://img.shields.io/badge/Glama-MCP_Server-6366F1)](https://glama.ai/mcp/servers/SUGUKURU-CO-LTD/mcp-houjin-bangou)
[![npm version](https://img.shields.io/npm/v/@sugukuru/mcp-houjin-bangou.svg)](https://www.npmjs.com/package/@sugukuru/mcp-houjin-bangou)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CI](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/actions/workflows/ci.yml/badge.svg)](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/actions/workflows/ci.yml)
[![MCP Spec 2025-11-25](https://img.shields.io/badge/MCP-2025--11--25-blue)](https://modelcontextprotocol.io/specification/2025-11-25)

🇯🇵 日本語版 README: [README.ja.md](README.ja.md)  
🔗 Product Pages: [Product Overview](https://sugu-kuru.co.jp/en/mcp/houjin) | [Terms of Service](https://sugu-kuru.co.jp/en/mcp/houjin/terms) | [Privacy Policy](https://sugu-kuru.co.jp/en/mcp/houjin/privacy)

![MCP Apps Interactive UI Preview](assets/ui-showcase.svg)

## Quick Connect (Zero API Key — Hosted Edition)

Connect immediately to **`https://houjin.mcp.sugu-kuru.co.jp/mcp`** (all 7 tools + 4 prompts + interactive MCP Apps UI; listed on the [Official MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=jp.co.sugu-kuru/mcp-houjin-bangou) as `jp.co.sugu-kuru/mcp-houjin-bangou`):

- **Claude.ai / Claude Desktop / Cowork (1-Click Custom Connector)**:
  Click [**Add Japan Corporate & Invoice Check to Claude**](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Japan%20Corporate%20%26%20Invoice%20Check&connectorUrl=https%3A%2F%2Fhoujin.mcp.sugu-kuru.co.jp%2Fmcp) (or for Team / Enterprise Organization Owners: [**Add Org-Wide Connector**](https://claude.ai/admin-settings/connectors?modal=add-custom-connector&connectorName=Japan%20Corporate%20%26%20Invoice%20Check&connectorUrl=https%3A%2F%2Fhoujin.mcp.sugu-kuru.co.jp%2Fmcp)) and confirm—no authentication required.
- **Claude Code (Plugin + Skills + Subagent, or Direct MCP)**:
  ```bash
  # Option A (Recommended): Install full plugin bundle (MCP connector + 4 workflow skills + kyb-auditor subagent)
  claude plugin install houjin-bangou --marketplace SUGUKURU-CO-LTD/mcp-houjin-bangou

  # Option B: Add the remote MCP server directly
  claude mcp add --transport http houjin-bangou https://houjin.mcp.sugu-kuru.co.jp/mcp
  ```
- **ChatGPT (Published Plugin)**:
  Open [**Japan Company & Invoice Check** on ChatGPT](https://chatgpt.com/plugins/plugin_asdk_app_6ad88b300a4c819195c181cb6cd456e2) and connect with one click (no authentication required).
- **Google Antigravity (AGY) & Gemini CLI**:
  ```bash
  agy plugin install https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou
  gemini extensions install https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou
  ```
- **Glama (Inspect & Test Online)**:
  Browse tools, inspect the TDQS quality score, or test the server online with MCP Inspector via the [Glama MCP Server listing](https://glama.ai/mcp/servers/SUGUKURU-CO-LTD/mcp-houjin-bangou) and [Glama MCP Connector](https://glama.ai/mcp/connectors/jp.co.sugu-kuru/mcp-houjin-bangou).

---

## Overview

An MCP server that enables Claude, ChatGPT, Cursor, Google Antigravity, VS Code Copilot, and any MCP-compatible client to:

1. **Look up a Japanese corporation** by its 13-digit National Corporate Number (`lookup_corporate_by_number`), returning published name, furigana, English name/address, head-office address, postal code, legal type, assignment/change dates, closure status/cause, successor corporate number (`successor_corporate_number`), and outdated-address flag (`address_may_be_outdated`).
2. **Search corporations by name** (`search_corporate_by_name`) with optional 2-digit JIS prefecture filter (`01`–`47`), cursor-based pagination, 2-stage exact/active-first ranking, and automatic expansion across half/full-width ASCII & spaces (`Apple Japan` ⇔ `Ａｐｐｌｅ　Ｊａｐａｎ`), old/new kanji (`野村証券` ⇔ `野村證券`, `高橋` ⇔ `髙橋`), small/large katakana (`キャノン` ⇔ `キヤノン`, `富士フィルム` ⇔ `富士フイルム`), Zengin half-width kana (`ｶ)ｽｸﾞｸﾙ`), registered English names, and hiragana-to-katakana (`すぐくる` → `スグクル`) in Hosted DB mode.
3. **Verify a Qualified Invoice Issuer** by registration number (`lookup_invoice_issuer`, `T` + 13 digits), with optional factual registration check as of a specified reference date (`reference_date` → `was_registered_on_reference_date`), multiple registration `periods`, and corporate `country` category.
4. **One-shot counterparty audit** (`verify_counterparty`) cross-checking a single invoice/contract's company name, address, 13-digit corporate number, `T`+13-digit registration number, and `reference_date` in one deterministic call (covering 75 old/new kanji variants, prefix/suffix kabu, Zengin kana, kanji street-block numerals, `hihyoji` address flag, merger predecessor/successor lineage, and JCT period validity—strictly factual, no tax advice, sole-proprietor PII masked).
5. **Batch corporate master enrichment** (`enrich_corporate_batch`) deduplicating and enriching up to 20 company names or 13-digit corporate numbers in one call using NTA Corporate Number data only (strictly no bulk JCT `T`-number lookups) with one-click TSV export.
6. **Validate check digits locally** (`validate_corporate_number`) with zero external network calls.
7. **Normalize fuzzy company names** (`normalize_company_name`) deterministically across Japanese corporate-name patterns (expansion and position swaps of `(株)` / `㈱` / `株式会社` and other legal entities, Zengin kana such as `ｶ)`, English-to-Japanese suffixes such as `K.K.` / `Co., Ltd.` / `LLC`, NFKC, 75 old-to-new kanji variants, IVS stripping, and whitespace canonicalization).

---

## Two Operating Modes

### 1. Hosted / PostgreSQL Mode (`DATA_SOURCE=db` — Remote Streamable HTTP)

- Serves all 7 tools (including `lookup_invoice_issuer`, full `verify_counterparty` invoice cross-check, and 2-stage `enrich_corporate_batch`) from a PostgreSQL 16 (`pg_trgm`) database populated monthly from the National Tax Agency's public bulk download datasets (all-records CSVs for Corporate Numbers and Qualified Invoice Issuers).
- Requires zero API keys for end users and does not use an NTA Web-API Application ID at runtime.
- Enforces `/mcp` `Origin` header allowlist verification, per-IP rate limiting (`Retry-After`), and 3-role database privilege separation (`houjin_admin`, `houjin_ingest`, `houjin_reader`).

### 2. Local / Self-Hosted Mode (Streamable HTTP or Single-Process STDIO)

- Runs locally either as a **stateless Streamable HTTP server** (default port `3001`) or as a **single-process STDIO server** (`--stdio` flag or `MCP_TRANSPORT=stdio`), using either:
  - **NTA Web-API mode (`DATA_SOURCE=web-api`, default)**: Uses your own NTA Web-API Application ID (`NTA_APPLICATION_ID`) for corporate number lookups, searches, corporate-side `verify_counterparty`, and `enrich_corporate_batch`. Note that Qualified Invoice Issuer (`T`+13-digit) database verification (`lookup_invoice_issuer` and invoice status in `verify_counterparty`) is not available in `web-api` mode (`DATA_UNAVAILABLE`) and requires `DATA_SOURCE=db` or the Hosted Edition.
  - **Local PostgreSQL mode (`DATA_SOURCE=db`)**: Connects to your own PostgreSQL 16 database (`DATABASE_URL`) migrated via `npm run db:migrate` and populated via the bundled ingestion CLI (`src/ingest/cli.ts`), enabling all 7 tools locally.

```bash
# Run as a local Streamable HTTP server (default port: 3001)
NTA_APPLICATION_ID="YOUR_NTA_APPLICATION_ID" npx @sugukuru/mcp-houjin-bangou

# Or run as a single-process STDIO MCP server (for local claude_desktop_config.json / CLI clients)
NTA_APPLICATION_ID="YOUR_NTA_APPLICATION_ID" npx @sugukuru/mcp-houjin-bangou --stdio
```

#### MCP Client Configuration Examples

##### Cursor (`.cursor/mcp.json` or `~/.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "houjin-bangou": {
      "type": "streamable-http",
      "url": "https://houjin.mcp.sugu-kuru.co.jp/mcp"
    }
  }
}
```

##### Claude Code (`.mcp.json` or `~/.claude.json`)
```json
{
  "mcpServers": {
    "houjin-bangou": {
      "type": "http",
      "url": "https://houjin.mcp.sugu-kuru.co.jp/mcp"
    }
  }
}
```

##### VS Code (`.vscode/mcp.json`)
```json
{
  "servers": {
    "houjin-bangou": {
      "type": "http",
      "url": "https://houjin.mcp.sugu-kuru.co.jp/mcp"
    }
  }
}
```

##### Claude Desktop (`claude_desktop_config.json` fallback)
Prefer adding `https://houjin.mcp.sugu-kuru.co.jp/mcp` via **Settings → Connectors** in Claude Desktop. If your environment requires `claude_desktop_config.json` (which expects a local `command` entry rather than a bare `url`), bridge via `mcp-remote`:
```json
{
  "mcpServers": {
    "houjin-bangou": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://houjin.mcp.sugu-kuru.co.jp/mcp"]
    }
  }
}
```

##### Local STDIO or Local HTTP Mode (Self-Hosted)
For single-process local execution in `claude_desktop_config.json` or any STDIO MCP client, pass `"--stdio"` with your `NTA_APPLICATION_ID` (or `DATA_SOURCE=db` + `DATABASE_URL`):
```json
{
  "mcpServers": {
    "houjin-bangou-local": {
      "command": "npx",
      "args": ["-y", "@sugukuru/mcp-houjin-bangou", "--stdio"],
      "env": {
        "NTA_APPLICATION_ID": "YOUR_NTA_APPLICATION_ID"
      }
    }
  }
}
```
Alternatively, after starting the local HTTP server (`http://localhost:3001/mcp`), connect using `"type": "streamable-http"` (Cursor) or `"type": "http"` (Claude Code / VS Code). See [`examples/`](examples/) for complete sample files.

---

## Tools (7)

| Tool | Purpose | Annotations (`readOnly` / `destructive` / `idempotent` / `openWorld`*) | Notes |
|---|---|---|---|
| `lookup_corporate_by_number` | Look up 1 corporation by 13-digit corporate number | `true` / `false` / `true` / `true` | Returns basic info, EN name/address, assignment/change dates, closure details, `successor_corporate_number`, and `address_may_be_outdated`. Linked to `ui://corporate-card/mcp-app.html`. |
| `search_corporate_by_name` | Search corporations by name & filters | `true` / `false` / `true` / `true` | Optional `prefecture` (`01`–`47`), `limit` (`1`–`20`), and `cursor`. Supports JP/EN/Zengin kana in Hosted DB mode. Linked to `ui://search-results/mcp-app.html`. |
| `lookup_invoice_issuer` | Look up Qualified Invoice Issuer by `T` + 13 digits | `true` / `false` / `true` / `true` | Optional `reference_date` (`YYYY-MM-DD`) returns `was_registered_on_reference_date` + `periods`. Requires Hosted Edition or `DATA_SOURCE=db`. Linked to `ui://corporate-card/mcp-app.html`. |
| `verify_counterparty` | 1-shot counterparty verification (name, address, corporate number, T-number, `reference_date`) | `true` / `false` / `true` / `true` | Deterministic diff check + merger predecessor/successor lineage + JCT validity & audit TSV copy. Linked to `ui://corporate-card/mcp-app.html`. |
| `enrich_corporate_batch` | Batch corporate master deduplication & enrichment (max 20 corporations) | `true` / `false` / `true` / `true` | Corporate Number public data ONLY (no bulk T-number lookups); 2-stage matching + 1-click TSV export. Linked to `ui://search-results/mcp-app.html`. |
| `validate_corporate_number` | Local Modulo-9 check-digit validation | `true` / `false` / `true` / `false` | Pure function; no DB or network access (both modes). |
| `normalize_company_name` | Deterministic Japanese company-name normalization | `true` / `false` / `true` / `false` | Pure function; extracts `normalized_name`, `legal_type`, and `search_query_optimized` (both modes). |

* **Note on `openWorld` annotation**:
`openWorldHint` is declared by the server for each tool as metadata and is not sent by clients.
- In accordance with directory submission guidelines for public/open-ended entities (v1.8+ specification), data lookup tools (`lookup_corporate_by_number`, `search_corporate_by_name`, `lookup_invoice_issuer`, `verify_counterparty`, `enrich_corporate_batch`) declare `openWorldHint: true` across both Hosted Edition and Local Mode.
- Pure calculation tools (`validate_corporate_number`, `normalize_company_name`) declare `openWorldHint: false` in both modes as they operate purely in memory without external data lookups.

---

## Prompts (4), MCP Apps UI Resources (2) & A2UI v1.0 Support

- **Prompts**:
  - `invoice-verification-check`: Verify a received invoice's `T`+13-digit registration number, transaction date (`reference_date`), and corporate existence/merger succession in one step, producing a factual accounting verification record (no tax advice; no personal contact fields).
  - `company-master-record`: Normalize a company name, search NTA records, and format a clean corporate master entry (strictly corporate data only; no personal contact fields).
  - `sales-list-enrichment`: Enrich a list of company names (up to 20 per request) with 13-digit corporate numbers and published head-office addresses.
  - `customer-master-dedup`: Detect duplicate customer master records caused by notation variants, mergers, or relocations.
- **MCP Apps UI Resources (`@modelcontextprotocol/ext-apps` v1.7 + ChatGPT `openai/outputTemplate`)**:
  - `ui://corporate-card/mcp-app.html`: Interactive card view for `lookup_corporate_by_number` (Corporate Card with corporate-number copy, **one-click TSV Vendor Master bulk copy** for Excel/ERP/kintone, core-name similar-company search, successor drill-down, and one-click Qualified Invoice cross-check + reference-date picker), `lookup_invoice_issuer` (Invoice Verification Card with corporate profile link), and `verify_counterparty` (Counterparty Audit Card with diff highlights).
  - `ui://search-results/mcp-app.html`: Responsive table/card view for `search_corporate_by_name` and `enrich_corporate_batch` with status filter pills, interactive `next_cursor` pagination, one-click TSV export, view-history back navigation, OS text-scale adaptation, and `updateModelContext` synchronization.
- **A2UI v1.0 Declarative UI Payloads (`application/a2ui+json`)**:
  - All 5 interactive workflows (`lookup_corporate_by_number`, `lookup_invoice_issuer`, `verify_counterparty`, `search_corporate_by_name`, `enrich_corporate_batch`) also emit standard [A2UI v1.0](https://a2ui.org/concepts/overview/) payloads (`[createSurface, updateComponents, updateDataModel]` targeting the official Basic Catalog with zero custom components) in `content[1]` (`type: "resource"`, `mimeType: "application/a2ui+json"`, `uri: "a2ui://houjin-bangou/<workflow>/<surfaceId>"`).
  - Every tool continues to return complete human-readable text (`content[0]`) and machine-readable `structuredContent`, so headless CLI or non-UI clients fulfill all workflows without breaking changes.

---

## Privacy, Security & Data Freshness

- **No input logging**: Corporate numbers, invoice registration numbers, and search queries are never written to application logs or leaked in error messages.
- **Sole proprietor protection**: For individual (sole proprietor) invoice issuers, personal names, trade names, and addresses are never imported into the database or returned by any tool—only the registration number (`T` + 13 digits), entity classification, and registration/cancellation/expiration dates are stored.
- **Monthly data refresh**: The hosted database is updated once per month (snapshot as of the end of the preceding month). Mid-month changes, revocations, or deletion requests (process code `99`) are reflected in the next monthly update. Every response includes `data_as_of`.
- **Factual lookup only**: Date comparisons (`was_registered_on_reference_date`) represent a mechanical comparison against published registration periods as of `data_as_of` and do not constitute tax or legal advice.

---

## Documentation

- [Getting Started](docs/getting-started.md)
- [API Reference](docs/api-reference.md)
- [Usage Cookbook](docs/usage-cookbook.md)
- [Architecture](docs/architecture.md)
- [MCP Apps UI Resources](docs/ui-resources.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Hosted Deployment Runbook](docs/deployment/hosted.md)
- [Database Roles & Privilege Separation](docs/deployment/db-roles.md)
- [Self-Hosting Guide](docs/deployment/self-hosting.md) / [Docker Guide](docs/deployment/docker.md) / [npx Quickstart](docs/deployment/npx-quickstart.md)
- [Prompt Injection Defense](docs/security/prompt-injection-defense.md)
- [Privacy Policy](docs/policy/privacy-policy.md) ([English](docs/policy/privacy-policy.en.md))
- [Terms of Service](docs/policy/terms-of-service.md) ([English](docs/policy/terms-of-service.en.md))
- [Architecture Decision Records](docs/adr/)
- [SECURITY](SECURITY.md) / [CONTRIBUTING](CONTRIBUTING.md) / [CODE OF CONDUCT](CODE_OF_CONDUCT.md)

---

## Attribution

- **Corporate Number Data**: National Tax Agency Corporate Number Publication Site (`https://www.houjin-bangou.nta.go.jp/`) — Public Data License v1.0 (公共データ利用規約 第1.0版)
- **Qualified Invoice Issuer Data**: National Tax Agency Qualified Invoice Issuer Publication Site (`https://www.invoice-kohyo.nta.go.jp/`) — Public Data License v1.0 (公共データ利用規約 第1.0版)
- **Web-API Disclaimer (Self-Hosted `web-api` mode)**:
  > このサービスは、国税庁法人番号システムWeb-API 機能を利用して取得した情報をもとに作成しているが、サービスの内容は国税庁によって保証されたものではない

## License & Maintainer

- **License**: MIT © 2026 SUGUKURU CO., LTD. (スグクル株式会社, Kagoshima, Japan)
- **Website**: [https://sugu-kuru.co.jp](https://sugu-kuru.co.jp)
- **Contact**: `info@sugu-kuru.co.jp`
