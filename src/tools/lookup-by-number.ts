/**
 * T1: lookup_corporate_by_number
 * 13桁の法人番号で法人情報を取得
 *
 * 根拠 / Source:
 *   docs/plan/corp-check-interface-v1.md §1.1, §3.1, §4, §6.1, §6.2
 *   国税庁仕様書 第六編 §2, 第二編 §2
 *   国税庁仕様書 第二編 別紙1 項番15 (法人種別), 項番26 (登記記録の閉鎖等の事由), 項番27 (承継先法人番号)
 *   国税庁 法人番号システムWeb-API機能利用規約 第6条 [出典-A1]
 */

import { z } from 'zod';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { NtaClient } from '../api/nta-client.js';
import type { McpLogger } from '../lib/mcp-logger.js';
import { RateLimitError } from '../lib/errors.js';
import { extractTraceFromMcpExtra } from '../lib/trace-context.js';
import { normalizeAndValidateCorporateNumber } from '../domain/check-digit.js';
import { kindLabel } from '../domain/kind-codes.js';
import { closeCauseLabel } from '../domain/close-cause-codes.js';
import { processLabel } from '../domain/process-codes.js';
import type { Corporation } from '../domain/corporate-number.js';
import { getToolAnnotations, type DataSourceMode } from '../domain/tool-annotations.js';
import {
  buildEnglishAddress,
  type CorporationInfo,
  type DbCorporateDataProvider,
} from '../repository/corporate-repository.js';
import {
  createSuccessResponse,
  createSuccessResponseWithA2ui,
  createErrorResponse,
  MISSING_DB_PROVIDER_MESSAGE,
  MISSING_NTA_CLIENT_MESSAGE,
  NTA_CORPORATE_WEB_API_ATTRIBUTION,
  formatAttributionLine,
  type ToolSuccessResponse,
} from '../lib/tool-response.js';
import { buildCorporateCardA2ui } from '../a2ui/index.js';
import { Result } from '../lib/result.js';

const InputSchema = z
  .object({
    corporate_number: z
      .string()
      .regex(/^[0-9]{13}$/, '13桁の半角数字を指定してください')
      .describe(
        "13-digit Japanese national corporate number as half-width digits only (e.g., '9340001026142'); strip hyphens, spaces, or any leading 'T' from JCT invoice numbers before calling",
      ),
  })
  .strict();

export const CorporationInfoSchema = z
  .object({
    corporate_number: z.string().describe('13-digit Japanese national corporate number'),
    name: z.string().describe('Official published corporate name (商号又は名称)'),
    name_kana: z
      .string()
      .nullable()
      .describe('Furigana reading in katakana if published; null otherwise'),
    en_name: z
      .string()
      .nullable()
      .describe('Registered English corporate name if published; null otherwise'),
    en_address: z
      .string()
      .nullable()
      .describe('Registered English head office address if published; null otherwise'),
    legal_type: z.string().describe('Corporate kind label in Japanese (e.g., 株式会社, 合同会社)'),
    location: z.string().describe('Published head office location (本店又は主たる事務所の所在地)'),
    post_code: z.string().nullable().describe('7-digit postal code without hyphen; null if absent'),
    assignment_date: z
      .string()
      .nullable()
      .describe('Corporate number assignment date (YYYY-MM-DD); null if absent'),
    update_date: z.string().describe('Last record update date (YYYY-MM-DD)'),
    change_date: z
      .string()
      .nullable()
      .describe('Date of the latest recorded change event (YYYY-MM-DD); null if absent'),
    process_code: z
      .string()
      .nullable()
      .describe(
        'NTA process code for the latest recorded event (e.g., 01=new, 11=name change, 12=address change, 21=closure, 71=merger)',
      ),
    process_label: z
      .string()
      .nullable()
      .describe('Japanese label for process_code (e.g., 新規, 商号又は名称の変更)'),
    status: z.enum(['active', 'closed']).describe("Registration status ('active' or 'closed')"),
    close_date: z.string().nullable().describe('Date of closure (YYYY-MM-DD); null if active'),
    close_cause: z
      .string()
      .nullable()
      .describe('Reason for closure as published (e.g., liquidation, merger); null if active'),
    successor_corporate_number: z
      .string()
      .nullable()
      .optional()
      .describe(
        '13-digit corporate number of the succeeding corporation (e.g., after merger); null if none',
      ),
    address_may_be_outdated: z
      .boolean()
      .optional()
      .describe(
        'True if registered address may differ from current address due to residential address implementation (from NTA hihyoji flag)',
      ),
  })
  .strict();

const OutputSchema = z
  .object({
    corporation: CorporationInfoSchema.describe('Published corporate basic record'),
    data_as_of: z
      .string()
      .describe(
        'Date of the public dataset (YYYY-MM-DD; updated monthly with end-of-previous-month snapshot / 月1回、前月末時点の全件データで更新)',
      ),
    attribution: z.string().describe('Attribution text required by NTA terms of service'),
  })
  .strict();

export type LookupByNumberInput = z.infer<typeof InputSchema>;
export type LookupByNumberOutput = z.infer<typeof OutputSchema>;

const DESCRIPTION_JA =
  '13桁の法人番号から国税庁公表の法人情報（存続・閉鎖・合併承継先を含む）を1件照会します。Retrieve a single Japanese corporation (active or closed, with merger successor number and dataset snapshot date) from National Tax Agency public data by 13-digit corporate_number. Rejects Modulo-9 checksum mismatches locally as INVALID_INPUT without network calls; returns NOT_FOUND if unassigned or unpublished (process 99), and RATE_LIMITED on quota limits. Use validate_corporate_number for offline checksum-only checks, search_corporate_by_name when the number is unknown, verify_counterparty to cross-check invoice/contract fields, or enrich_corporate_batch for 2-20 corporations.';

export interface LookupByNumberDeps {
  ntaClient?: NtaClient;
  dbProvider?: DbCorporateDataProvider;
  dataSource?: DataSourceMode;
  logger: McpLogger;
}

function nonEmptyOrNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed !== '' ? trimmed : null;
}

export function toStrictCorporationInfoOutput(
  corp: CorporationInfo,
): LookupByNumberOutput['corporation'] {
  const rawDbCorp = corp as CorporationInfo & {
    successorCorporateNumber?: string | null;
    successor_corporate_number?: string | null;
  };
  const rawSuccessor =
    rawDbCorp.successor_corporate_number ?? rawDbCorp.successorCorporateNumber ?? null;
  const successorCorporateNumber =
    rawSuccessor && rawSuccessor.trim() !== '' ? rawSuccessor.trim() : null;

  return {
    corporate_number: corp.corporate_number,
    name: corp.name,
    name_kana: nonEmptyOrNull(corp.name_kana),
    en_name: nonEmptyOrNull(corp.en_name),
    en_address: nonEmptyOrNull(corp.en_address),
    legal_type: corp.legal_type,
    location: corp.location,
    post_code: nonEmptyOrNull(corp.post_code),
    assignment_date: nonEmptyOrNull(corp.assignment_date),
    update_date: corp.update_date,
    change_date: nonEmptyOrNull(corp.change_date),
    process_code: nonEmptyOrNull(corp.process_code),
    process_label: nonEmptyOrNull(corp.process_label),
    status: corp.status,
    close_date: nonEmptyOrNull(corp.close_date),
    close_cause: nonEmptyOrNull(corp.close_cause),
    successor_corporate_number: successorCorporateNumber,
    address_may_be_outdated: corp.address_may_be_outdated,
  };
}

export function mapNtaRawCorporationToOutput(
  rawCorp: Corporation,
): LookupByNumberOutput['corporation'] {
  const isClosed =
    (rawCorp.close_date && rawCorp.close_date.trim() !== '') ||
    (rawCorp.close_cause && rawCorp.close_cause.trim() !== '');

  const closeDate =
    rawCorp.close_date && rawCorp.close_date.trim() !== '' ? rawCorp.close_date.trim() : null;

  const closeCause =
    rawCorp.close_cause && rawCorp.close_cause.trim() !== ''
      ? closeCauseLabel(rawCorp.close_cause.trim(), 'ja')
      : null;

  const successorCorporateNumber =
    rawCorp.successor_corporate_number && rawCorp.successor_corporate_number.trim() !== ''
      ? rawCorp.successor_corporate_number.trim()
      : null;

  const location =
    rawCorp.address_outside && rawCorp.address_outside.trim() !== ''
      ? rawCorp.address_outside.trim()
      : `${rawCorp.prefecture_name ?? ''}${rawCorp.city_name ?? ''}${rawCorp.street_number ?? ''}`;

  const processCode = nonEmptyOrNull(rawCorp.process);

  return {
    corporate_number: rawCorp.corporate_number,
    name: rawCorp.name,
    name_kana: nonEmptyOrNull(rawCorp.furigana),
    en_name: nonEmptyOrNull(rawCorp.en_name),
    en_address: buildEnglishAddress(
      rawCorp.en_address_outside,
      rawCorp.en_city_name,
      rawCorp.en_prefecture_name,
    ),
    legal_type: kindLabel(rawCorp.kind, 'ja'),
    location,
    post_code: nonEmptyOrNull(rawCorp.post_code),
    assignment_date: nonEmptyOrNull(rawCorp.assignment_date),
    update_date: rawCorp.update_date,
    change_date: nonEmptyOrNull(rawCorp.change_date),
    process_code: processCode,
    process_label: processCode ? processLabel(processCode, 'ja') : null,
    status: isClosed ? 'closed' : 'active',
    close_date: closeDate,
    close_cause: closeCause,
    successor_corporate_number: successorCorporateNumber,
    address_may_be_outdated: rawCorp.hihyoji === '1',
  };
}

function buildSummaryText(
  corporation: LookupByNumberOutput['corporation'],
  dataAsOf: string,
  attribution: string,
): string {
  const closeDate = corporation.close_date;
  const closeCause = corporation.close_cause;
  const successor = corporation.successor_corporate_number ?? null;

  return [
    `${corporation.name}（法人番号: ${corporation.corporate_number}）の公表情報です。`,
    ...(corporation.en_name ? [`英語表記: ${corporation.en_name}`] : []),
    `状態: ${corporation.status === 'active' ? '登記中 (active)' : `閉鎖 (closed${closeDate ? ` / 閉鎖日: ${closeDate}` : ''}${closeCause ? ` / 事由: ${closeCause}` : ''})`}`,
    ...(successor ? [`承継先法人番号: ${successor}`] : []),
    `法人種別: ${corporation.legal_type}`,
    `所在地: ${corporation.location}`,
    ...(corporation.en_address ? [`英語所在地: ${corporation.en_address}`] : []),
    ...(corporation.assignment_date ? [`指定年月日: ${corporation.assignment_date}`] : []),
    ...(corporation.change_date
      ? [
          `直近変更: ${corporation.change_date}${corporation.process_label ? ` (${corporation.process_label})` : ''}`,
        ]
      : corporation.process_label
        ? [`直近処理区分: ${corporation.process_label}`]
        : []),
    ...(corporation.address_may_be_outdated
      ? ['※登記上の所在地の表記が、住居表示の実施等により現在の住所と異なる可能性があります。']
      : []),
    `データ時点: ${dataAsOf}`,
    formatAttributionLine(attribution),
  ].join('\n');
}

export function registerLookupByNumberTool(server: McpServer, deps: LookupByNumberDeps): void {
  const isDb =
    deps.dataSource === 'db' || (deps.dbProvider !== undefined && deps.ntaClient === undefined);
  const annotations = getToolAnnotations('lookup_corporate_by_number', isDb ? 'db' : 'web-api');

  const respondWithA2ui = (
    summary: string,
    structured: LookupByNumberOutput,
    traceId: string,
  ): ToolSuccessResponse<LookupByNumberOutput> => {
    try {
      const a2uiResource = buildCorporateCardA2ui(structured);
      return createSuccessResponseWithA2ui(summary, structured, a2uiResource);
    } catch (err) {
      deps.logger.error('a2ui_build_failed', {
        tool: 'lookup_corporate_by_number',
        error_type: err instanceof Error ? err.name : 'unknown_error',
        trace_id: traceId,
      });
      return createSuccessResponse(summary, structured);
    }
  };

  registerAppTool(
    server,
    'lookup_corporate_by_number',
    {
      title: annotations.title,
      description: DESCRIPTION_JA,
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
    async (args, extra) => {
      const startTime = performance.now();
      const trace = extractTraceFromMcpExtra(extra);
      const { corporate_number } = args;

      // チェックデジットのローカル検証
      const checkDigitResult = normalizeAndValidateCorporateNumber(corporate_number);
      if (!checkDigitResult.isValid) {
        deps.logger.warn('tool_access', {
          tool: 'lookup_corporate_by_number',
          count: 0,
          duration_ms: Math.round(performance.now() - startTime),
          error_type: 'check_digit_mismatch',
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse(
          'INVALID_INPUT',
          'チェックデジットが一致しません。入力された法人番号をご確認ください。',
        );
      }

      // ホスト版 (自社 PostgreSQL DB 参照) モード
      if (isDb) {
        if (!deps.dbProvider) {
          deps.logger.error('tool_access', {
            tool: 'lookup_corporate_by_number',
            duration_ms: Math.round(performance.now() - startTime),
            error_type: 'DATA_UNAVAILABLE',
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse('DATA_UNAVAILABLE', MISSING_DB_PROVIDER_MESSAGE);
        }

        const dbResult = await deps.dbProvider.lookupByNumber(corporate_number);
        if (!dbResult.ok) {
          const err = dbResult.error;
          deps.logger.info('tool_access', {
            tool: 'lookup_corporate_by_number',
            count: 0,
            duration_ms: Math.round(performance.now() - startTime),
            error_type: err.code,
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse(
            err.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'DATA_UNAVAILABLE',
            err.message,
          );
        }

        const val = dbResult.value;
        const rawDbCorp = val.corporation as typeof val.corporation & {
          successorCorporateNumber?: string | null;
          successor_corporate_number?: string | null;
        };
        const rawDbSuccessor =
          rawDbCorp.successor_corporate_number ?? rawDbCorp.successorCorporateNumber ?? null;
        const successorCorporateNumber =
          rawDbSuccessor && rawDbSuccessor.trim() !== '' ? rawDbSuccessor.trim() : null;

        const corporationOutput: LookupByNumberOutput['corporation'] = {
          corporate_number: val.corporation.corporate_number,
          name: val.corporation.name,
          name_kana: nonEmptyOrNull(val.corporation.name_kana),
          en_name: nonEmptyOrNull(val.corporation.en_name),
          en_address: nonEmptyOrNull(val.corporation.en_address),
          legal_type: val.corporation.legal_type,
          location: val.corporation.location,
          post_code: nonEmptyOrNull(val.corporation.post_code),
          assignment_date: nonEmptyOrNull(val.corporation.assignment_date),
          update_date: val.corporation.update_date,
          change_date: nonEmptyOrNull(val.corporation.change_date),
          process_code: nonEmptyOrNull(val.corporation.process_code),
          process_label: nonEmptyOrNull(val.corporation.process_label),
          status: val.corporation.status,
          close_date: nonEmptyOrNull(val.corporation.close_date),
          close_cause: nonEmptyOrNull(val.corporation.close_cause),
          successor_corporate_number: successorCorporateNumber,
          address_may_be_outdated: val.corporation.address_may_be_outdated,
        };

        deps.logger.info('tool_access', {
          tool: 'lookup_corporate_by_number',
          count: 1,
          duration_ms: Math.round(performance.now() - startTime),
          trace_id: trace.traceContext.traceId,
        });

        const output: LookupByNumberOutput = {
          corporation: corporationOutput,
          data_as_of: val.data_as_of,
          attribution: val.attribution,
        };

        return respondWithA2ui(
          buildSummaryText(corporationOutput, val.data_as_of, val.attribution),
          output,
          trace.traceContext.traceId,
        );
      }

      // ローカル版 (国税庁 Web-API 直接呼出) モード
      if (!deps.ntaClient) {
        return createErrorResponse('DATA_UNAVAILABLE', MISSING_NTA_CLIENT_MESSAGE);
      }

      let apiResult: Awaited<ReturnType<NtaClient['lookupByNumber']>>;
      try {
        apiResult = await deps.ntaClient.lookupByNumber({
          numbers: [corporate_number],
          history: '0',
        });
      } catch (err) {
        if (err instanceof RateLimitError) {
          deps.logger.warn('tool_access', {
            tool: 'lookup_corporate_by_number',
            count: 0,
            duration_ms: Math.round(performance.now() - startTime),
            error_type: 'rate_limited',
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse(
            'RATE_LIMITED',
            '利用上限（レート制限）に達しました。しばらく待ってから再試行してください。',
          );
        }
        throw err;
      }

      if (Result.isErr(apiResult)) {
        const err = apiResult.error;
        deps.logger.error('tool_access', {
          tool: 'lookup_corporate_by_number',
          duration_ms: Math.round(performance.now() - startTime),
          error_type: err.code,
          trace_id: trace.traceContext.traceId,
        });

        if (
          (err as unknown) instanceof RateLimitError ||
          err.code === 'http_403' ||
          err.httpStatus === 429
        ) {
          return createErrorResponse(
            'RATE_LIMITED',
            '利用上限（レート制限）に達しました。しばらく待ってから再試行してください。',
          );
        }
        if (err.code === 'http_404' || err.httpStatus === 404) {
          return createErrorResponse(
            'NOT_FOUND',
            `指定された法人番号 (${corporate_number}) に該当する公表データは見つかりませんでした。`,
          );
        }
        return createErrorResponse(
          'DATA_UNAVAILABLE',
          '国税庁公表データの取得に失敗しました。時間をおいて再試行してください。',
        );
      }

      const parsed = apiResult.value;
      const matchingCorps = parsed.corporations.filter(
        (c) => c.corporate_number === corporate_number,
      );
      const rawCorp =
        matchingCorps.find((c) => c.latest === '1') ?? matchingCorps[matchingCorps.length - 1];

      if (!rawCorp || rawCorp.process === '99') {
        deps.logger.info('tool_access', {
          tool: 'lookup_corporate_by_number',
          count: 0,
          duration_ms: Math.round(performance.now() - startTime),
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse(
          'NOT_FOUND',
          `指定された法人番号 (${corporate_number}) に該当する公表データは見つかりませんでした。`,
        );
      }

      deps.logger.info('tool_access', {
        tool: 'lookup_corporate_by_number',
        count: 1,
        duration_ms: Math.round(performance.now() - startTime),
        trace_id: trace.traceContext.traceId,
      });

      const isClosed =
        (rawCorp.close_date && rawCorp.close_date.trim() !== '') ||
        (rawCorp.close_cause && rawCorp.close_cause.trim() !== '');

      const closeDate =
        rawCorp.close_date && rawCorp.close_date.trim() !== '' ? rawCorp.close_date.trim() : null;

      // 閉鎖事由: 国税庁仕様書 第二編 別紙1 項番26 に基づく表記対応 [出典-A1, 項番26]
      const closeCause =
        rawCorp.close_cause && rawCorp.close_cause.trim() !== ''
          ? closeCauseLabel(rawCorp.close_cause.trim(), 'ja')
          : null;

      const successorCorporateNumber =
        rawCorp.successor_corporate_number && rawCorp.successor_corporate_number.trim() !== ''
          ? rawCorp.successor_corporate_number.trim()
          : null;

      const location =
        rawCorp.address_outside && rawCorp.address_outside.trim() !== ''
          ? rawCorp.address_outside.trim()
          : `${rawCorp.prefecture_name ?? ''}${rawCorp.city_name ?? ''}${rawCorp.street_number ?? ''}`;

      const nameKana = nonEmptyOrNull(rawCorp.furigana);
      const enName = nonEmptyOrNull(rawCorp.en_name);
      const enAddress = buildEnglishAddress(
        rawCorp.en_address_outside,
        rawCorp.en_city_name,
        rawCorp.en_prefecture_name,
      );
      const postCode = nonEmptyOrNull(rawCorp.post_code);
      const assignmentDate = nonEmptyOrNull(rawCorp.assignment_date);
      const changeDate = nonEmptyOrNull(rawCorp.change_date);
      const processCode = nonEmptyOrNull(rawCorp.process);
      const processLabelJa = processCode ? processLabel(processCode, 'ja') : null;

      const dataAsOf = parsed.header.lastUpdateDate;
      const attribution = NTA_CORPORATE_WEB_API_ATTRIBUTION;

      const corporationOutput: LookupByNumberOutput['corporation'] = {
        corporate_number: rawCorp.corporate_number,
        name: rawCorp.name,
        name_kana: nameKana,
        en_name: enName,
        en_address: enAddress,
        legal_type: kindLabel(rawCorp.kind, 'ja'),
        location,
        post_code: postCode,
        assignment_date: assignmentDate,
        update_date: rawCorp.update_date,
        change_date: changeDate,
        process_code: processCode,
        process_label: processLabelJa,
        status: isClosed ? 'closed' : 'active',
        close_date: closeDate,
        close_cause: closeCause,
        successor_corporate_number: successorCorporateNumber,
        address_may_be_outdated: rawCorp.hihyoji === '1',
      };

      const structuredContent: LookupByNumberOutput = {
        corporation: corporationOutput,
        data_as_of: dataAsOf,
        attribution,
      };

      return respondWithA2ui(
        buildSummaryText(corporationOutput, dataAsOf, attribution),
        structuredContent,
        trace.traceContext.traceId,
      );
    },
  );
}
