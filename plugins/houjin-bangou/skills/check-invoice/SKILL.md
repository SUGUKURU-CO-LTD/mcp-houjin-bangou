---
name: check-invoice
description: "Check a single Japanese Qualified Invoice Issuer registration number (適格請求書発行事業者 T+13 digits / インボイス番号) and optional transaction reference date. Use when the user provides a T-number to confirm registration status, registration periods, cancellation or expiration dates, or corporate domestic/foreign classification."
argument-hint: "<T+13 digits> [YYYY-MM-DD]"
---

# Japanese Qualified Invoice Issuer (`T`+13 Digits) Verification

Follow this workflow when checking a Japanese Qualified Invoice Issuer registration number (`T` followed by 13 digits):

1. **Single explicit registration number only**:
   - Confirm the user has provided an explicit registration number (`T` + 13 half-width digits, such as `T9340001026142`). Strip hyphens or spaces if present and normalize full-width characters to `T` + 13 ASCII digits before calling the tool.
   - Never iterate through number ranges or compile lists of registered issuers. `lookup_invoice_issuer` is strictly for single-record exact-match verification.
   - If the user also mentions a company name or address from an invoice to cross-check against the T-number, prefer `verify_counterparty` so name, address, corporate status, and T-number validity are checked together.

2. **Call `lookup_invoice_issuer`**:
   - Pass `registration_number` and, if an invoice date or transaction date is known, `reference_date` in `YYYY-MM-DD` calendar format.

3. **Interpret and report results accurately**:
   - Report `status` (`registered`, `cancelled`, `expired`, or `not_found`), `business_type` (`corporation`, `individual`, `other`, or `unknown`), `periods` (chronological registration history), and `was_registered_on_reference_date` when `reference_date` was supplied.
   - For corporations and unincorporated associations (`business_type` is `corporation` or `other`), include `corporate_name`, `location` (when published), and `country` (`domestic`, `specified_foreign`, or `other_foreign`).
   - For sole proprietors (`business_type: "individual"`), `corporate_name`, `location`, and `country` are always `null` by privacy design; state only the registration status and dates.
   - If `status` is `not_found`, explain clearly that no matching record existed in the public dataset as of `data_as_of`—this does **not** prove the issuer is unregistered (for example, mid-month registrations appear in the next monthly dataset update).
   - If `reference_date` is later than `data_as_of`, note that cancellations or expirations occurring after `data_as_of` are not yet reflected.

4. **Mandatory attribution and tax-law disclaimer**:
   - Always include `data_as_of` and the verbatim `attribution` returned by the tool.
   - Do not determine whether a purchase qualifies for consumption tax input credit (仕入税額控除); state the registration facts only and advise consulting a certified public tax accountant (税理士) or tax office (税務署) for tax-credit eligibility.
