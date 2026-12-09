# Japan Corporate Number & Invoice Check (法人番号・インボイス照会)

![Japan Corporate Number & Invoice Check](./assets/logo.png)

Verify Japanese counterparties, 13-digit National Corporate Numbers (法人番号), merger predecessor and successor lineage, and Qualified Invoice Issuer registrations (適格請求書発行事業者 T+13 digits) directly inside Claude chat, Cowork, and Claude Code using public bulk datasets published by the National Tax Agency of Japan (NTA).

Operated independently by SUGUKURU CO., LTD. (スグクル株式会社) as a read-only, zero-authentication connector and workflow plugin.

## Install

Install from the Claude Plugin Directory, or in one step inside Claude Code (`v2.1.275+`):

```text
/plugin install houjin-bangou --marketplace SUGUKURU-CO-LTD/mcp-houjin-bangou
```

## Use It

Once installed and connected, Claude automatically uses this plugin when you verify a Japanese invoice, contract, vendor onboarding request, or customer master list. You can also invoke its workflow skills directly:

- `/houjin-bangou:verify-counterparty` — Audit a single Japanese invoice, quotation, or contract in one call across company name (including old kanji variants, prefix/suffix kabu, Zengin half-width kana, and English names), address, 13-digit corporate number, JCT T-number, and transaction reference date.
- `/houjin-bangou:check-invoice` — Check a single Qualified Invoice Issuer registration number (T followed by 13 digits) and confirm whether it was within an active registration period on a specific transaction date.
- `/houjin-bangou:enrich-companies` — Deduplicate and enrich up to 20 Japanese company names or corporate numbers at once from Corporate Number public data (corporations only; no bulk T-number lookups).
- `/houjin-bangou:lookup-japan-corporate` — Search Japanese corporations by name, look up 13-digit corporate numbers, trace merger successors, validate Modulo-9 check digits offline, or normalize fuzzy Japanese company names.

In Cowork and Claude Code, you can also delegate multi-record vendor audits to the read-only `houjin-bangou:kyb-auditor` subagent.

## Bundled MCP Connector

This plugin connects over HTTPS (`Streamable HTTP`) to the read-only remote MCP server at `https://houjin.mcp.sugu-kuru.co.jp/mcp` with no API key or user login required. It exposes seven read-only tools (`verify_counterparty`, `enrich_corporate_batch`, `lookup_corporate_by_number`, `search_corporate_by_name`, `lookup_invoice_issuer`, `validate_corporate_number`, and `normalize_company_name`), four MCP prompts, and two interactive MCP Apps UI views (`ui://corporate-card/mcp-app.html` and `ui://search-results/mcp-app.html`).

## Data Handling, Privacy, and Compliance

- **Data sent**: When Claude calls an online lookup tool, only the queried corporate name, corporate address, prefecture code, 13-digit corporate number, single JCT registration number (T+13 digits), or reference date is sent over HTTPS to `https://houjin.mcp.sugu-kuru.co.jp/mcp`. Do not enter personal contact details such as individual phone numbers, email addresses, or private residential addresses.
- **Zero query logging**: Queried corporate numbers, invoice registration numbers, company names, and addresses are never written to application logs. The service is stateless and uses no cookies or analytics trackers.
- **Sole-proprietor PII protection**: For sole proprietors in the NTA Qualified Invoice dataset, personal names, trade names, addresses, and domestic/foreign categories are never stored in our database or returned by any tool. T-number lookups are strictly single exact-match checks; bulk T-number queries are rejected.
- **Monthly dataset snapshot & factual scope**: Hosted public datasets are refreshed once per month from NTA public bulk CSV downloads. Every response includes the dataset snapshot date (`data_as_of`) and required NTA attribution. This service is an independent, unofficial factual lookup tool and does not provide tax consultation or determine eligibility for consumption tax input credits under Article 2 of the Certified Public Tax Accountant Act of Japan.

## Links

- Documentation: https://sugu-kuru.co.jp/en/mcp/houjin (Japanese: https://sugu-kuru.co.jp/mcp/houjin)
- Privacy Policy: https://sugu-kuru.co.jp/en/mcp/houjin/privacy (Japanese: https://sugu-kuru.co.jp/mcp/houjin/privacy)
- Terms of Service: https://sugu-kuru.co.jp/en/mcp/houjin/terms (Japanese: https://sugu-kuru.co.jp/mcp/houjin/terms)
- Source & Support: https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou
