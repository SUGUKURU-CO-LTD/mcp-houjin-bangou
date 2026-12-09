---
name: enrich-companies
description: "Deduplicate, normalize, and enrich a list of Japanese corporations (2 to 20 companies per batch) with 13-digit Corporate Numbers (法人番号), official corporate names, English names, postal codes, head-office addresses, and active/closed status. Use when cleaning CRM/ERP vendor or customer master lists or enriching sales/procurement company tables."
argument-hint: "<2 to 20 company names or 13-digit corporate numbers>"
---

# Batch Japanese Corporate Master Enrichment & Deduplication

Follow this workflow when the user provides a list, CSV, TSV, or table of multiple Japanese companies to clean, deduplicate, or enrich with 13-digit Corporate Numbers:

1. **Scope and privacy check before calling tools**:
   - Strip any personal contact columns (individual names, titles, phone numbers, email addresses) before calling MCP tools. Send only corporate identifiers (`name`, `corporate_number`, `prefecture`, `address_hint`).
   - `enrich_corporate_batch` operates **exclusively on National Tax Agency Corporate Number public data (corporations only)** and accepts **1 to 20 items per call**. Do not pass Qualified Invoice `T`+13-digit numbers to `enrich_corporate_batch` (bulk T-number lookups are prohibited to protect sole-proprietor privacy; if an item contains a corporate T-number and the user only wants corporate master data, ask before stripping `T` or verify individual invoices one at a time with `verify_counterparty`).
   - If the user has more than 20 corporations, split them into batches of up to 20 items per `enrich_corporate_batch` call.

2. **Call `enrich_corporate_batch`**:
   - For each company, populate `name` (supports kanji, kana, Zengin half-width kana like `ｶ)ｽｸﾞｸﾙ`, or registered English name), optional known 13-digit `corporate_number`, optional 2-digit JIS X 0401 `prefecture` code (`01`–`47`, e.g., Tokyo=`13`, Osaka=`27`, Fukuoka=`40`, Kagoshima=`46`), and optional `address_hint` (prefecture/city/street to disambiguate common company names).

3. **Format clean master output**:
   - Present a clear summary of `summary_counts` (`matched`, `ambiguous`, `not_found`, `invalid_input`) followed by a structured table (Markdown or TSV as requested) showing input name, status, 13-digit `corporate_number`, official `name`, `name_kana`, `post_code`, `location`, and registration `status` (`active` or `closed`, noting `successor_corporate_number` if merged/closed).
   - For `ambiguous` items, list the top returned `candidates` so the user can pick the right head-office location.
   - Always append `data_as_of` and the verbatim `attribution` text returned by the tool.
