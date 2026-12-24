/**
 * B5: lookup_invoice_issuer
 * 適格請求書発行事業者の公表事実（登録状態、名称、所在地等）を照会
 *
 * 根拠 / Source:
 *   docs/plan/corp-check-interface-v1.md §1.3, §3.1, §4, §6.1, §6.2
 *   実装指示書v1 §5(B5):
 *     - 個人事業者の場合は氏名・屋号・所在地を返却しない
 *     - not_found はエラーではなく status: not_found の正常レスポンスとして返す
 *     - サーバーログに入力された登録番号を記録しない
 *     - 出典表示と税務免責事項を必須で含める
 */

import { z } from 'zod';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpLogger } from '../lib/mcp-logger.js';
import { extractTraceFromMcpExtra } from '../lib/trace-context.js';
import {
  isValidCalendarDate,
  normalizeAndValidateInvoiceNumber,
} from '../domain/invoice-number.js';
import { getToolAnnotations, type DataSourceMode } from '../domain/tool-annotations.js';
import {
  createSuccessResponse,
  createSuccessResponseWithA2ui,
  createErrorResponse,
  formatAttributionLine,
  type ToolSuccessResponse,
  type ToolErrorResponse,
} from '../lib/tool-response.js';
import { buildInvoiceCardA2ui } from '../a2ui/index.js';
import type {
  DbInvoiceDataProvider,
  InvoiceCountryCategory,
} from '../repository/invoice-repository.js';

const InputSchema = z
  .object({
    registration_number: z
      .string()
      .regex(
        /^T[0-9]{13}$/,
        '登録番号は T + 半角数字13桁です / Registered invoice number must start with "T" followed by 13 digits',
      )
      .describe(
        "Single Qualified Invoice Issuer registration number ('T' + 13 half-width digits, e.g., 'T9340001026142'); strip hyphens or spaces before calling",
      ),
    reference_date: z
      .string()
      .regex(
        /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/,
        '基準日は YYYY-MM-DD 形式で指定してください / Reference date must be in YYYY-MM-DD format',
      )
      .optional()
      .describe(
        "Optional real calendar date in 'YYYY-MM-DD' format (e.g., invoice transaction date) to evaluate was_registered_on_reference_date against published registration periods; dates after data_as_of reflect only the latest monthly snapshot",
      ),
  })
  .strict();

export type LookupInvoiceIssuerInput = z.infer<typeof InputSchema>;

const COUNTRY_LABEL_MAP: Record<InvoiceCountryCategory, string> = {
  domestic: '国内事業者',
  specified_foreign: '特定国外事業者',
  other_foreign: '特定国外事業者以外の国外事業者',
};

const RegistrationPeriodSchema = z
  .object({
    registration_date: z.string(),
    cancellation_date: z.string().nullable(),
    expiration_date: z.string().nullable(),
  })
  .strict();

const OutputSchema = z
  .object({
    registration_number: z
      .string()
      .describe("Queried invoice registration number ('T' followed by 13 digits)"),
    status: z
      .enum(['registered', 'cancelled', 'expired', 'not_found'])
      .describe(
        "Registration status as of data_as_of. 'not_found' means there is no matching record in the public dataset as of data_as_of (does not establish that the entity is unregistered).",
      ),
    business_type: z
      .enum(['corporation', 'individual', 'other', 'unknown'])
      .describe(
        "Classification of issuer. 'unknown' is used when status is 'not_found' or unpublished.",
      ),
    country: z
      .enum(['domestic', 'specified_foreign', 'other_foreign'])
      .nullable()
      .describe(
        "Published domestic/foreign business category ('domestic', 'specified_foreign', 'other_foreign') ONLY when business_type is 'corporation' or 'other' (kind='2'); ALWAYS null for sole proprietors (kind='1') or unknown/not_found.",
      ),
    registration_date: z.string().nullable().describe('Date of initial registration (YYYY-MM-DD)'),
    cancellation_date: z
      .string()
      .nullable()
      .describe('Date of cancellation if applicable (YYYY-MM-DD)'),
    expiration_date: z
      .string()
      .nullable()
      .describe('Date of expiration if applicable (YYYY-MM-DD)'),
    periods: z
      .array(RegistrationPeriodSchema)
      .describe(
        'Chronological list of published JCT registration periods (supports re-registration history); empty array when not_found.',
      ),
    corporate_name: z
      .string()
      .nullable()
      .describe(
        'Published name for corporations and other entities (e.g., unincorporated associations). Always null for individuals.',
      ),
    location: z
      .string()
      .nullable()
      .describe(
        'Published location for corporations. For other entities, included only when present in the public dataset. Always null for individuals.',
      ),
    was_registered_on_reference_date: z
      .boolean()
      .nullable()
      .describe(
        'Whether the issuer was registered on the specified reference_date (on or after registration_date, and before cancellation/expiration dates); null if reference_date was not specified or status is not_found',
      ),
    data_as_of: z
      .string()
      .describe(
        'Date of the public dataset (YYYY-MM-DD; updated monthly with end-of-previous-month snapshot / 月1回、前月末時点の全件データで更新)',
      ),
    attribution: z
      .string()
      .describe('Attribution text required by NTA invoice site terms of service'),
    tax_disclaimer: z
      .string()
      .describe(
        'Notice that this tool provides public facts only and does not provide tax consultation or deduction determination',
      ),
  })
  .strict();

export type LookupInvoiceIssuerOutput = z.infer<typeof OutputSchema>;

const DESCRIPTION =
  "適格請求書発行事業者登録番号（T+13桁）1件の登録状態と基準日時点の有効期間を国税庁公表データで確認します。Check one Japan Qualified Invoice Issuer registration_number (T + 13 digits) for published registration status, chronological registration periods, optional reference_date validity, and corporate domestic/foreign category. Sole-proprietor PII (name, trade name, address, country) is omitted as null; no tax deductibility advice is provided. Unmatched numbers return status='not_found' (not an error; mid-month registrations appear after the monthly refresh), invalid calendar dates return INVALID_INPUT, and local web-api mode without PostgreSQL returns DATA_UNAVAILABLE. Single explicit numbers only (no range enumeration); prefer verify_counterparty when also cross-checking company name or address.";

export interface LookupInvoiceIssuerDeps {
  invoiceDbProvider?: DbInvoiceDataProvider;
  dataSource?: DataSourceMode;
  logger: McpLogger;
}

export function registerLookupInvoiceIssuerTool(
  server: McpServer,
  deps: LookupInvoiceIssuerDeps,
): void {
  const isDb = deps.dataSource === 'db' || !!deps.invoiceDbProvider;
  const annotations = getToolAnnotations(
    'lookup_invoice_issuer',
    deps.dataSource ?? (isDb ? 'db' : 'web-api'),
  );

  registerAppTool(
    server,
    'lookup_invoice_issuer',
    {
      title: annotations.title,
      description: DESCRIPTION,
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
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
    ): Promise<ToolSuccessResponse<LookupInvoiceIssuerOutput> | ToolErrorResponse> => {
      const startTime = performance.now();
      const trace = extractTraceFromMcpExtra(extra);
      const { registration_number, reference_date } = args;

      const invoiceValidation = normalizeAndValidateInvoiceNumber(registration_number);
      if (!invoiceValidation.isValid) {
        deps.logger.warn('tool_access', {
          tool: 'lookup_invoice_issuer',
          count: 0,
          duration_ms: Math.round(performance.now() - startTime),
          error_type: invoiceValidation.reason,
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse(
          'INVALID_INPUT',
          '登録番号は T + 半角数字13桁で指定してください。',
        );
      }

      if (reference_date !== undefined && !isValidCalendarDate(reference_date)) {
        deps.logger.warn('tool_access', {
          tool: 'lookup_invoice_issuer',
          count: 0,
          duration_ms: Math.round(performance.now() - startTime),
          error_type: 'invalid_reference_date',
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse(
          'INVALID_INPUT',
          `基準日に実在しない日付（${reference_date}）が指定されています。有効なカレンダー日付を YYYY-MM-DD 形式で指定してください。`,
        );
      }

      if (!deps.invoiceDbProvider) {
        deps.logger.error('tool_access', {
          tool: 'lookup_invoice_issuer',
          duration_ms: Math.round(performance.now() - startTime),
          error_type: 'DATA_UNAVAILABLE',
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse(
          'DATA_UNAVAILABLE',
          'インボイス公表データプロバイダーが初期化されていません。lookup_invoice_issuer の利用には DATA_SOURCE=db（PostgreSQL 公表データ取込済み環境）またはホスト版（https://houjin.mcp.sugu-kuru.co.jp/mcp）をご利用ください（ローカルの DATA_SOURCE=web-api モードでは非対応です）。',
        );
      }

      const result = await deps.invoiceDbProvider.lookupByRegistrationNumber(
        invoiceValidation.normalized,
        reference_date,
      );

      if (!result.ok) {
        deps.logger.error('tool_access', {
          tool: 'lookup_invoice_issuer',
          duration_ms: Math.round(performance.now() - startTime),
          error_type: result.error.code,
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse(result.error.code, result.error.message);
      }

      const val = result.value;

      // 防衛的ゲート: 国内外区分 (country) は法人・人格のない社団等 (kind='2') のみ返却し、個人・不明時は必ず null
      const safeCountry: InvoiceCountryCategory | null =
        val.business_type === 'corporation' || val.business_type === 'other'
          ? (val.country ?? null)
          : null;
      const safePeriods = val.periods ?? [];

      // ログに入力された登録番号は含めない
      deps.logger.info('tool_access', {
        tool: 'lookup_invoice_issuer',
        count: val.status === 'not_found' ? 0 : 1,
        duration_ms: Math.round(performance.now() - startTime),
        trace_id: trace.traceContext.traceId,
      });

      const summaryLines: string[] = [];

      const businessTypeLabelMap: Record<LookupInvoiceIssuerOutput['business_type'], string> = {
        corporation: '法人',
        individual: '個人事業者',
        other: '人格のない社団等',
        unknown: '不明',
      };
      const businessTypeLabel = businessTypeLabelMap[val.business_type];

      if (val.status === 'not_found') {
        summaryLines.push(
          `指定された登録番号（${registration_number}）に該当する公表データは見つかりませんでした。`,
          '※公表データに該当がないことを示すものであり、未登録であることを確定するものではありません（登録直後で公表データに未反映の可能性があります）。',
        );
      } else if (val.status === 'registered') {
        if (val.business_type === 'individual') {
          summaryLines.push(
            `登録番号: ${registration_number} は、データ時点（${val.data_as_of}）の公表データでは、適格請求書発行事業者として登録されています。`,
            `事業者区分: ${businessTypeLabel}`,
            `登録年月日: ${val.registration_date}`,
          );
        } else {
          summaryLines.push(
            `${val.corporate_name ?? ''}（登録番号: ${registration_number}）は、データ時点（${val.data_as_of}）の公表データでは、適格請求書発行事業者として登録されています。`,
            `事業者区分: ${businessTypeLabel}`,
            `所在地: ${val.location ?? '公表なし'}`,
            `登録年月日: ${val.registration_date}`,
          );
        }

        // 将来日付の登録予定・失効予定・取消予定を非破壊の注意書きとして通知（契約型・status は v1.9 互換維持）
        const firstFutureRegDate =
          safePeriods.length > 0 && safePeriods.every((p) => p.registration_date > val.data_as_of)
            ? safePeriods[0]?.registration_date
            : safePeriods.length === 0 &&
                val.registration_date !== null &&
                val.registration_date > val.data_as_of
              ? val.registration_date
              : null;
        if (firstFutureRegDate !== null && firstFutureRegDate !== undefined) {
          summaryLines.push(
            `※登録年月日（${firstFutureRegDate}）はデータ基準日（${val.data_as_of}）より将来の登録予定日です（データ基準日時点では登録効力は未発生です）。`,
          );
        }
        if (val.expiration_date !== null && val.expiration_date > val.data_as_of) {
          summaryLines.push(
            `※データ基準日（${val.data_as_of}）時点では有効ですが、将来の失効予定日（${val.expiration_date}）が公表されています。`,
          );
        }
        if (val.cancellation_date !== null && val.cancellation_date > val.data_as_of) {
          summaryLines.push(
            `※データ基準日（${val.data_as_of}）時点では有効ですが、将来の取消予定日（${val.cancellation_date}）が公表されています。`,
          );
        }
      } else if (val.status === 'cancelled') {
        const namePrefix = val.corporate_name
          ? `${val.corporate_name}（登録番号: ${registration_number}）`
          : `登録番号: ${registration_number}`;
        summaryLines.push(
          `${namePrefix} の適格請求書発行事業者登録は取り消されています。`,
          `事業者区分: ${businessTypeLabel}`,
          `登録年月日: ${val.registration_date}`,
          `取消年月日: ${val.cancellation_date}`,
        );
      } else if (val.status === 'expired') {
        const namePrefix = val.corporate_name
          ? `${val.corporate_name}（登録番号: ${registration_number}）`
          : `登録番号: ${registration_number}`;
        summaryLines.push(
          `${namePrefix} の適格請求書発行事業者登録は失効しています。`,
          `事業者区分: ${businessTypeLabel}`,
          `登録年月日: ${val.registration_date}`,
          `失効年月日: ${val.expiration_date}`,
        );
      }

      if (
        (val.business_type === 'corporation' || val.business_type === 'other') &&
        safeCountry !== null
      ) {
        summaryLines.push(`国内外区分: ${COUNTRY_LABEL_MAP[safeCountry]}`);
      }

      if (safePeriods.length > 1) {
        const formattedPeriods = safePeriods
          .map((p) => {
            const endLabel = p.cancellation_date
              ? `${p.cancellation_date}（取消）`
              : p.expiration_date
                ? `${p.expiration_date}（失効）`
                : '継続中';
            return `${p.registration_date}〜${endLabel}`;
          })
          .join(' / ');
        summaryLines.push(`登録期間履歴: ${formattedPeriods}`);
      }

      // 基準日判定結果およびデータ基準日以降のスナップショット境界注意書き
      if (reference_date !== undefined && val.was_registered_on_reference_date !== null) {
        if (val.was_registered_on_reference_date) {
          summaryLines.push(`基準日（${reference_date}）時点で有効な登録事業者でした。`);
        } else {
          summaryLines.push(
            `基準日（${reference_date}）時点では有効な登録事業者ではありませんでした。`,
          );
        }
        if (reference_date > val.data_as_of) {
          summaryLines.push(
            `※基準日（${reference_date}）はデータ基準日（${val.data_as_of}）より後の日付のため、データ基準日以降の登録取消・失効等は反映されていません。`,
          );
        }
      }

      // 公表データ共通メタデータ（データ時点と出典）
      summaryLines.push(`データ時点: ${val.data_as_of}`, formatAttributionLine(val.attribution));

      // 税務免責事項
      summaryLines.push(val.tax_disclaimer);

      const summaryText = summaryLines.join('\n');

      const structuredContent: LookupInvoiceIssuerOutput = {
        registration_number: val.registration_number,
        status: val.status,
        business_type: val.business_type,
        country: safeCountry,
        registration_date: val.registration_date,
        cancellation_date: val.cancellation_date,
        expiration_date: val.expiration_date,
        periods: safePeriods,
        corporate_name: val.corporate_name,
        location: val.location,
        was_registered_on_reference_date: val.was_registered_on_reference_date,
        data_as_of: val.data_as_of,
        attribution: val.attribution,
        tax_disclaimer: val.tax_disclaimer,
      };

      try {
        const a2uiResource = buildInvoiceCardA2ui(structuredContent, {
          referenceDate: reference_date,
        });
        return createSuccessResponseWithA2ui(summaryText, structuredContent, a2uiResource);
      } catch (err) {
        deps.logger.error('a2ui_build_failed', {
          tool: 'lookup_invoice_issuer',
          error_type: err instanceof Error ? err.name : 'unknown_error',
          trace_id: trace.traceContext.traceId,
        });
        return createSuccessResponse(summaryText, structuredContent);
      }
    },
  );
}
