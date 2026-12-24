/**
 * T6: verify_counterparty
 * 単一取引先の1ショット総合突合（社名・住所・法人番号・インボイスT番号・基準日有効性・閉鎖承継）
 *
 * 根拠 / Source:
 *   - 1件の請求書・契約書記載情報（社名・住所・法人番号・T番号・取引基準日）から公表事実を一括突合
 *   - 個人事業者（kind === '1'）の氏名・屋号・所在地・国内外区分は一切保持・返却・検索送信せず入力エコーもマスク
 *   - 税理士法第2条に配慮し、客観的な公表データの照合事実のみを返し、仕入税額控除の可否等の税務判断は非提供
 *   - クエリ入力値（社名・住所・番号）はアプリケーションログに一切記録しない
 */

import { z } from 'zod';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { NtaClient } from '../api/nta-client.js';
import type { McpLogger } from '../lib/mcp-logger.js';
import { NtaApiError, RateLimitError } from '../lib/errors.js';
import { extractTraceFromMcpExtra } from '../lib/trace-context.js';
import { normalizeAndValidateCorporateNumber } from '../domain/check-digit.js';
import {
  isValidCalendarDate,
  normalizeAndValidateInvoiceNumber,
} from '../domain/invoice-number.js';
import {
  decodeZenginKana,
  extractCorporateKindDetails,
  normalizeCompanyName,
  sanitizeCompanyNameInput,
} from '../domain/normalizer.js';
import {
  compareCounterpartyAddress,
  compareCounterpartyName,
  extractLeadingPrefecture,
  extractSpelledOutKanaKind,
  hasExplicitCorporateKeyword,
  sanitizeAddressInput,
  type CounterpartyFieldMatchStatus,
} from '../domain/counterparty-matcher.js';
import { getToolAnnotations, type DataSourceMode } from '../domain/tool-annotations.js';
import {
  resolveCorporateCandidates,
  toHalfWidthAscii,
  type CorporationInfo,
  type DbCorporateDataProvider,
} from '../repository/corporate-repository.js';
import type {
  DbInvoiceDataProvider,
  InvoiceCountryCategory,
  LookupInvoiceIssuerResult,
} from '../repository/invoice-repository.js';
import {
  CorporationInfoSchema,
  mapNtaRawCorporationToOutput,
  toStrictCorporationInfoOutput,
} from './lookup-by-number.js';
import { SearchResultItemSchema } from './search-by-name.js';
import {
  createErrorResponse,
  createSuccessResponse,
  createSuccessResponseWithA2ui,
  formatAttributionLine,
  INVOICE_TAX_DISCLAIMER,
  MISSING_DB_PROVIDER_MESSAGE,
  MISSING_NTA_CLIENT_MESSAGE,
  NTA_CORPORATE_HOST_ATTRIBUTION,
  NTA_CORPORATE_WEB_API_ATTRIBUTION,
  type ToolErrorResponse,
  type ToolSuccessResponse,
} from '../lib/tool-response.js';
import { buildCounterpartyCardA2ui } from '../a2ui/index.js';
import { Result } from '../lib/result.js';

const InputSchema = z
  .object({
    name: z
      .string()
      .max(300, '取引先名は300文字以内で指定してください')
      .optional()
      .describe(
        "Counterparty corporate name on the invoice or contract (e.g., '（株）スグクル', 'ｶ)ｽｸﾞｸﾙ', 'SUGUKURU CO., LTD.'). Do not input personal names.",
      ),
    address: z
      .string()
      .max(300, '所在地は300文字以内で指定してください')
      .optional()
      .describe(
        "Counterparty address on the invoice or contract (optional postal code prefix allowed, e.g., '〒899-4332 鹿児島県霧島市国分中央1-2-32'). Do not input private residential addresses.",
      ),
    corporate_number: z
      .string()
      .max(30, '法人番号は13桁の数字で指定してください')
      .optional()
      .describe("Optional 13-digit Japanese national corporate number (e.g., '9340001026142')"),
    registration_number: z
      .string()
      .max(30, '登録番号は T + 13桁の数字で指定してください')
      .optional()
      .describe(
        "Optional Qualified Invoice Issuer registration number ('T' followed by 13 digits, e.g., 'T9340001026142')",
      ),
    reference_date: z
      .string()
      .regex(
        /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/,
        '基準日は YYYY-MM-DD 形式で指定してください / Reference date must be in YYYY-MM-DD format',
      )
      .optional()
      .describe(
        "Optional transaction/invoice reference date in 'YYYY-MM-DD' format to verify JCT registration period validity",
      ),
  })
  .strict();

const FieldMatchStatusSchema = z.enum([
  'exact',
  'normalized_match',
  'partial_match',
  'predecessor_match',
  'mismatch',
  'not_provided',
  'not_applicable',
]);

const FieldComparisonSchema = z
  .object({
    status: FieldMatchStatusSchema,
    input_value: z.string().nullable(),
    official_value: z.string().nullable(),
    differences: z.array(z.string()),
  })
  .strict();

const InvoicePeriodSchema = z
  .object({
    registration_date: z.string(),
    cancellation_date: z.string().nullable(),
    expiration_date: z.string().nullable(),
  })
  .strict();

const CounterpartyInvoiceSummarySchema = z
  .object({
    lookup_source: z.enum([
      'explicit',
      'derived_from_corporate_number',
      'unavailable_in_web_api',
      'not_performed',
    ]),
    queried_registration_number: z.string().nullable(),
    status: z.enum(['registered', 'cancelled', 'expired', 'not_found', 'unavailable']),
    business_type: z.enum(['corporation', 'individual', 'other', 'unknown']),
    country: z.enum(['domestic', 'specified_foreign', 'other_foreign']).nullable(),
    registration_date: z.string().nullable(),
    cancellation_date: z.string().nullable(),
    expiration_date: z.string().nullable(),
    periods: z.array(InvoicePeriodSchema),
    corporate_name: z.string().nullable(),
    location: z.string().nullable(),
    was_registered_on_reference_date: z.boolean().nullable(),
  })
  .strict();

export const VerifyCounterpartyOutputSchema = z
  .object({
    overall_status: z
      .enum(['verified', 'attention_required', 'discrepancy_detected', 'ambiguous', 'not_found'])
      .describe('Deterministic factual verification summary across corporate and invoice records'),
    corporate_resolution: z
      .enum(['resolved', 'ambiguous', 'not_found', 'not_applicable'])
      .describe('Resolution outcome against NTA corporate number dataset'),
    input: z
      .object({
        name: z.string().nullable(),
        address: z.string().nullable(),
        corporate_number: z.string().nullable(),
        registration_number: z.string().nullable(),
        reference_date: z.string().nullable(),
      })
      .strict()
      .describe(
        'Normalized input echo for UI re-verification; name and address are masked to null for sole proprietors',
      ),
    corporation: CorporationInfoSchema.nullable().describe(
      'Resolved published corporate record when corporate_resolution is resolved',
    ),
    successor_corporation: CorporationInfoSchema.nullable().describe(
      'Published record of the succeeding corporation when the resolved corporation is closed with a successor_corporate_number',
    ),
    predecessor_corporation: CorporationInfoSchema.nullable().describe(
      'Published record of a merged/closed predecessor corporation when input.name matched a former entity succeeded by the resolved corporation',
    ),
    candidates: z
      .array(SearchResultItemSchema)
      .describe('Candidate corporate records (up to 5) when corporate_resolution is ambiguous'),
    invoice: CounterpartyInvoiceSummarySchema.describe(
      'Qualified Invoice Issuer verification result (single-record lookup)',
    ),
    name_match: FieldComparisonSchema.describe('Deterministic comparison result for company name'),
    address_match: FieldComparisonSchema.describe('Deterministic comparison result for address'),
    findings: z
      .array(z.string())
      .describe('Objective factual observations and differences detected during verification'),
    reference_date_after_data_as_of: z
      .boolean()
      .describe(
        'True if reference_date is later than invoice_data_as_of (post-snapshot cancellations/expirations not yet reflected)',
      ),
    corporate_data_as_of: z
      .string()
      .nullable()
      .describe('Dataset snapshot date for corporate records (YYYY-MM-DD) if queried'),
    invoice_data_as_of: z
      .string()
      .nullable()
      .describe('Dataset snapshot date for invoice issuer records (YYYY-MM-DD) if queried'),
    data_as_of: z
      .string()
      .nullable()
      .describe(
        'Primary dataset snapshot date (YYYY-MM-DD); null if unavailable (e.g., Web-API 404)',
      ),
    attribution: z.string().describe('Required NTA attribution notice(s)'),
    tax_disclaimer: z
      .string()
      .describe('Notice that this tool provides public facts only and no tax judgment'),
  })
  .strict();

export type VerifyCounterpartyInput = z.infer<typeof InputSchema>;
export type VerifyCounterpartyOutput = z.infer<typeof VerifyCounterpartyOutputSchema>;

const DESCRIPTION =
  "請求書・契約書1件の取引先情報（商号・所在地・法人番号・T番号・取引基準日）を国税庁公表データと1ショットで突合します。One-shot KYB & AP audit for a single Japanese counterparty: pass at least one of name, corporate_number, or registration_number (plus optional address and reference_date) to cross-check official name (75 kanji variants, prefix/suffix kabu, Zengin kana, English name), address (kanji block numerals and hihyoji flag), active/closed status, merger predecessor/successor lineage, and JCT T-number validity on reference_date (auto-deriving 'T'+corporate_number for corporations in DB mode when registration_number is omitted). Masks sole-proprietor PII to null, provides objective public facts only (no tax advice), and returns INVALID_INPUT on malformed numbers/dates or DATA_UNAVAILABLE for non-corporate T-numbers without DB.";

export interface VerifyCounterpartyDeps {
  ntaClient?: NtaClient;
  dbProvider?: DbCorporateDataProvider;
  invoiceDbProvider?: DbInvoiceDataProvider;
  dataSource?: DataSourceMode;
  logger: McpLogger;
}

function isPureLatin(text: string): boolean {
  const ascii = toHalfWidthAscii(text);
  return /[A-Za-z]/.test(ascii) && !/[\u3040-\u30FF\u4E00-\u9FFF]/.test(ascii);
}

function strictOutputToCorporationInfo(
  out: z.infer<typeof CorporationInfoSchema>,
): CorporationInfo {
  const succ = out.successor_corporate_number ?? null;
  const info = {
    ...out,
    successor_corporate_number: succ,
    successorCorporateNumber: succ,
  } as CorporationInfo;
  Object.defineProperty(info, 'successorCorporateNumber', {
    value: succ,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return info;
}

const OVERALL_STATUS_LABELS: Record<VerifyCounterpartyOutput['overall_status'], string> = {
  verified: '照合一致（公表事実確認済）',
  attention_required: '要確認（表記差・留意事項あり）',
  discrepancy_detected: '相違あり（要確認）',
  ambiguous: '候補複数（一意特定不可）',
  not_found: '該当データなし',
};

const COUNTRY_LABELS: Record<InvoiceCountryCategory, string> = {
  domestic: '国内事業者',
  specified_foreign: '特定国外事業者',
  other_foreign: '特定国外事業者以外の国外事業者',
};

/**
 * 将来日付の登録予定・失効予定・取消予定を非破壊の findings 注記として収集する（v1.9 互換維持）。
 */
function collectFutureInvoiceDateFindings(
  inv: {
    status: string;
    registration_date: string | null;
    cancellation_date: string | null;
    expiration_date: string | null;
    periods: ReadonlyArray<{ registration_date: string }>;
  },
  dataAsOf: string | null,
): string[] {
  if (inv.status !== 'registered' || !dataAsOf) return [];
  const notices: string[] = [];
  const firstFutureRegDate =
    inv.periods.length > 0 && inv.periods.every((p) => p.registration_date > dataAsOf)
      ? inv.periods[0]?.registration_date
      : inv.periods.length === 0 &&
          inv.registration_date !== null &&
          inv.registration_date > dataAsOf
        ? inv.registration_date
        : null;
  if (firstFutureRegDate !== null && firstFutureRegDate !== undefined) {
    notices.push(
      `登録年月日（${firstFutureRegDate}）はインボイス公表データ基準日（${dataAsOf}）より将来の登録予定日です（データ基準日時点では登録効力は未発生です）`,
    );
  }
  if (inv.expiration_date !== null && inv.expiration_date > dataAsOf) {
    notices.push(
      `インボイス登録はデータ基準日（${dataAsOf}）時点では有効ですが、将来の失効予定日（${inv.expiration_date}）が公表されています`,
    );
  }
  if (inv.cancellation_date !== null && inv.cancellation_date > dataAsOf) {
    notices.push(
      `インボイス登録はデータ基準日（${dataAsOf}）時点では有効ですが、将来の取消予定日（${inv.cancellation_date}）が公表されています`,
    );
  }
  return notices;
}

function buildSummaryText(out: VerifyCounterpartyOutput): string {
  const lines: string[] = [];
  const targetLabel =
    out.corporation?.name ??
    out.invoice.corporate_name ??
    out.input.name ??
    out.input.registration_number ??
    out.input.corporate_number ??
    '指定取引先';

  lines.push(
    `【取引先突合結果: ${OVERALL_STATUS_LABELS[out.overall_status]}】 対象: ${targetLabel}`,
  );

  if (out.corporation) {
    const corp = out.corporation;
    const statusStr =
      corp.status === 'active'
        ? '登記中 (active)'
        : `閉鎖 (closed${corp.close_date ? ` / 閉鎖日: ${corp.close_date}` : ''}${corp.close_cause ? ` / 事由: ${corp.close_cause}` : ''})`;
    lines.push(
      `法人番号: ${corp.corporate_number} / 正式商号: ${corp.name}${corp.en_name ? ` (${corp.en_name})` : ''}`,
      `本店所在地: ${corp.location} / 状態: ${statusStr}`,
    );
    if (out.successor_corporation) {
      lines.push(
        `承継先法人: ${out.successor_corporation.name}（法人番号: ${out.successor_corporation.corporate_number}, 状態: ${out.successor_corporation.status}）`,
      );
    } else if (corp.successor_corporate_number) {
      lines.push(`承継先法人番号: ${corp.successor_corporate_number}`);
    }
    if (out.predecessor_corporation) {
      lines.push(
        `合併承継元（旧法人）一致: ${out.predecessor_corporation.name}（法人番号: ${out.predecessor_corporation.corporate_number}）`,
      );
    }
  } else if (out.corporate_resolution === 'ambiguous') {
    lines.push(
      `法人特定: 同名または類似の候補法人が ${out.candidates.length} 件あります。所在地・法人番号で絞り込んでください。`,
    );
  } else if (out.corporate_resolution === 'not_found') {
    lines.push('法人特定: 該当する公表法人データは見つかりませんでした。');
  }

  if (out.invoice.lookup_source !== 'not_performed') {
    if (out.invoice.lookup_source === 'unavailable_in_web_api') {
      lines.push(
        `インボイス確認 (${out.invoice.queried_registration_number ?? '-'}): ローカル web-api モードではインボイス公表DB未接続のため未照会（ホスト版または DATA_SOURCE=db をご利用ください）`,
      );
    } else {
      const inv = out.invoice;
      const bTypeMap = {
        corporation: '法人',
        individual: '個人事業者（氏名・所在地非表示）',
        other: '人格のない社団等',
        unknown: '不明',
      } as const;
      lines.push(
        `インボイス登録 (${inv.queried_registration_number ?? '-'}): ${inv.status} / 区分: ${bTypeMap[inv.business_type]}${inv.country ? ` / ${COUNTRY_LABELS[inv.country]}` : ''}`,
      );
      if (out.input.reference_date && inv.was_registered_on_reference_date !== null) {
        lines.push(
          inv.was_registered_on_reference_date
            ? `基準日（${out.input.reference_date}）時点: 有効な登録期間内`
            : `基準日（${out.input.reference_date}）時点: 有効な登録期間外`,
        );
      }
      if (out.reference_date_after_data_as_of && out.invoice_data_as_of) {
        lines.push(
          `※基準日（${out.input.reference_date}）はインボイスデータ基準日（${out.invoice_data_as_of}）より後の日付のため、基準日以降の取消・失効等は未反映です。`,
        );
      }
    }
  }

  if (out.findings.length > 0) {
    lines.push('確認事項・差異:');
    for (const f of out.findings) {
      lines.push(`- ${f}`);
    }
  }

  const asOfParts: string[] = [];
  if (out.corporate_data_as_of) asOfParts.push(`法人: ${out.corporate_data_as_of}`);
  if (out.invoice_data_as_of) asOfParts.push(`インボイス: ${out.invoice_data_as_of}`);
  lines.push(
    `データ時点: ${asOfParts.length > 0 ? asOfParts.join(' / ') : (out.data_as_of ?? '不明')}`,
  );

  for (const attrLine of out.attribution.split('\n').filter(Boolean)) {
    lines.push(formatAttributionLine(attrLine));
  }
  lines.push(out.tax_disclaimer);

  return lines.join('\n');
}

export function registerVerifyCounterpartyTool(
  server: McpServer,
  deps: VerifyCounterpartyDeps,
): void {
  const isDb =
    deps.dataSource === 'db' || (deps.dbProvider !== undefined && deps.ntaClient === undefined);
  const annotations = getToolAnnotations('verify_counterparty', isDb ? 'db' : 'web-api');

  const respondWithA2ui = (
    summary: string,
    structured: VerifyCounterpartyOutput,
    traceId: string,
  ): ToolSuccessResponse<VerifyCounterpartyOutput> => {
    try {
      const a2uiResource = buildCounterpartyCardA2ui(structured);
      return createSuccessResponseWithA2ui(summary, structured, a2uiResource);
    } catch (err) {
      deps.logger.error('a2ui_build_failed', {
        tool: 'verify_counterparty',
        error_type: err instanceof Error ? err.name : 'unknown_error',
        trace_id: traceId,
      });
      return createSuccessResponse(summary, structured);
    }
  };

  registerAppTool(
    server,
    'verify_counterparty',
    {
      title: annotations.title,
      description: DESCRIPTION,
      inputSchema: InputSchema,
      outputSchema: VerifyCounterpartyOutputSchema,
      _meta: {
        ui: {
          resourceUri: 'ui://corporate-card/mcp-app.html',
          visibility: ['model', 'app'],
        },
        'openai/outputTemplate': 'ui://corporate-card/mcp-app.html',
      },
      annotations: {
        title: annotations.title,
        readOnlyHint: annotations.readOnlyHint,
        destructiveHint: annotations.destructiveHint,
        idempotentHint: annotations.idempotentHint,
        openWorldHint: annotations.openWorldHint,
      },
    },
    async (
      args,
      extra,
    ): Promise<ToolSuccessResponse<VerifyCounterpartyOutput> | ToolErrorResponse> => {
      const startTime = performance.now();
      const trace = extractTraceFromMcpExtra(extra);

      // 1. 入力の検証・正規化（ログには入力値を一切残さない）
      let sanitizedName: string | null = null;
      if (args.name !== undefined && args.name !== '') {
        const nameRes = sanitizeCompanyNameInput(args.name);
        if (!nameRes.ok) {
          if (nameRes.reason === 'control_char') {
            deps.logger.warn('tool_access', {
              tool: 'verify_counterparty',
              count: 0,
              duration_ms: Math.round(performance.now() - startTime),
              error_type: 'invalid_control_char',
              trace_id: trace.traceContext.traceId,
            });
            return createErrorResponse('INVALID_INPUT', '取引先名に制御文字は指定できません。');
          }
          sanitizedName = null;
        } else {
          sanitizedName = nameRes.sanitized;
        }
      }

      let sanitizedAddress: string | null = null;
      if (args.address !== undefined && args.address !== '') {
        const addrRes = sanitizeAddressInput(args.address);
        if (!addrRes.ok) {
          if (addrRes.reason === 'control_char') {
            deps.logger.warn('tool_access', {
              tool: 'verify_counterparty',
              count: 0,
              duration_ms: Math.round(performance.now() - startTime),
              error_type: 'invalid_control_char',
              trace_id: trace.traceContext.traceId,
            });
            return createErrorResponse('INVALID_INPUT', '所在地に制御文字は指定できません。');
          }
          sanitizedAddress = null;
        } else {
          sanitizedAddress = addrRes.sanitized;
        }
      }

      let normalizedCorpNum: string | null = null;
      if (args.corporate_number !== undefined && args.corporate_number.trim() !== '') {
        const cnRes = normalizeAndValidateCorporateNumber(args.corporate_number);
        if (!cnRes.isValid) {
          deps.logger.warn('tool_access', {
            tool: 'verify_counterparty',
            count: 0,
            duration_ms: Math.round(performance.now() - startTime),
            error_type: cnRes.reason,
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse(
            'INVALID_INPUT',
            cnRes.reason === 'check_digit_mismatch'
              ? '法人番号のチェックデジットが一致しません。入力された13桁の番号をご確認ください。'
              : '法人番号は13桁の数字で指定してください。',
          );
        }
        normalizedCorpNum = cnRes.normalized;
      }

      let normalizedRegNum: { normalized: string; corporateNumberPart: string } | null = null;
      if (args.registration_number !== undefined && args.registration_number.trim() !== '') {
        const invRes = normalizeAndValidateInvoiceNumber(args.registration_number);
        if (!invRes.isValid) {
          deps.logger.warn('tool_access', {
            tool: 'verify_counterparty',
            count: 0,
            duration_ms: Math.round(performance.now() - startTime),
            error_type: invRes.reason,
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse(
            'INVALID_INPUT',
            '適格請求書発行事業者の登録番号は T + 13桁の数字で指定してください。',
          );
        }
        normalizedRegNum = {
          normalized: invRes.normalized,
          corporateNumberPart: invRes.corporateNumberPart,
        };
      }

      const refDate = args.reference_date?.trim() || null;
      if (refDate !== null && !isValidCalendarDate(refDate)) {
        deps.logger.warn('tool_access', {
          tool: 'verify_counterparty',
          count: 0,
          duration_ms: Math.round(performance.now() - startTime),
          error_type: 'invalid_reference_date',
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse(
          'INVALID_INPUT',
          `基準日に実在しない日付（${refDate}）が指定されています。有効なカレンダー日付を YYYY-MM-DD 形式で指定してください。`,
        );
      }

      if (sanitizedName === null && normalizedCorpNum === null && normalizedRegNum === null) {
        deps.logger.warn('tool_access', {
          tool: 'verify_counterparty',
          count: 0,
          duration_ms: Math.round(performance.now() - startTime),
          error_type: 'missing_identifier_or_name',
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse(
          'INVALID_INPUT',
          '突合対象の取引先名（name）、法人番号（corporate_number）、またはインボイス登録番号（registration_number）のいずれか1つ以上を指定してください。',
        );
      }

      const isRegCorpCheckDigitValid =
        normalizedRegNum !== null &&
        normalizeAndValidateCorporateNumber(normalizedRegNum.corporateNumberPart).isValid;
      const nameHasCorporateKeyword =
        sanitizedName !== null && hasExplicitCorporateKeyword(sanitizedName);

      // 2. 非法人 T番号のプライバシー保護ゲート（インボイスDB未接続時は個人名を /4/name や部分一致検索へ流さない）
      if (
        (!isDb || !deps.invoiceDbProvider) &&
        normalizedRegNum !== null &&
        !isRegCorpCheckDigitValid &&
        normalizedCorpNum === null &&
        !nameHasCorporateKeyword
      ) {
        deps.logger.warn('tool_access', {
          tool: 'verify_counterparty',
          count: 0,
          duration_ms: Math.round(performance.now() - startTime),
          error_type: 'DATA_UNAVAILABLE',
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse(
          'DATA_UNAVAILABLE',
          '法人番号以外のインボイス登録番号（個人事業者・人格のない社団等）の照会にはインボイス公表データ取込済みの DATA_SOURCE=db またはホスト版（https://houjin.mcp.sugu-kuru.co.jp/mcp）をご利用ください（個人情報保護のため外部 Web-API への氏名検索送信は行いません）。',
        );
      }
      if (!isDb && !deps.ntaClient) {
        return createErrorResponse('DATA_UNAVAILABLE', MISSING_NTA_CLIENT_MESSAGE);
      }
      if (isDb && !deps.dbProvider) {
        deps.logger.error('tool_access', {
          tool: 'verify_counterparty',
          duration_ms: Math.round(performance.now() - startTime),
          error_type: 'DATA_UNAVAILABLE',
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse('DATA_UNAVAILABLE', MISSING_DB_PROVIDER_MESSAGE);
      }

      const findings: string[] = [];
      let corporateDataAsOf: string | null = null;
      let invoiceDataAsOf: string | null = null;
      const attributions = new Set<string>();

      // DB モードでは 0件・該当なし時を含め corporate_data_as_of を先行取得
      if (isDb && deps.dbProvider) {
        const activeAsOfRes = await deps.dbProvider.getActiveDataAsOf();
        if (!activeAsOfRes.ok) {
          deps.logger.error('tool_access', {
            tool: 'verify_counterparty',
            duration_ms: Math.round(performance.now() - startTime),
            error_type: activeAsOfRes.error.code,
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse(
            activeAsOfRes.error.code === 'INVALID_INPUT' ? 'INVALID_INPUT' : 'DATA_UNAVAILABLE',
            activeAsOfRes.error.message,
          );
        }
        corporateDataAsOf = activeAsOfRes.value;
      }

      // 3. 明示指定された registration_number の先行照会（DBモード）
      let explicitInvoiceResult: LookupInvoiceIssuerResult | null = null;
      if (isDb && normalizedRegNum !== null && deps.invoiceDbProvider) {
        const invRes = await deps.invoiceDbProvider.lookupByRegistrationNumber(
          normalizedRegNum.normalized,
          refDate ?? undefined,
        );
        if (!invRes.ok) {
          deps.logger.error('tool_access', {
            tool: 'verify_counterparty',
            duration_ms: Math.round(performance.now() - startTime),
            error_type: invRes.error.code,
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse(invRes.error.code, invRes.error.message);
        }
        explicitInvoiceResult = invRes.value;
        invoiceDataAsOf = explicitInvoiceResult.data_as_of;
        attributions.add(explicitInvoiceResult.attribution);
      }

      // 3a. 個人事業者（business_type === 'individual'）または人格区分不明（'unknown' かつ status !== 'not_found'）の場合は法人検索・商号/住所比較を一切行わず入力エコーもマスク
      if (
        explicitInvoiceResult?.business_type === 'individual' ||
        (explicitInvoiceResult !== null &&
          explicitInvoiceResult.status !== 'not_found' &&
          explicitInvoiceResult.business_type === 'unknown')
      ) {
        const refAfterAsOf =
          refDate !== null && invoiceDataAsOf !== null && refDate > invoiceDataAsOf;
        const hasCorpNumberConflict = normalizedCorpNum !== null;
        const hasCorporateKindConflict =
          nameHasCorporateKeyword && explicitInvoiceResult.business_type === 'individual';

        if (hasCorpNumberConflict) {
          findings.push(
            `指定された法人番号（${normalizedCorpNum}）に対し、登録番号（${explicitInvoiceResult.registration_number}）は個人事業者の登録番号であり一致しません`,
          );
        }
        if (hasCorporateKindConflict) {
          findings.push(
            `入力された名称には法人格が含まれていますが、指定された登録番号（${explicitInvoiceResult.registration_number}）は個人事業者の登録です`,
          );
        }
        if (explicitInvoiceResult.status === 'cancelled') {
          findings.push(
            `インボイス登録は取消済です（取消年月日: ${explicitInvoiceResult.cancellation_date ?? '不明'}）`,
          );
        } else if (explicitInvoiceResult.status === 'expired') {
          findings.push(
            `インボイス登録は失効済です（失効年月日: ${explicitInvoiceResult.expiration_date ?? '不明'}）`,
          );
        } else {
          findings.push(
            ...collectFutureInvoiceDateFindings(explicitInvoiceResult, invoiceDataAsOf),
          );
        }
        if (refDate !== null && explicitInvoiceResult.was_registered_on_reference_date === false) {
          findings.push(`基準日（${refDate}）時点では有効な登録期間外です`);
        }
        if (refAfterAsOf) {
          findings.push(
            `基準日（${refDate}）はインボイス公表データ基準日（${invoiceDataAsOf}）より後の日付のため、基準日以降の異動は未反映です`,
          );
        }
        findings.push(
          '個人事業者のため、個人情報保護および公表サイト利用規約に基づき氏名・屋号・所在地・国内外区分は保持・照合・表示しません',
        );

        const overallStatus: VerifyCounterpartyOutput['overall_status'] =
          hasCorpNumberConflict ||
          hasCorporateKindConflict ||
          explicitInvoiceResult.status === 'cancelled' ||
          explicitInvoiceResult.status === 'expired' ||
          explicitInvoiceResult.was_registered_on_reference_date === false
            ? 'discrepancy_detected'
            : refAfterAsOf
              ? 'attention_required'
              : 'verified';

        const output: VerifyCounterpartyOutput = {
          overall_status: overallStatus,
          corporate_resolution: 'not_applicable',
          input: {
            name: null,
            address: null,
            corporate_number: normalizedCorpNum,
            registration_number: normalizedRegNum?.normalized ?? null,
            reference_date: refDate,
          },
          corporation: null,
          successor_corporation: null,
          predecessor_corporation: null,
          candidates: [],
          invoice: {
            lookup_source: 'explicit',
            queried_registration_number: explicitInvoiceResult.registration_number,
            status: explicitInvoiceResult.status,
            business_type: explicitInvoiceResult.business_type,
            country: null,
            registration_date: explicitInvoiceResult.registration_date,
            cancellation_date: explicitInvoiceResult.cancellation_date,
            expiration_date: explicitInvoiceResult.expiration_date,
            periods: explicitInvoiceResult.periods,
            corporate_name: null,
            location: null,
            was_registered_on_reference_date:
              explicitInvoiceResult.was_registered_on_reference_date,
          },
          name_match: {
            status: 'not_applicable',
            input_value: null,
            official_value: null,
            differences: [],
          },
          address_match: {
            status: 'not_applicable',
            input_value: null,
            official_value: null,
            differences: [],
          },
          findings,
          reference_date_after_data_as_of: refAfterAsOf,
          corporate_data_as_of: corporateDataAsOf,
          invoice_data_as_of: invoiceDataAsOf,
          data_as_of: invoiceDataAsOf ?? corporateDataAsOf,
          attribution: Array.from(attributions).join('\n'),
          tax_disclaimer: INVOICE_TAX_DISCLAIMER,
        };

        deps.logger.info('tool_access', {
          tool: 'verify_counterparty',
          count: 1,
          duration_ms: Math.round(performance.now() - startTime),
          trace_id: trace.traceContext.traceId,
        });
        return respondWithA2ui(buildSummaryText(output), output, trace.traceContext.traceId);
      }

      // 3b. 人格のない社団等・法人番号を持たない外国法人等（kind === '2': business_type === 'other' または非法人番号形式の 'corporation'）かつ corporate_number 未指定時は invoice 公表名称・所在地と比較
      if (
        (explicitInvoiceResult?.business_type === 'other' ||
          (explicitInvoiceResult?.business_type === 'corporation' && !isRegCorpCheckDigitValid)) &&
        normalizedCorpNum === null
      ) {
        const safeCountry: InvoiceCountryCategory | null = explicitInvoiceResult.country ?? null;
        const nameComp = compareCounterpartyName(
          sanitizedName,
          explicitInvoiceResult.corporate_name,
        );
        const addrComp = compareCounterpartyAddress(
          sanitizedAddress,
          explicitInvoiceResult.location,
        );
        const refAfterAsOf =
          refDate !== null && invoiceDataAsOf !== null && refDate > invoiceDataAsOf;

        for (const d of nameComp.differences) findings.push(`名称: ${d}`);
        for (const d of addrComp.differences) findings.push(`所在地: ${d}`);
        if (explicitInvoiceResult.status === 'cancelled') {
          findings.push(
            `インボイス登録は取消済です（取消年月日: ${explicitInvoiceResult.cancellation_date ?? '不明'}）`,
          );
        } else if (explicitInvoiceResult.status === 'expired') {
          findings.push(
            `インボイス登録は失効済です（失効年月日: ${explicitInvoiceResult.expiration_date ?? '不明'}）`,
          );
        } else {
          findings.push(
            ...collectFutureInvoiceDateFindings(explicitInvoiceResult, invoiceDataAsOf),
          );
        }
        if (refDate !== null && explicitInvoiceResult.was_registered_on_reference_date === false) {
          findings.push(`基準日（${refDate}）時点では有効な登録期間外です`);
        }
        if (refAfterAsOf) {
          findings.push(
            `基準日（${refDate}）はインボイス公表データ基準日（${invoiceDataAsOf}）より後の日付のため、基準日以降の異動は未反映です`,
          );
        }

        const hasDiscrepancy =
          explicitInvoiceResult.status === 'cancelled' ||
          explicitInvoiceResult.status === 'expired' ||
          explicitInvoiceResult.was_registered_on_reference_date === false ||
          nameComp.status === 'mismatch' ||
          addrComp.status === 'mismatch';
        const hasAttention =
          nameComp.status === 'partial_match' ||
          addrComp.status === 'partial_match' ||
          refAfterAsOf;

        const output: VerifyCounterpartyOutput = {
          overall_status: hasDiscrepancy
            ? 'discrepancy_detected'
            : hasAttention
              ? 'attention_required'
              : 'verified',
          corporate_resolution: 'not_applicable',
          input: {
            name: sanitizedName,
            address: sanitizedAddress,
            corporate_number: null,
            registration_number: normalizedRegNum?.normalized ?? null,
            reference_date: refDate,
          },
          corporation: null,
          successor_corporation: null,
          predecessor_corporation: null,
          candidates: [],
          invoice: {
            lookup_source: 'explicit',
            queried_registration_number: explicitInvoiceResult.registration_number,
            status: explicitInvoiceResult.status,
            business_type: explicitInvoiceResult.business_type,
            country: safeCountry,
            registration_date: explicitInvoiceResult.registration_date,
            cancellation_date: explicitInvoiceResult.cancellation_date,
            expiration_date: explicitInvoiceResult.expiration_date,
            periods: explicitInvoiceResult.periods,
            corporate_name: explicitInvoiceResult.corporate_name,
            location: explicitInvoiceResult.location,
            was_registered_on_reference_date:
              explicitInvoiceResult.was_registered_on_reference_date,
          },
          name_match: {
            status: nameComp.status,
            input_value: sanitizedName,
            official_value: explicitInvoiceResult.corporate_name,
            differences: nameComp.differences,
          },
          address_match: {
            status: addrComp.status,
            input_value: sanitizedAddress,
            official_value: explicitInvoiceResult.location,
            differences: addrComp.differences,
          },
          findings,
          reference_date_after_data_as_of: refAfterAsOf,
          corporate_data_as_of: corporateDataAsOf,
          invoice_data_as_of: invoiceDataAsOf,
          data_as_of: invoiceDataAsOf ?? corporateDataAsOf,
          attribution: Array.from(attributions).join('\n'),
          tax_disclaimer: INVOICE_TAX_DISCLAIMER,
        };

        deps.logger.info('tool_access', {
          tool: 'verify_counterparty',
          count: 1,
          duration_ms: Math.round(performance.now() - startTime),
          trace_id: trace.traceContext.traceId,
        });
        return respondWithA2ui(buildSummaryText(output), output, trace.traceContext.traceId);
      }

      // 3c. DB モードで非法人 T番号が not_found かつ corporate_number 未指定で明確な法人格キーワードがない場合:
      // 未反映の個人事業者である可能性があるため部分一致検索を抑止し入力氏名・住所もマスクする
      if (
        isDb &&
        explicitInvoiceResult?.status === 'not_found' &&
        normalizedRegNum !== null &&
        !isRegCorpCheckDigitValid &&
        normalizedCorpNum === null &&
        !nameHasCorporateKeyword
      ) {
        const refAfterAsOf =
          refDate !== null && invoiceDataAsOf !== null && refDate > invoiceDataAsOf;
        findings.push(
          `指定された登録番号（${normalizedRegNum.normalized}）はインボイス公表データ（${invoiceDataAsOf ?? '不明'}時点）に該当がありません`,
        );
        if (sanitizedName !== null) {
          findings.push(
            '法人番号形式以外の登録番号であり明確な法人格キーワードを含まないため、個人情報保護に基づき名称の部分一致検索およびエコー出力を抑止しました',
          );
        }

        const output: VerifyCounterpartyOutput = {
          overall_status: 'not_found',
          corporate_resolution: 'not_applicable',
          input: {
            name: null,
            address: null,
            corporate_number: null,
            registration_number: normalizedRegNum.normalized,
            reference_date: refDate,
          },
          corporation: null,
          successor_corporation: null,
          predecessor_corporation: null,
          candidates: [],
          invoice: {
            lookup_source: 'explicit',
            queried_registration_number: normalizedRegNum.normalized,
            status: 'not_found',
            business_type: 'unknown',
            country: null,
            registration_date: null,
            cancellation_date: null,
            expiration_date: null,
            periods: [],
            corporate_name: null,
            location: null,
            was_registered_on_reference_date: null,
          },
          name_match: {
            status: 'not_applicable',
            input_value: null,
            official_value: null,
            differences: [],
          },
          address_match: {
            status: 'not_applicable',
            input_value: null,
            official_value: null,
            differences: [],
          },
          findings,
          reference_date_after_data_as_of: refAfterAsOf,
          corporate_data_as_of: corporateDataAsOf,
          invoice_data_as_of: invoiceDataAsOf,
          data_as_of: invoiceDataAsOf ?? corporateDataAsOf,
          attribution: Array.from(attributions).join('\n'),
          tax_disclaimer: INVOICE_TAX_DISCLAIMER,
        };

        deps.logger.info('tool_access', {
          tool: 'verify_counterparty',
          count: 0,
          duration_ms: Math.round(performance.now() - startTime),
          trace_id: trace.traceContext.traceId,
        });
        return respondWithA2ui(buildSummaryText(output), output, trace.traceContext.traceId);
      }

      // 4. 法人の照会・特定ヘルパー（DB / Web-API 両対応）
      const lookupCorpBy13Digits = async (
        digits13: string,
      ): Promise<
        | { ok: true; corp: z.infer<typeof CorporationInfoSchema> | null }
        | { ok: false; error: ToolErrorResponse }
      > => {
        if (isDb && deps.dbProvider) {
          const dbRes = await deps.dbProvider.lookupByNumber(digits13);
          attributions.add(NTA_CORPORATE_HOST_ATTRIBUTION);
          if (!dbRes.ok) {
            if (dbRes.error.code === 'NOT_FOUND') {
              return { ok: true, corp: null };
            }
            return {
              ok: false,
              error: createErrorResponse('DATA_UNAVAILABLE', dbRes.error.message),
            };
          }
          corporateDataAsOf = dbRes.value.data_as_of;
          return { ok: true, corp: toStrictCorporationInfoOutput(dbRes.value.corporation) };
        }

        // Web-API
        const ntaClient = deps.ntaClient;
        if (!ntaClient) {
          return {
            ok: false,
            error: createErrorResponse('INTERNAL_ERROR', 'NTA client is not initialized'),
          };
        }
        attributions.add(NTA_CORPORATE_WEB_API_ATTRIBUTION);
        let apiRes: Awaited<ReturnType<NtaClient['lookupByNumber']>>;
        try {
          apiRes = await ntaClient.lookupByNumber({ numbers: [digits13], history: '0' });
        } catch (err) {
          if (err instanceof RateLimitError) {
            return {
              ok: false,
              error: createErrorResponse(
                'RATE_LIMITED',
                '利用上限（レート制限）に達しました。しばらく待ってから再試行してください。',
              ),
            };
          }
          throw err;
        }
        if (Result.isErr(apiRes)) {
          const err = apiRes.error;
          if (
            (err as unknown) instanceof RateLimitError ||
            err.code === 'http_403' ||
            err.httpStatus === 429
          ) {
            return {
              ok: false,
              error: createErrorResponse(
                'RATE_LIMITED',
                '利用上限（レート制限）に達しました。しばらく待ってから再試行してください。',
              ),
            };
          }
          if (err.code === 'http_404' || err.httpStatus === 404) {
            return { ok: true, corp: null };
          }
          return {
            ok: false,
            error: createErrorResponse(
              'DATA_UNAVAILABLE',
              '国税庁公表データの取得に失敗しました。時間をおいて再試行してください。',
            ),
          };
        }
        const parsed = apiRes.value;
        if (parsed.header.lastUpdateDate) {
          corporateDataAsOf = parsed.header.lastUpdateDate;
        }
        const matched = parsed.corporations.filter((c) => c.corporate_number === digits13);
        const rawCorp = matched.find((c) => c.latest === '1') ?? matched[matched.length - 1];
        if (!rawCorp || rawCorp.process === '99') {
          return { ok: true, corp: null };
        }
        return { ok: true, corp: mapNtaRawCorporationToOutput(rawCorp) };
      };

      const searchAndResolveByName = async (
        queryName: string,
        addrHint: string | null,
      ): Promise<
        | {
            ok: true;
            status: 'matched' | 'ambiguous' | 'not_found';
            corp: z.infer<typeof CorporationInfoSchema> | null;
            candidates: Array<z.infer<typeof SearchResultItemSchema>>;
            notes: string[];
          }
        | { ok: false; error: ToolErrorResponse }
      > => {
        if (isDb && deps.dbProvider) {
          attributions.add(NTA_CORPORATE_HOST_ATTRIBUTION);
          const batchRes = await deps.dbProvider.enrichBatch([
            {
              index: 0,
              name: queryName,
              corporate_number: null,
              prefecture: null,
              address_hint: addrHint,
            },
          ]);
          if (!batchRes.ok) {
            return {
              ok: false,
              error: createErrorResponse('DATA_UNAVAILABLE', batchRes.error.message),
            };
          }
          corporateDataAsOf = batchRes.value.data_as_of;
          const first = batchRes.value.items[0];
          if (!first || first.status === 'not_found' || first.status === 'invalid_input') {
            return { ok: true, status: 'not_found', corp: null, candidates: [], notes: [] };
          }
          if (first.status === 'matched' && first.corporation) {
            return {
              ok: true,
              status: 'matched',
              corp: toStrictCorporationInfoOutput(first.corporation),
              candidates: [],
              notes: first.notes,
            };
          }
          return {
            ok: true,
            status: 'ambiguous',
            corp: null,
            candidates: first.candidates.map((c) => ({
              corporate_number: c.corporate_number,
              name: c.name,
              en_name: c.en_name ?? null,
              legal_type: c.legal_type,
              location: c.location,
              update_date: c.update_date,
              status: c.status,
              address_may_be_outdated: c.address_may_be_outdated,
            })),
            notes: first.notes,
          };
        }

        // Web-API モード: mode='2'（部分一致）+ 英語/全銀カナ/フルスペルカナ対応
        const ntaClient = deps.ntaClient;
        if (!ntaClient) {
          return {
            ok: false,
            error: createErrorResponse('INTERNAL_ERROR', 'NTA client is not initialized'),
          };
        }
        attributions.add(NTA_CORPORATE_WEB_API_ATTRIBUTION);
        const pureLatin = isPureLatin(queryName);
        const zengin = decodeZenginKana(queryName);
        const spelledKana = extractSpelledOutKanaKind(queryName);
        const kindDetails = extractCorporateKindDetails(queryName);
        const searchTerm = pureLatin
          ? toHalfWidthAscii(queryName)
              .replace(/\u3000/g, ' ')
              .replace(/ {2,}/g, ' ')
              .trim()
          : spelledKana !== null
            ? spelledKana.coreKana
            : zengin.coreKana !== ''
              ? zengin.coreKana
              : kindDetails.core !== ''
                ? kindDetails.core
                : queryName;
        const latinCore = pureLatin
          ? normalizeCompanyName(searchTerm).extracted_core_name.trim()
          : '';
        const prefHint = extractLeadingPrefecture(addrHint)?.code;

        const runWebSearch = async (
          term: string,
          mode: '1' | '2',
          target: '1' | '3',
          address?: string,
        ) => {
          try {
            return await ntaClient.searchByName({
              name: term,
              mode,
              target,
              ...(address ? { address } : {}),
              change: '0',
              close: '1',
              divide: 1,
            });
          } catch (err) {
            if (err instanceof RateLimitError) {
              return Result.err(NtaApiError.fromUnknown(err));
            }
            throw err;
          }
        };

        const isZeroOr404 = (res: Awaited<ReturnType<typeof runWebSearch>>): boolean =>
          (Result.isOk(res) &&
            res.value.corporations.filter((c) => c.process !== '99').length === 0) ||
          (Result.isErr(res) && (res.error.code === 'http_404' || res.error.httpStatus === 404));

        const target: '1' | '3' = pureLatin ? '3' : '1';
        let apiRes = await runWebSearch(searchTerm, '2', target, prefHint);

        // 都道府県ヒント付きで0件（支店住所記載等）の場合は全国検索にフォールバック
        if (prefHint && isZeroOr404(apiRes)) {
          apiRes = await runWebSearch(searchTerm, '2', target, undefined);
        }
        // mode='2' でヒット過多 (http_400) の場合は正規化フル商号 + mode='1' にフォールバック
        if (Result.isErr(apiRes) && apiRes.error.httpStatus === 400) {
          apiRes = await runWebSearch(queryName, '1', target, prefHint);
        }
        // 純ラテン文字で英語法人格サフィックス差による0件の場合はコア英語名で target='3' を試行し、さらに0件/404/400なら target='1'（ラテン文字商号）へフォールバック
        if (
          pureLatin &&
          (isZeroOr404(apiRes) || (Result.isErr(apiRes) && apiRes.error.httpStatus === 400))
        ) {
          if (latinCore.length >= 2 && latinCore.toLowerCase() !== searchTerm.toLowerCase()) {
            apiRes = await runWebSearch(latinCore, '2', '3', prefHint);
            if (prefHint && isZeroOr404(apiRes)) {
              apiRes = await runWebSearch(latinCore, '2', '3', undefined);
            }
          }
          if (isZeroOr404(apiRes) || (Result.isErr(apiRes) && apiRes.error.httpStatus === 400)) {
            const target1Term = latinCore.length >= 2 ? latinCore : queryName;
            apiRes = await runWebSearch(target1Term, '2', '1', prefHint);
            if (prefHint && isZeroOr404(apiRes)) {
              apiRes = await runWebSearch(target1Term, '2', '1', undefined);
            }
          }
        }

        if (Result.isErr(apiRes)) {
          const err = apiRes.error;
          if (err.code === 'http_403' || err.httpStatus === 429) {
            return {
              ok: false,
              error: createErrorResponse(
                'RATE_LIMITED',
                '利用上限（レート制限）に達しました。しばらく待ってから再試行してください。',
              ),
            };
          }
          if (err.code === 'http_404' || err.httpStatus === 404) {
            return { ok: true, status: 'not_found', corp: null, candidates: [], notes: [] };
          }
          if (err.httpStatus === 400) {
            return {
              ok: true,
              status: 'ambiguous',
              corp: null,
              candidates: [],
              notes: [
                '検索条件に該当する法人が多すぎるため一意に特定できません。所在地や法人番号を追加してください。',
              ],
            };
          }
          return {
            ok: false,
            error: createErrorResponse(
              'DATA_UNAVAILABLE',
              '国税庁公表データの検索に失敗しました。時間をおいて再試行してください。',
            ),
          };
        }

        const parsed = apiRes.value;
        if (parsed.header.lastUpdateDate) {
          corporateDataAsOf = parsed.header.lastUpdateDate;
        }
        const mappedList = parsed.corporations
          .filter((c) => c.process !== '99')
          .map((c) => strictOutputToCorporationInfo(mapNtaRawCorporationToOutput(c)));

        const resolved = resolveCorporateCandidates(mappedList, queryName, addrHint);
        return {
          ok: true,
          status: resolved.status,
          corp: resolved.corporation ? toStrictCorporationInfoOutput(resolved.corporation) : null,
          candidates: resolved.candidates.map((c) => ({
            corporate_number: c.corporate_number,
            name: c.name,
            en_name: c.en_name ?? null,
            legal_type: c.legal_type,
            location: c.location,
            update_date: c.update_date,
            status: c.status,
            address_may_be_outdated: c.address_may_be_outdated,
          })),
          notes: resolved.notes,
        };
      };

      // 5. 法人レコードの特定実行
      let corporateResolution: VerifyCounterpartyOutput['corporate_resolution'] = 'not_found';
      let resolvedCorp: z.infer<typeof CorporationInfoSchema> | null = null;
      let successorCorp: z.infer<typeof CorporationInfoSchema> | null = null;
      let predecessorCorp: z.infer<typeof CorporationInfoSchema> | null = null;
      let candidateItems: Array<z.infer<typeof SearchResultItemSchema>> = [];

      const primaryDigits13 =
        normalizedCorpNum ??
        (normalizedRegNum !== null && isRegCorpCheckDigitValid
          ? normalizedRegNum.corporateNumberPart
          : null);

      if (primaryDigits13 !== null) {
        const numLookup = await lookupCorpBy13Digits(primaryDigits13);
        if (!numLookup.ok) {
          deps.logger.error('tool_access', {
            tool: 'verify_counterparty',
            duration_ms: Math.round(performance.now() - startTime),
            error_type: 'corporate_lookup_failed',
            trace_id: trace.traceContext.traceId,
          });
          return numLookup.error;
        }
        if (numLookup.corp !== null) {
          corporateResolution = 'resolved';
          resolvedCorp = numLookup.corp;
        } else {
          corporateResolution = 'not_found';
          findings.push(
            `指定された番号（${primaryDigits13}）に該当する法人番号公表データは見つかりませんでした`,
          );
          // 法人番号は該当なしだが明確な法人格を持つ社名が指定されている場合、番号誤記検出のため候補を検索
          if (sanitizedName !== null && (normalizedCorpNum !== null || nameHasCorporateKeyword)) {
            const fallbackSearch = await searchAndResolveByName(sanitizedName, sanitizedAddress);
            if (!fallbackSearch.ok) return fallbackSearch.error;
            if (fallbackSearch.corp) {
              candidateItems = [
                {
                  corporate_number: fallbackSearch.corp.corporate_number,
                  name: fallbackSearch.corp.name,
                  en_name: fallbackSearch.corp.en_name,
                  legal_type: fallbackSearch.corp.legal_type,
                  location: fallbackSearch.corp.location,
                  update_date: fallbackSearch.corp.update_date,
                  status: fallbackSearch.corp.status,
                  address_may_be_outdated: fallbackSearch.corp.address_may_be_outdated,
                },
              ];
              findings.push(
                `入力商号に一致する別番号の法人（${fallbackSearch.corp.name} / 法人番号: ${fallbackSearch.corp.corporate_number}）が存在します（番号誤記の可能性があります）`,
              );
            } else if (fallbackSearch.candidates.length > 0) {
              candidateItems = fallbackSearch.candidates;
            }
          }
        }
      } else if (sanitizedName !== null) {
        const nameSearch = await searchAndResolveByName(sanitizedName, sanitizedAddress);
        if (!nameSearch.ok) {
          deps.logger.error('tool_access', {
            tool: 'verify_counterparty',
            duration_ms: Math.round(performance.now() - startTime),
            error_type: 'corporate_search_failed',
            trace_id: trace.traceContext.traceId,
          });
          return nameSearch.error;
        }
        if (nameSearch.status === 'matched' && nameSearch.corp) {
          corporateResolution = 'resolved';
          resolvedCorp = nameSearch.corp;
        } else if (nameSearch.status === 'ambiguous') {
          corporateResolution = 'ambiguous';
          candidateItems = nameSearch.candidates;
          findings.push(...nameSearch.notes);
        } else {
          corporateResolution = 'not_found';
        }
      }

      // 5a. 法人番号と登録番号の整合性チェック
      if (
        normalizedCorpNum !== null &&
        normalizedRegNum !== null &&
        normalizedRegNum.normalized !== `T${normalizedCorpNum}`
      ) {
        findings.push(
          `指定された法人番号（${normalizedCorpNum}）とインボイス登録番号（${normalizedRegNum.normalized}）の番号部分が一致しません`,
        );
      } else if (
        normalizedCorpNum === null &&
        normalizedRegNum !== null &&
        resolvedCorp !== null &&
        normalizedRegNum.normalized !== `T${resolvedCorp.corporate_number}`
      ) {
        findings.push(
          `特定された法人の法人番号（${resolvedCorp.corporate_number}）と指定された登録番号（${normalizedRegNum.normalized}）が一致しません`,
        );
      }

      // 5b. 閉鎖法人で承継先法人番号がある場合の承継先トレース
      if (
        resolvedCorp !== null &&
        resolvedCorp.successor_corporate_number &&
        resolvedCorp.successor_corporate_number !== resolvedCorp.corporate_number &&
        normalizeAndValidateCorporateNumber(resolvedCorp.successor_corporate_number).isValid
      ) {
        const succLookup = await lookupCorpBy13Digits(resolvedCorp.successor_corporate_number);
        if (succLookup.ok && succLookup.corp !== null) {
          successorCorp = succLookup.corp;
        }
      }

      // 6. 単一法人特定時で registration_number 未指定の場合の自動付帯インボイス照会（DBモード）
      let derivedInvoiceResult: LookupInvoiceIssuerResult | null = null;
      if (isDb && normalizedRegNum === null && resolvedCorp !== null && deps.invoiceDbProvider) {
        const autoT = `T${resolvedCorp.corporate_number}`;
        const autoInvRes = await deps.invoiceDbProvider.lookupByRegistrationNumber(
          autoT,
          refDate ?? undefined,
        );
        if (autoInvRes.ok) {
          derivedInvoiceResult = autoInvRes.value;
          invoiceDataAsOf = derivedInvoiceResult.data_as_of;
          attributions.add(derivedInvoiceResult.attribution);
        }
      }

      // 7. 商号・所在地の決定論的比較 & 合併承継元（旧法人）逆引き
      let nameMatchStatus: CounterpartyFieldMatchStatus = 'not_provided';
      let nameDiffs: string[] = [];
      const officialName = resolvedCorp?.name ?? explicitInvoiceResult?.corporate_name ?? null;

      if (sanitizedName !== null && resolvedCorp !== null) {
        const comp = compareCounterpartyName(sanitizedName, resolvedCorp.name, {
          officialEnName: resolvedCorp.en_name,
          officialKana: resolvedCorp.name_kana,
        });
        nameMatchStatus = comp.status;
        nameDiffs = [...comp.differences];

        // 商号不一致時: 合併承継元（旧社名）逆引き、または承継先法人名との一致を確認
        if (nameMatchStatus === 'mismatch') {
          if (successorCorp !== null) {
            const succComp = compareCounterpartyName(sanitizedName, successorCorp.name, {
              officialEnName: successorCorp.en_name,
              officialKana: successorCorp.name_kana,
            });
            if (succComp.status === 'exact' || succComp.status === 'normalized_match') {
              nameMatchStatus = 'predecessor_match';
              nameDiffs = [
                `指定番号は被承継法人（${resolvedCorp.name}）ですが、入力商号は承継先法人「${successorCorp.name}」（法人番号: ${successorCorp.corporate_number}）と一致しています`,
              ];
            }
          }
          if (nameMatchStatus === 'mismatch' && isDb && deps.dbProvider) {
            const predRes = await deps.dbProvider.findMergedPredecessors(
              sanitizedName,
              resolvedCorp.corporate_number,
            );
            if (predRes.ok) {
              const pred = predRes.value[0];
              if (pred !== undefined) {
                predecessorCorp = toStrictCorporationInfoOutput(pred);
                nameMatchStatus = 'predecessor_match';
                nameDiffs = [
                  `合併等により消滅・承継された旧法人「${pred.name}」（法人番号: ${pred.corporate_number}${pred.close_date ? `, 閉鎖日: ${pred.close_date}` : ''}）の商号と一致しています`,
                ];
              }
            }
          }
        }
      } else if (sanitizedName !== null && resolvedCorp === null) {
        nameMatchStatus = 'not_applicable';
      }

      let addressMatchStatus: CounterpartyFieldMatchStatus = 'not_provided';
      let addressDiffs: string[] = [];
      const officialLocation = resolvedCorp?.location ?? explicitInvoiceResult?.location ?? null;

      if (sanitizedAddress !== null && resolvedCorp !== null) {
        const addrComp = compareCounterpartyAddress(sanitizedAddress, resolvedCorp.location, {
          officialEnAddress: resolvedCorp.en_address,
          officialPostCode: resolvedCorp.post_code,
          addressMayBeOutdated: resolvedCorp.address_may_be_outdated,
        });
        addressMatchStatus = addrComp.status;
        addressDiffs = [...addrComp.differences];
      } else if (sanitizedAddress !== null && resolvedCorp === null) {
        addressMatchStatus = 'not_applicable';
      }

      // 8. 検出事項 (findings) と総合ステータス (overall_status) の決定
      if (resolvedCorp !== null) {
        if (resolvedCorp.status === 'closed') {
          findings.push(
            `法人は閉鎖されています（閉鎖日: ${resolvedCorp.close_date ?? '不明'}${resolvedCorp.close_cause ? `, 事由: ${resolvedCorp.close_cause}` : ''}${successorCorp ? `, 承継先: ${successorCorp.name} [${successorCorp.corporate_number}]` : resolvedCorp.successor_corporate_number ? `, 承継先法人番号: ${resolvedCorp.successor_corporate_number}` : ''}）`,
          );
        }
        if (resolvedCorp.address_may_be_outdated) {
          findings.push(
            '公表本店所在地に住居表示実施等による表記相違の可能性フラグ（hihyoji=1）があります',
          );
        }
      }

      for (const nd of nameDiffs) {
        findings.push(`商号照合: ${nd}`);
      }
      for (const ad of addressDiffs) {
        findings.push(`所在地照合: ${ad}`);
      }

      // インボイス出力の組み立て
      const activeInvoice = explicitInvoiceResult ?? derivedInvoiceResult;
      const invoiceLookupSource: VerifyCounterpartyOutput['invoice']['lookup_source'] =
        normalizedRegNum !== null
          ? isDb && deps.invoiceDbProvider
            ? 'explicit'
            : 'unavailable_in_web_api'
          : derivedInvoiceResult !== null
            ? 'derived_from_corporate_number'
            : 'not_performed';

      const refAfterInvoiceAsOf =
        refDate !== null && invoiceDataAsOf !== null && refDate > invoiceDataAsOf;

      let invoiceSummary: VerifyCounterpartyOutput['invoice'];
      if (invoiceLookupSource === 'unavailable_in_web_api') {
        findings.push(
          `ローカル web-api モードのため、登録番号（${normalizedRegNum?.normalized ?? ''}）のインボイス公表データ照会は未実施です`,
        );
        invoiceSummary = {
          lookup_source: 'unavailable_in_web_api',
          queried_registration_number: normalizedRegNum?.normalized ?? null,
          status: 'unavailable',
          business_type: 'unknown',
          country: null,
          registration_date: null,
          cancellation_date: null,
          expiration_date: null,
          periods: [],
          corporate_name: null,
          location: null,
          was_registered_on_reference_date: null,
        };
      } else if (activeInvoice !== null) {
        const canExposeCountry =
          activeInvoice.business_type === 'corporation' || activeInvoice.business_type === 'other';
        const safeCountry: InvoiceCountryCategory | null = canExposeCountry
          ? (activeInvoice.country ?? null)
          : null;

        if (activeInvoice.status === 'cancelled') {
          findings.push(
            `インボイス登録（${activeInvoice.registration_number}）は取消済です（取消年月日: ${activeInvoice.cancellation_date ?? '不明'}）`,
          );
        } else if (activeInvoice.status === 'expired') {
          findings.push(
            `インボイス登録（${activeInvoice.registration_number}）は失効済です（失効年月日: ${activeInvoice.expiration_date ?? '不明'}）`,
          );
        } else if (activeInvoice.status === 'not_found' && invoiceLookupSource === 'explicit') {
          findings.push(
            `指定されたインボイス登録番号（${activeInvoice.registration_number}）は公表データ（${activeInvoice.data_as_of}時点）に該当がありません`,
          );
        } else if (
          activeInvoice.status === 'not_found' &&
          invoiceLookupSource === 'derived_from_corporate_number' &&
          refDate !== null
        ) {
          findings.push(
            `付帯照会した登録番号（${activeInvoice.registration_number}）はインボイス公表データに該当がありません`,
          );
        } else if (activeInvoice.status === 'registered') {
          findings.push(...collectFutureInvoiceDateFindings(activeInvoice, invoiceDataAsOf));
        }

        if (refDate !== null && activeInvoice.was_registered_on_reference_date === false) {
          findings.push(`基準日（${refDate}）時点では有効なインボイス登録期間外です`);
        }
        if (refAfterInvoiceAsOf) {
          findings.push(
            `基準日（${refDate}）はインボイス公表データ基準日（${invoiceDataAsOf}）より後の日付のため、基準日以降の取消・失効等は未反映です`,
          );
        }

        invoiceSummary = {
          lookup_source: invoiceLookupSource,
          queried_registration_number: activeInvoice.registration_number,
          status: activeInvoice.status,
          business_type: activeInvoice.business_type,
          country: safeCountry,
          registration_date: activeInvoice.registration_date,
          cancellation_date: activeInvoice.cancellation_date,
          expiration_date: activeInvoice.expiration_date,
          periods: activeInvoice.periods,
          corporate_name: canExposeCountry ? activeInvoice.corporate_name : null,
          location: canExposeCountry ? activeInvoice.location : null,
          was_registered_on_reference_date: activeInvoice.was_registered_on_reference_date,
        };
      } else {
        invoiceSummary = {
          lookup_source: 'not_performed',
          queried_registration_number: null,
          status: 'unavailable',
          business_type: 'unknown',
          country: null,
          registration_date: null,
          cancellation_date: null,
          expiration_date: null,
          periods: [],
          corporate_name: null,
          location: null,
          was_registered_on_reference_date: null,
        };
      }

      let overallStatus: VerifyCounterpartyOutput['overall_status'];
      if (corporateResolution === 'ambiguous') {
        overallStatus = 'ambiguous';
      } else if (
        corporateResolution === 'not_found' &&
        candidateItems.length === 0 &&
        (activeInvoice === null || activeInvoice.status === 'not_found')
      ) {
        overallStatus = 'not_found';
      } else {
        const numberMismatch =
          (normalizedCorpNum !== null &&
            normalizedRegNum !== null &&
            normalizedRegNum.normalized !== `T${normalizedCorpNum}`) ||
          (normalizedCorpNum === null &&
            normalizedRegNum !== null &&
            resolvedCorp !== null &&
            normalizedRegNum.normalized !== `T${resolvedCorp.corporate_number}`);

        const hasHardDiscrepancy =
          corporateResolution === 'not_found' ||
          resolvedCorp?.status === 'closed' ||
          numberMismatch ||
          nameMatchStatus === 'mismatch' ||
          addressMatchStatus === 'mismatch' ||
          activeInvoice?.was_registered_on_reference_date === false ||
          (invoiceLookupSource === 'explicit' &&
            (activeInvoice?.status === 'cancelled' || activeInvoice?.status === 'expired'));

        const hasAttentionItem =
          nameMatchStatus === 'partial_match' ||
          nameMatchStatus === 'predecessor_match' ||
          addressMatchStatus === 'partial_match' ||
          invoiceLookupSource === 'unavailable_in_web_api' ||
          (invoiceLookupSource === 'explicit' && activeInvoice?.status === 'not_found') ||
          (invoiceLookupSource === 'derived_from_corporate_number' &&
            (activeInvoice?.status === 'cancelled' ||
              activeInvoice?.status === 'expired' ||
              (activeInvoice?.status === 'not_found' && refDate !== null))) ||
          refAfterInvoiceAsOf;

        overallStatus = hasHardDiscrepancy
          ? 'discrepancy_detected'
          : hasAttentionItem
            ? 'attention_required'
            : 'verified';
      }

      if (attributions.size === 0) {
        attributions.add(isDb ? NTA_CORPORATE_HOST_ATTRIBUTION : NTA_CORPORATE_WEB_API_ATTRIBUTION);
      }

      const output: VerifyCounterpartyOutput = {
        overall_status: overallStatus,
        corporate_resolution: corporateResolution,
        input: {
          name: sanitizedName,
          address: sanitizedAddress,
          corporate_number: normalizedCorpNum,
          registration_number: normalizedRegNum?.normalized ?? null,
          reference_date: refDate,
        },
        corporation: resolvedCorp,
        successor_corporation: successorCorp,
        predecessor_corporation: predecessorCorp,
        candidates: candidateItems,
        invoice: invoiceSummary,
        name_match: {
          status: nameMatchStatus,
          input_value: sanitizedName,
          official_value: officialName,
          differences: nameDiffs,
        },
        address_match: {
          status: addressMatchStatus,
          input_value: sanitizedAddress,
          official_value: officialLocation,
          differences: addressDiffs,
        },
        findings,
        reference_date_after_data_as_of: refAfterInvoiceAsOf,
        corporate_data_as_of: corporateDataAsOf,
        invoice_data_as_of: invoiceDataAsOf,
        data_as_of: corporateDataAsOf ?? invoiceDataAsOf,
        attribution: Array.from(attributions).join('\n'),
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      deps.logger.info('tool_access', {
        tool: 'verify_counterparty',
        count: resolvedCorp !== null || activeInvoice?.status === 'registered' ? 1 : 0,
        duration_ms: Math.round(performance.now() - startTime),
        trace_id: trace.traceContext.traceId,
      });

      return respondWithA2ui(buildSummaryText(output), output, trace.traceContext.traceId);
    },
  );
}
