/**
 * T2: search_corporate_by_name
 * 法人名（商号）から法人番号や所在地を検索 (ページネーション対応)
 *
 * 根拠 / Source:
 *   docs/plan/corp-check-interface-v1.md §1.2, §3.1, §4, §6.1, §6.2, §11
 *   国税庁仕様書 第六編 §4, 第二編 §4
 *   国税庁仕様書 第二編 別紙1 項番15 (法人種別), 項番26 (登記記録の閉鎖等の事由)
 *   国税庁 法人番号システムWeb-API機能利用規約 第6条 [出典-A1]
 */

import { z } from 'zod';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { NtaClient } from '../api/nta-client.js';
import type { McpLogger } from '../lib/mcp-logger.js';
import { RateLimitError } from '../lib/errors.js';
import { extractTraceFromMcpExtra } from '../lib/trace-context.js';
import { kindLabel } from '../domain/kind-codes.js';
import {
  decodeZenginKana,
  extractCorporateKindDetails,
  sanitizeCompanyNameInput,
} from '../domain/normalizer.js';
import { getToolAnnotations, type DataSourceMode } from '../domain/tool-annotations.js';
import {
  toHalfWidthAscii,
  type DbCorporateDataProvider,
} from '../repository/corporate-repository.js';
import {
  encodeNameSearchCursor,
  decodeNameSearchCursor,
  validateNameSearchCursor,
  MAX_CURSOR_OFFSET,
  MAX_CURSOR_DIVIDE,
} from '../lib/pagination.js';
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
import { buildSearchResultsA2ui, type SearchQueryContext } from '../a2ui/index.js';
import { Result } from '../lib/result.js';

const InputSchema = z
  .object({
    name: z
      .string()
      .min(1, '検索する法人名を指定してください')
      .max(100, '法人名は100文字以内で指定してください')
      .describe(
        "Corporate name to search in kanji, katakana, hiragana, or registered Latin characters (e.g., 'スグクル', 'Apple Japan')",
      ),
    prefecture: z
      .string()
      .regex(/^(0[1-9]|[1-3][0-9]|4[0-7])$/, '都道府県コードは01〜47の2桁で指定してください')
      .optional()
      .describe(
        "Optional 2-digit JIS X 0401 prefecture code ('01' Hokkaido through '47' Okinawa, e.g., '13' Tokyo, '27' Osaka, '46' Kagoshima) to narrow homonymous results",
      ),
    cursor: z
      .string()
      .optional()
      .describe(
        "Opaque pagination cursor from a prior response's next_cursor; bound to the same name and prefecture query",
      ),
    limit: z
      .number()
      .int()
      .min(1, '1件以上を指定してください')
      .max(20, '最大20件まで指定できます')
      .default(10)
      .describe('Number of results to return (default: 10, max: 20)'),
  })
  .strict();

export const SearchResultItemSchema = z
  .object({
    corporate_number: z.string().describe('13-digit Japanese national corporate number'),
    name: z.string().describe('Official published corporate name'),
    en_name: z
      .string()
      .nullable()
      .optional()
      .describe('Registered English corporate name if published; null otherwise'),
    legal_type: z.string().describe('Corporate kind label in Japanese'),
    location: z.string().describe('Published head office location'),
    update_date: z.string().describe('Last record update date (YYYY-MM-DD)'),
    status: z.enum(['active', 'closed']).describe("Registration status ('active' or 'closed')"),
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
    results: z.array(SearchResultItemSchema).describe('Page of matching corporate records'),
    total_count: z
      .number()
      .int()
      .nullable()
      .describe('Total number of matched corporations if known'),
    next_cursor: z
      .string()
      .nullable()
      .describe('Cursor token for fetching the next page; null if no more items'),
    data_as_of: z
      .string()
      .describe(
        'Date of the public dataset (YYYY-MM-DD; updated monthly with end-of-previous-month snapshot / 月1回、前月末時点の全件データで更新)',
      ),
    attribution: z.string().describe('Attribution text required by NTA terms of service'),
  })
  .strict();

export type SearchByNameInput = z.infer<typeof InputSchema>;
export type SearchByNameOutput = z.infer<typeof OutputSchema>;

const DESCRIPTION_JA =
  '商号・英語表記・カナから日本の法人を検索します（最大20件/ページ）。Search Japanese corporations in National Tax Agency public data by name with optional JIS prefecture filter and cursor pagination (default 10, max 20 per page). Hosted DB mode expands full/half-width ASCII, 75 old/new kanji variants, hiragana/katakana, Zengin half-width kana, and English names (1-2 chars: prefix match; 3+ chars: partial match, ranked exact and active first); local web-api mode uses NTA prefix search (call normalize_company_name first for abbreviations or variant kanji, and narrow broad queries with prefecture if INVALID_INPUT is returned). Follow up with lookup_corporate_by_number for full closure/merger lineage, or use enrich_corporate_batch to match 2-20 names at once.';

function isPureLatinQuery(trimmed: string): boolean {
  const ascii = toHalfWidthAscii(trimmed);
  return /[A-Za-z]/.test(ascii) && !/[\u3040-\u30FF\u4E00-\u9FFF]/.test(ascii);
}

function nonEmptyOrNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed !== '' ? trimmed : null;
}

export interface SearchByNameDeps {
  ntaClient?: NtaClient;
  dbProvider?: DbCorporateDataProvider;
  dataSource?: DataSourceMode;
  logger: McpLogger;
}

export function registerSearchByNameTool(server: McpServer, deps: SearchByNameDeps): void {
  const isDb =
    deps.dataSource === 'db' || (deps.dbProvider !== undefined && deps.ntaClient === undefined);
  const annotations = getToolAnnotations('search_corporate_by_name', isDb ? 'db' : 'web-api');

  const respondWithA2ui = (
    summary: string,
    structured: SearchByNameOutput,
    queryContext: SearchQueryContext,
    traceId: string,
  ): ToolSuccessResponse<SearchByNameOutput> => {
    try {
      const a2uiResource = buildSearchResultsA2ui(structured, { queryContext });
      return createSuccessResponseWithA2ui(summary, structured, a2uiResource);
    } catch (err) {
      deps.logger.error('a2ui_build_failed', {
        tool: 'search_corporate_by_name',
        error_type: err instanceof Error ? err.name : 'unknown_error',
        trace_id: traceId,
      });
      return createSuccessResponse(summary, structured);
    }
  };

  registerAppTool(
    server,
    'search_corporate_by_name',
    {
      title: annotations.title,
      description: DESCRIPTION_JA,
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      _meta: {
        ui: {
          resourceUri: 'ui://search-results/mcp-app.html',
          visibility: ['model', 'app'],
        },
        'openai/outputTemplate': 'ui://search-results/mcp-app.html',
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
      const { name, prefecture, cursor, limit } = args;
      const sanitizedInput = sanitizeCompanyNameInput(name);
      if (!sanitizedInput.ok) {
        const isControlChar = sanitizedInput.reason === 'control_char';
        deps.logger.warn('tool_access', {
          tool: 'search_corporate_by_name',
          count: 0,
          duration_ms: Math.round(performance.now() - startTime),
          error_type: isControlChar ? 'invalid_control_char' : 'empty_name',
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse(
          'INVALID_INPUT',
          isControlChar
            ? '検索する法人名に制御文字は指定できません。'
            : '検索する法人名を指定してください。',
        );
      }
      const trimmed = sanitizedInput.sanitized;
      const queryKey = `${trimmed}|${prefecture ?? ''}`;

      // カーソルが指定されている場合、構文・上限・クエリ一致の事前検証
      let requestedOffset = 0;
      let requestedDivide = 1;
      let requestedTarget: '1' | '3' | undefined;
      let requestedZenginCore: boolean | undefined;
      if (cursor !== undefined && cursor !== '') {
        const decoded = decodeNameSearchCursor(cursor);
        if (
          decoded === null ||
          !Number.isSafeInteger(decoded.offset) ||
          decoded.offset < 0 ||
          decoded.offset > MAX_CURSOR_OFFSET ||
          (decoded.divide !== undefined &&
            (!Number.isSafeInteger(decoded.divide) ||
              decoded.divide < 1 ||
              decoded.divide > MAX_CURSOR_DIVIDE))
        ) {
          deps.logger.warn('tool_access', {
            tool: 'search_corporate_by_name',
            count: 0,
            duration_ms: Math.round(performance.now() - startTime),
            error_type: 'invalid_cursor',
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse('INVALID_INPUT', 'カーソルの形式が無効です。');
        }
        if (decoded.queryKey !== undefined && decoded.queryKey !== queryKey) {
          deps.logger.warn('tool_access', {
            tool: 'search_corporate_by_name',
            count: 0,
            duration_ms: Math.round(performance.now() - startTime),
            error_type: 'cursor_query_mismatch',
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse(
            'INVALID_INPUT',
            '検索条件が変更されたため、カーソルが無効になりました。最初から再検索してください。',
          );
        }
        requestedOffset = decoded.offset;
        requestedDivide = decoded.divide ?? 1;
        requestedTarget = decoded.target;
        requestedZenginCore = decoded.zenginCore;
      }

      // ホスト版 (自社 PostgreSQL DB 参照) モード
      if (isDb) {
        if (!deps.dbProvider) {
          deps.logger.error('tool_access', {
            tool: 'search_corporate_by_name',
            duration_ms: Math.round(performance.now() - startTime),
            error_type: 'DATA_UNAVAILABLE',
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse('DATA_UNAVAILABLE', MISSING_DB_PROVIDER_MESSAGE);
        }

        const dbResult = await deps.dbProvider.searchByName(trimmed, prefecture, cursor, limit);
        if (!dbResult.ok) {
          const err = dbResult.error;
          const logFn = err.code === 'INVALID_INPUT' ? deps.logger.warn : deps.logger.error;
          logFn('tool_access', {
            tool: 'search_corporate_by_name',
            ...(err.code === 'INVALID_INPUT' ? { count: 0 } : {}),
            duration_ms: Math.round(performance.now() - startTime),
            error_type: err.code,
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse(
            err.code === 'INVALID_INPUT' ? 'INVALID_INPUT' : 'DATA_UNAVAILABLE',
            err.message,
          );
        }

        const val = dbResult.value;
        deps.logger.info('tool_access', {
          tool: 'search_corporate_by_name',
          count: val.results.length,
          duration_ms: Math.round(performance.now() - startTime),
          trace_id: trace.traceContext.traceId,
        });

        let boundNextCursor: string | null = val.next_cursor;
        if (val.next_cursor !== null) {
          const decodedNext = decodeNameSearchCursor(val.next_cursor);
          if (decodedNext !== null && decodedNext.queryKey === undefined) {
            boundNextCursor = encodeNameSearchCursor({
              ...decodedNext,
              queryKey,
            });
          }
        }

        const output: SearchByNameOutput = {
          results: val.results.map((r) => ({
            corporate_number: r.corporate_number,
            name: r.name,
            en_name: nonEmptyOrNull(r.en_name),
            legal_type: r.legal_type,
            location: r.location,
            update_date: r.update_date,
            status: r.status,
            address_may_be_outdated: r.address_may_be_outdated,
          })),
          total_count: val.total_count ?? null,
          next_cursor: boundNextCursor,
          data_as_of: val.data_as_of,
          attribution: val.attribution,
        };

        const countText =
          val.total_count !== null && val.total_count !== undefined
            ? `（全 ${val.total_count} 件中 ${val.results.length} 件を表示）`
            : `（${val.results.length} 件を表示）`;

        const firstLine =
          val.results.length === 0
            ? `「${trimmed}」に一致する法人は見つかりませんでした。`
            : `「${trimmed}」の検索結果です${countText}。`;

        const hasOutdated = val.results.some((r) => r.address_may_be_outdated);
        const summary = [
          firstLine,
          ...(hasOutdated
            ? [
                '※登記上の所在地の表記が、住居表示の実施等により現在の住所と異なる可能性があります。',
              ]
            : []),
          ...(boundNextCursor
            ? [
                '※続きの検索結果を取得するには、返却された next_cursor を指定して再実行してください。',
              ]
            : []),
          `データ時点: ${val.data_as_of}`,
          formatAttributionLine(val.attribution),
        ].join('\n');

        return respondWithA2ui(
          summary,
          output,
          { name: trimmed, ...(prefecture ? { prefecture } : {}), limit },
          trace.traceContext.traceId,
        );
      }

      // ローカル版 (国税庁 Web-API 直接呼出) モード
      if (!deps.ntaClient) {
        return createErrorResponse('DATA_UNAVAILABLE', MISSING_NTA_CLIENT_MESSAGE);
      }

      const hasCursor = cursor !== undefined && cursor !== '';
      const pureLatin = isPureLatinQuery(trimmed);

      // NTA Web-API /4/name は furigana 列の単独検索に対応していないため（furigana 横断検索はホスト版 DB モード専用）、
      // 全銀協カナ略語を含む場合は decodeZenginKana() / extractCorporateKindDetails() で展開した商号・コア名で target='1' 検索する。
      const zengin = decodeZenginKana(trimmed);
      const kindDetails = extractCorporateKindDetails(trimmed);
      const isZenginTokenInput = zengin.canonicalKind !== null && zengin.coreRaw !== '';
      const zenginCoreQuery =
        zengin.coreKana !== ''
          ? zengin.coreKana
          : kindDetails.core !== ''
            ? kindDetails.core
            : trimmed;
      const zenginFullQuery = isZenginTokenInput
        ? zengin.position === 'mae_kabu'
          ? `${zengin.canonicalKind}${zengin.coreRaw}`
          : `${zengin.coreRaw}${zengin.canonicalKind}`
        : trimmed;

      const ntaClient = deps.ntaClient;
      const callNtaSearch = async (
        searchName: string,
        target: '1' | '3',
      ): Promise<Awaited<ReturnType<NtaClient['searchByName']>>> => {
        return ntaClient.searchByName({
          name: searchName,
          mode: '1', // 前方一致
          target,
          ...(prefecture !== undefined && { address: prefecture }),
          change: '0',
          close: '1', // 閉鎖法人も含めて検索
          divide: requestedDivide,
        });
      };

      let activeTarget: '1' | '3' = hasCursor ? (requestedTarget ?? '1') : pureLatin ? '3' : '1';
      let usedZenginCore = Boolean(requestedZenginCore);
      const latinName = toHalfWidthAscii(trimmed)
        .replace(/\u3000/g, ' ')
        .replace(/ {2,}/g, ' ')
        .trim();
      let apiResult: Awaited<ReturnType<NtaClient['searchByName']>>;
      try {
        if (!hasCursor && pureLatin) {
          apiResult = await callNtaSearch(latinName, '3');
          const needsTarget1Fallback =
            (Result.isErr(apiResult) && apiResult.error.httpStatus === 400) ||
            (Result.isOk(apiResult) &&
              apiResult.value.corporations.filter((c) => c.process !== '99').length === 0);
          if (needsTarget1Fallback) {
            activeTarget = '1';
            apiResult = await callNtaSearch(trimmed, '1');
          }
        } else if (hasCursor && pureLatin) {
          const queryForTarget = activeTarget === '3' ? latinName : trimmed;
          apiResult = await callNtaSearch(queryForTarget, activeTarget);
        } else if (isZenginTokenInput) {
          const primaryZenginQuery =
            usedZenginCore || zengin.position === 'ato_kabu' ? zenginCoreQuery : zenginFullQuery;
          apiResult = await callNtaSearch(primaryZenginQuery, '1');
          if (
            !hasCursor &&
            !usedZenginCore &&
            zengin.position === 'mae_kabu' &&
            zenginCoreQuery !== primaryZenginQuery &&
            Result.isOk(apiResult) &&
            apiResult.value.corporations.filter((c) => c.process !== '99').length === 0
          ) {
            usedZenginCore = true;
            apiResult = await callNtaSearch(zenginCoreQuery, '1');
          }
        } else {
          const effectiveName =
            zengin.isZenginOrKanaQuery && zengin.coreRaw !== '' ? zengin.coreRaw : trimmed;
          apiResult = await callNtaSearch(effectiveName, activeTarget);
        }
      } catch (err) {
        if (err instanceof RateLimitError) {
          deps.logger.warn('tool_access', {
            tool: 'search_corporate_by_name',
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
          tool: 'search_corporate_by_name',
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
        if (err.httpStatus === 400) {
          return createErrorResponse(
            'INVALID_INPUT',
            '検索条件に該当する法人が多すぎるか、指定条件が無効です。都道府県などで絞り込んでください。',
          );
        }
        return createErrorResponse(
          'DATA_UNAVAILABLE',
          '国税庁公表データの検索に失敗しました。時間をおいて再試行してください。',
        );
      }

      const parsed = apiResult.value;
      const dataAsOf = parsed.header.lastUpdateDate;

      // カーソルの data_as_of・検索条件一致の検証 (データ更新後の古いカーソルや条件不一致は INVALID_INPUT で返す)
      if (cursor !== undefined && cursor !== '') {
        const validation = validateNameSearchCursor(cursor, dataAsOf, queryKey);
        if (!validation.valid) {
          deps.logger.warn('tool_access', {
            tool: 'search_corporate_by_name',
            count: 0,
            duration_ms: Math.round(performance.now() - startTime),
            error_type:
              validation.reason === 'query_mismatch'
                ? 'cursor_query_mismatch'
                : validation.reason === 'stale'
                  ? 'stale_cursor'
                  : 'invalid_cursor',
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse('INVALID_INPUT', validation.message);
        }
      }

      // process === '99' (削除) レコードを除外
      const corporations = parsed.corporations.filter((c) => c.process !== '99');
      const excludedCount = parsed.corporations.length - corporations.length;
      const totalCount =
        excludedCount > 0 && parsed.header.divideSize <= 1
          ? Math.max(0, parsed.header.count - excludedCount)
          : parsed.header.count;

      // 該当ページ内でのスライス取得
      const pageSlice = corporations.slice(requestedOffset, requestedOffset + limit);

      let nextCursor: string | null = null;
      if (requestedOffset + limit < corporations.length) {
        // 同じ Web-API 応答内に次がある場合
        nextCursor = encodeNameSearchCursor({
          offset: requestedOffset + limit,
          data_as_of: dataAsOf,
          queryKey,
          divide: requestedDivide,
          ...(pureLatin ? { target: activeTarget } : {}),
          ...(usedZenginCore ? { zenginCore: true } : {}),
        });
      } else if (parsed.header.divideNumber < parsed.header.divideSize) {
        // 次の Web-API 分割 (divide) がある場合
        nextCursor = encodeNameSearchCursor({
          offset: 0,
          data_as_of: dataAsOf,
          queryKey,
          divide: parsed.header.divideNumber + 1,
          ...(pureLatin ? { target: activeTarget } : {}),
          ...(usedZenginCore ? { zenginCore: true } : {}),
        });
      }

      const results: SearchByNameOutput['results'] = pageSlice.map((raw) => {
        const isClosed =
          (raw.close_date && raw.close_date.trim() !== '') ||
          (raw.close_cause && raw.close_cause.trim() !== '');

        const location =
          raw.address_outside && raw.address_outside.trim() !== ''
            ? raw.address_outside.trim()
            : `${raw.prefecture_name ?? ''}${raw.city_name ?? ''}${raw.street_number ?? ''}`;

        return {
          corporate_number: raw.corporate_number,
          name: raw.name,
          en_name: nonEmptyOrNull(raw.en_name),
          legal_type: kindLabel(raw.kind, 'ja'),
          location,
          update_date: raw.update_date,
          status: isClosed ? 'closed' : 'active',
          address_may_be_outdated: raw.hihyoji === '1',
        };
      });

      deps.logger.info('tool_access', {
        tool: 'search_corporate_by_name',
        count: results.length,
        duration_ms: Math.round(performance.now() - startTime),
        trace_id: trace.traceContext.traceId,
      });

      const structuredContent: SearchByNameOutput = {
        results,
        total_count: totalCount,
        next_cursor: nextCursor,
        data_as_of: dataAsOf,
        attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
      };

      const hasOutdated = results.some((r) => r.address_may_be_outdated);
      const summary = [
        `「${trimmed}」の検索結果です（全 ${totalCount} 件中 ${results.length} 件を表示）。`,
        ...(hasOutdated
          ? ['※登記上の所在地の表記が、住居表示の実施等により現在の住所と異なる可能性があります。']
          : []),
        ...(nextCursor
          ? ['※続きの検索結果を取得するには、返却された next_cursor を指定して再実行してください。']
          : []),
        `データ時点: ${dataAsOf}`,
        formatAttributionLine(NTA_CORPORATE_WEB_API_ATTRIBUTION),
      ].join('\n');

      return respondWithA2ui(
        summary,
        structuredContent,
        { name: trimmed, ...(prefecture ? { prefecture } : {}), limit },
        trace.traceContext.traceId,
      );
    },
  );
}
