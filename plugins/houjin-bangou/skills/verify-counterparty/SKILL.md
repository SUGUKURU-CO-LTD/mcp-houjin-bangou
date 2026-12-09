---
name: verify-counterparty
description: "Verify a single Japanese invoice, receipt, quotation, contract, or vendor onboarding record against National Tax Agency public data. Use when the user asks to check or cross-reference a Japanese counterparty's company name, address, 13-digit corporate number (法人番号), Qualified Invoice T-number (インボイス登録番号), merger lineage, or transaction-date registration status."
argument-hint: "<company name, corporate number, or T-number> [address] [YYYY-MM-DD]"
---

# Japanese Counterparty & Invoice One-Shot Verification

Follow this workflow to verify a single Japanese counterparty from an invoice, quotation, contract, or vendor application:

1. **Extract corporate fields only**:
   - Read the counterparty's company name (`name`), corporate address (`address`), 13-digit corporate number (`corporate_number`), Qualified Invoice registration number (`registration_number`, `T` + 13 digits), and transaction or invoice date (`reference_date`, `YYYY-MM-DD`).
   - Do **not** pass personal contact details (individual contact person names, phone numbers, email addresses, or private residential addresses) to any tool.
   - At least one of `name`, `corporate_number`, or `registration_number` is required.

2. **Call `verify_counterparty` in a single step**:
   - Pass all available fields from step 1 into `verify_counterparty` in one call instead of chaining separate search, corporate-number, and invoice tools.
   - `verify_counterparty` automatically handles 75 old/new kanji variants, prefix/suffix corporate legal types (`(株)` / `株式会社`), Zengin half-width katakana (`ｶ)ｽｸﾞｸﾙ`), registered English corporate names, kanji street-block numerals, merger predecessor/successor lineage, and JCT registration validity on `reference_date`.

3. **Present objective public facts clearly**:
   - Report `overall_status` (`verified`, `attention_required`, `discrepancy_detected`, `ambiguous`, or `not_found`), the resolved official corporate name, 13-digit corporate number, head-office location, active/closed status (plus any `successor_corporation` or `predecessor_corporation`), JCT registration status, `was_registered_on_reference_date`, and any items in `findings`.
   - If `corporate_resolution` is `ambiguous`, show the returned `candidates` and ask the user for a prefecture, address, or 13-digit corporate number to disambiguate.
   - For sole proprietors (`business_type: "individual"`), explain that personal names, trade names, addresses, and domestic/foreign categories are intentionally not stored or returned for privacy protection.
   - Always include `data_as_of` (corporate and invoice snapshot dates) and the exact `attribution` text returned by the tool without alteration.

4. **Strict compliance boundary (no tax advice)**:
   - Present only objective facts from the NTA public dataset as of `data_as_of`.
   - Note when `reference_date_after_data_as_of` is `true` that changes after `data_as_of` are not yet reflected in the monthly snapshot.
   - Never judge or advise whether consumption tax input credits (仕入税額控除) are deductible; state that deductibility depends on additional statutory requirements and recommend consulting a certified public tax accountant (税理士) or the competent tax office (税務署).
