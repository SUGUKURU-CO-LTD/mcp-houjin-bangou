---
name: lookup-japan-corporate
description: "Look up Japanese corporations by 13-digit Corporate Number (法人番号) or search by company name (Japanese, English, or Zengin half-width kana), trace merger successor corporations, validate Modulo-9 check digits offline, and normalize Japanese company name notation variants."
argument-hint: "<company name or 13-digit corporate number> [prefecture]"
---

# Japanese Corporate Number Lookup, Name Search & Normalization

Use the `houjin-bangou` connector's seven read-only tools according to the user's goal:

## Tool Selection Guide

- **Single invoice / contract cross-check** (name + address + corporate number / T-number + date): Call **`verify_counterparty`** once.
- **2–20 corporations master enrichment**: Call **`enrich_corporate_batch`** (corporations only; no bulk T-numbers).
- **Known 13-digit corporate number**: Call **`lookup_corporate_by_number`** with `corporate_number` (13 half-width digits, no hyphens or `T` prefix). If `status` is `closed` and `successor_corporate_number` is present, call `lookup_corporate_by_number` on `successor_corporate_number` to trace the surviving merger entity.
- **Search by company name**: Call **`search_corporate_by_name`** with `name`, optional 2-digit JIS `prefecture` (`01`–`47`, e.g., Hokkaido=`01`, Tokyo=`13`, Aichi=`23`, Osaka=`27`, Fukuoka=`40`, Kagoshima=`46`), and `limit` (`1`–`20`). Use `next_cursor` for subsequent pages. Hosted DB mode expands full/half-width ASCII, 75 old/new kanji variants, small/large katakana, hiragana, Zengin kana (`ｶ)ｽｸﾞｸﾙ`), and registered English names automatically (1–2 character queries use prefix match; 3+ character queries use partial match).
- **Single Qualified Invoice T-number**: Call **`lookup_invoice_issuer`** with `registration_number` (`T` + 13 digits) and optional `reference_date` (`YYYY-MM-DD`).
- **Offline company-name normalization**: Call **`normalize_company_name`** (`raw_name`) to expand `(株)`/`㈱`/Zengin kana/English legal suffixes, normalize NFKC & 75 old-to-new kanji variants, and extract `search_query_optimized`.
- **Offline check-digit check only**: Call **`validate_corporate_number`** (`corporate_number`) to verify the Modulo-9 check digit without network calls (note: a valid check digit does not prove the corporation exists).

## Mandatory Compliance Rules

1. **Always include `data_as_of` and `attribution`**: Every answer presenting NTA public data must display the dataset snapshot date (`data_as_of`) and the exact `attribution` string returned by the tool.
2. **Protect personal data**: Never pass individual contact names, phone numbers, or email addresses into tool arguments. Sole-proprietor names, trade names, addresses, and domestic/foreign categories are intentionally omitted (`null`) in invoice responses.
3. **No bulk T-number enumeration**: Check `T`+13-digit invoice numbers only one by one as explicitly provided by the user. Note that `status: "not_found"` means no record in the `data_as_of` monthly snapshot and does not establish non-registration.
4. **No tax advice**: State only objective registration facts; never determine consumption tax input credit (仕入税額控除) eligibility, and direct tax-judgment questions to a certified public tax accountant (税理士) or tax office (税務署).
