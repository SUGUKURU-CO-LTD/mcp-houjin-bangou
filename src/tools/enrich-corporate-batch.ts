/**
 * T7: enrich_corporate_batch
 * 法人マスタ限定バッチ名寄せ・属性補完ツール（1回最大20社）
 *
 * 根拠 / Source:
 *   - 法人番号公表データ（法人のみ）に限定し、最大20社の社名または13桁法人番号から正式商号・郵便番号・本店所在地・存続状態を一括補完
 *   - 個人情報を含む適格請求書発行事業者登録番号（T番号）の一括照会は一切行わない
 *   - ホスト版 DB モードでは Stage 1 B-tree `WHERE name IN (...)` 一括解決 ＋ 未解決分の Stage 2 トライグラム検索の2段構成
 *   - ローカル Web-API モードでは `/4/num` 10件バッチ ＋ `/4/name` `mode='2'` 部分一致・1 RPS レート制限・中断シグナル保護に対応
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
  decodeZenginKana,
  extractCorporateKindDetails,
  normalizeCompanyName,
  sanitizeCompanyNameInput,
} from '../domain/normalizer.js';
import {
  compareCounterpartyName,
  extractLeadingPrefecture,
  extractSpelledOutKanaKind,
  sanitizeAddressInput,
} from '../domain/counterparty-matcher.js';
import { getToolAnnotations, type DataSourceMode } from '../domain/tool-annotations.js';
import {
  resolveCorporateCandidates,
  toHalfWidthAscii,
  type BatchEnrichQueryInput,
  type CorporationInfo,
  type DbCorporateDataProvider,
} from '../repository/corporate-repository.js';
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
  MISSING_DB_PROVIDER_MESSAGE,
  MISSING_NTA_CLIENT_MESSAGE,
  NTA_CORPORATE_HOST_ATTRIBUTION,
  NTA_CORPORATE_WEB_API_ATTRIBUTION,
  type ToolErrorResponse,
  type ToolSuccessResponse,
} from '../lib/tool-response.js';
import { buildBatchResultsA2ui } from '../a2ui/index.js';
import { Result } from '../lib/result.js';

const T_NUMBER_LIKE_REGEX = /^[\s\u3000]*[TtＴｔ][-‐‑–—―－\u2212\s]*[0-9０-９]{13}[\s\u3000]*$/u;

const BatchInputItemSchema = z
  .object({
    name: z
      .string()
      .max(200, '企業名は200文字以内で指定してください')
      .optional()
      .describe(
        "Company name to match/enrich (kanji, kana, Zengin kana like 'ｶ)ｽｸﾞｸﾙ', or registered English name). Do not input personal names or T-numbers.",
      ),
    corporate_number: z
      .string()
      .max(30, '法人番号は13桁の数字で指定してください')
      .optional()
      .describe('Optional known 13-digit corporate number to verify/enrich directly'),
    prefecture: z
      .string()
      .regex(/^(0[1-9]|[1-3][0-9]|4[0-7])$/, '都道府県コードは01〜47の2桁で指定してください')
      .optional()
      .describe("Optional 2-digit prefecture code ('01'-'47')"),
    address_hint: z
      .string()
      .max(300, '所在地ヒントは300文字以内で指定してください')
      .optional()
      .describe(
        "Optional head-office prefecture/city/address hint (e.g., '鹿児島県霧島市') to disambiguate homonymous corporations",
      ),
  })
  .strict();

const InputSchema = z
  .object({
    items: z
      .array(BatchInputItemSchema)
      .min(1, '1社以上を指定してください')
      .max(20, '一度に指定できる企業数は最大20社です / Maximum 20 corporations per batch')
      .describe(
        '1 to 20 corporate records to match or enrich; each item requires at least name or corporate_number (JCT T-numbers are rejected)',
      ),
  })
  .strict();

const BatchResultItemSchema = z
  .object({
    index: z.number().int().describe('0-based index corresponding to input items array'),
    input: z
      .object({
        name: z.string().nullable(),
        corporate_number: z.string().nullable(),
        prefecture: z.string().nullable(),
        address_hint: z.string().nullable(),
      })
      .strict(),
    status: z
      .enum(['matched', 'ambiguous', 'not_found', 'invalid_input'])
      .describe('Resolution status for this item'),
    match_confidence: z
      .enum(['exact', 'normalized', 'core_or_address', 'none'])
      .describe('Confidence tier of the match'),
    corporation: CorporationInfoSchema.nullable().describe(
      'Enriched published corporate master record when status is matched; null otherwise',
    ),
    candidates: z
      .array(SearchResultItemSchema)
      .describe('Up to 5 candidate corporations when status is ambiguous'),
    notes: z
      .array(z.string())
      .describe(
        'Objective normalization notes, closure/successor notes, or input validation errors',
      ),
  })
  .strict();

export const EnrichCorporateBatchOutputSchema = z
  .object({
    items: z.array(BatchResultItemSchema).describe('Ordered batch enrichment results'),
    summary_counts: z
      .object({
        total: z.number().int(),
        matched: z.number().int(),
        ambiguous: z.number().int(),
        not_found: z.number().int(),
        invalid_input: z.number().int(),
      })
      .strict()
      .describe('Count breakdown by resolution status'),
    data_as_of: z
      .string()
      .nullable()
      .describe('Date of the public corporate dataset (YYYY-MM-DD); null if unavailable'),
    attribution: z.string().describe('Attribution text required by NTA terms of service'),
  })
  .strict();

export type EnrichCorporateBatchInput = z.infer<typeof InputSchema>;
export type EnrichCorporateBatchOutput = z.infer<typeof EnrichCorporateBatchOutputSchema>;

const DESCRIPTION =
  "最大20社の企業名または13桁法人番号を国税庁の法人番号公表データと一括照合し、法人マスタ属性を補完します（T番号一括照会不可）。Batch-match and enrich 1-20 Japanese corporations in one call using public NTA Corporate Number data only (rejects JCT T-numbers per item as invalid_input to prevent bulk invoice lookups). Combines exact corporate_number lookup and 2-stage name/address disambiguation across abbreviations, 75 kanji variants, Zengin kana, and English names; per-item validation errors or multiple homonyms return status='invalid_input' or 'ambiguous' without failing the whole batch. Prefer verify_counterparty when auditing a single vendor with invoice T-number or reference_date.";

export interface EnrichCorporateBatchDeps {
  ntaClient?: NtaClient;
  dbProvider?: DbCorporateDataProvider;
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

function buildSummaryText(out: EnrichCorporateBatchOutput): string {
  const c = out.summary_counts;
  const header = `法人マスタ一括名寄せ結果（全 ${c.total} 件：特定完了 ${c.matched} 件 / 候補複数・要確認 ${c.ambiguous} 件 / 該当なし ${c.not_found} 件${c.invalid_input > 0 ? ` / 入力不備 ${c.invalid_input} 件` : ''}）`;
  const lines: string[] = [header];

  for (const item of out.items) {
    const label = item.input.name ?? item.input.corporate_number ?? `#${item.index + 1}`;
    if (item.status === 'matched' && item.corporation) {
      const corp = item.corporation;
      lines.push(
        `${item.index + 1}. [${item.status}] ${label} → ${corp.name}（法人番号: ${corp.corporate_number}, 〒${corp.post_code ?? '未登録'} ${corp.location}, 状態: ${corp.status}）`,
      );
    } else if (item.status === 'ambiguous') {
      lines.push(
        `${item.index + 1}. [ambiguous] ${label} → 候補 ${item.candidates.length} 件（${item.notes[0] ?? '要確認'}）`,
      );
    } else if (item.status === 'invalid_input') {
      lines.push(
        `${item.index + 1}. [invalid_input] ${label} → ${item.notes[0] ?? '入力形式エラー'}`,
      );
    } else {
      lines.push(`${item.index + 1}. [not_found] ${label} → 該当なし`);
    }
  }

  lines.push(`データ時点: ${out.data_as_of ?? '不明'}`, formatAttributionLine(out.attribution));
  return lines.join('\n');
}

export function registerEnrichCorporateBatchTool(
  server: McpServer,
  deps: EnrichCorporateBatchDeps,
): void {
  const isDb =
    deps.dataSource === 'db' || (deps.dbProvider !== undefined && deps.ntaClient === undefined);
  const annotations = getToolAnnotations('enrich_corporate_batch', isDb ? 'db' : 'web-api');

  const respondWithA2ui = (
    summary: string,
    structured: EnrichCorporateBatchOutput,
    traceId: string,
  ): ToolSuccessResponse<EnrichCorporateBatchOutput> => {
    try {
      const a2uiResource = buildBatchResultsA2ui(structured);
      return createSuccessResponseWithA2ui(summary, structured, a2uiResource);
    } catch (err) {
      deps.logger.error('a2ui_build_failed', {
        tool: 'enrich_corporate_batch',
        error_type: err instanceof Error ? err.name : 'unknown_error',
        trace_id: traceId,
      });
      return createSuccessResponse(summary, structured);
    }
  };

  registerAppTool(
    server,
    'enrich_corporate_batch',
    {
      title: annotations.title,
      description: DESCRIPTION,
      inputSchema: InputSchema,
      outputSchema: EnrichCorporateBatchOutputSchema,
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
    async (
      args,
      extra,
    ): Promise<ToolSuccessResponse<EnrichCorporateBatchOutput> | ToolErrorResponse> => {
      const startTime = performance.now();
      const trace = extractTraceFromMcpExtra(extra);

      if (isDb && !deps.dbProvider) {
        deps.logger.error('tool_access', {
          tool: 'enrich_corporate_batch',
          duration_ms: Math.round(performance.now() - startTime),
          error_type: 'DATA_UNAVAILABLE',
          trace_id: trace.traceContext.traceId,
        });
        return createErrorResponse('DATA_UNAVAILABLE', MISSING_DB_PROVIDER_MESSAGE);
      }
      if (!isDb && !deps.ntaClient) {
        return createErrorResponse('DATA_UNAVAILABLE', MISSING_NTA_CLIENT_MESSAGE);
      }

      // 1. 各要素の事前検証・正規化（T番号混入の拒否、チェックデジット不一致の個別 invalid_input 化）
      const normalizedInputs: Array<{
        query: BatchEnrichQueryInput;
        echo: z.infer<typeof BatchResultItemSchema>['input'];
      }> = args.items.map((rawItem, idx) => {
        const pref = rawItem.prefecture ?? null;
        let cleanAddr: string | null = null;
        let invalidReason: string | null = null;

        if (rawItem.address_hint !== undefined && rawItem.address_hint !== '') {
          const addrRes = sanitizeAddressInput(rawItem.address_hint);
          if (!addrRes.ok) {
            if (addrRes.reason === 'control_char') {
              invalidReason = '所在地ヒントに制御文字は指定できません';
            }
          } else {
            cleanAddr = addrRes.sanitized;
          }
        }

        let cleanName: string | null = null;
        if (!invalidReason && rawItem.name !== undefined && rawItem.name !== '') {
          if (T_NUMBER_LIKE_REGEX.test(rawItem.name)) {
            invalidReason =
              '適格請求書発行事業者登録番号（T番号）の一括照会は提供していません。法人名または13桁の法人番号を指定してください';
          } else {
            const nameRes = sanitizeCompanyNameInput(rawItem.name);
            if (!nameRes.ok) {
              if (nameRes.reason === 'control_char') {
                invalidReason = '企業名に制御文字は指定できません';
              }
            } else {
              cleanName = nameRes.sanitized;
            }
          }
        }

        let cleanCorpNum: string | null = null;
        if (
          !invalidReason &&
          rawItem.corporate_number !== undefined &&
          rawItem.corporate_number.trim() !== ''
        ) {
          if (T_NUMBER_LIKE_REGEX.test(rawItem.corporate_number)) {
            invalidReason =
              '適格請求書発行事業者登録番号（T番号）の一括照会は提供していません。Tを除いた13桁の法人番号を指定してください';
          } else {
            const cnRes = normalizeAndValidateCorporateNumber(rawItem.corporate_number);
            if (!cnRes.isValid) {
              invalidReason =
                cnRes.reason === 'check_digit_mismatch'
                  ? '法人番号のチェックデジットが一致しません'
                  : '法人番号は13桁の半角数字で指定してください';
            } else {
              cleanCorpNum = cnRes.normalized;
            }
          }
        }

        if (!invalidReason && cleanName === null && cleanCorpNum === null) {
          invalidReason = '企業名（name）または法人番号（corporate_number）を指定してください';
        }

        return {
          query: {
            index: idx,
            name: cleanName,
            corporate_number: cleanCorpNum,
            prefecture: pref,
            address_hint: cleanAddr,
            invalid_reason: invalidReason,
          },
          echo: {
            name: cleanName,
            corporate_number:
              cleanCorpNum ??
              (rawItem.corporate_number && rawItem.corporate_number.trim() !== ''
                ? rawItem.corporate_number.trim()
                : null),
            prefecture: pref,
            address_hint: cleanAddr,
          },
        };
      });

      // 2. ホスト版 / DB モード: Stage 1 B-tree IN + Stage 2 トライグラム
      if (isDb && deps.dbProvider) {
        const dbRes = await deps.dbProvider.enrichBatch(normalizedInputs.map((n) => n.query));
        if (!dbRes.ok) {
          deps.logger.error('tool_access', {
            tool: 'enrich_corporate_batch',
            duration_ms: Math.round(performance.now() - startTime),
            error_type: dbRes.error.code,
            trace_id: trace.traceContext.traceId,
          });
          return createErrorResponse(
            dbRes.error.code === 'INVALID_INPUT' ? 'INVALID_INPUT' : 'DATA_UNAVAILABLE',
            dbRes.error.message,
          );
        }

        const outItems: EnrichCorporateBatchOutput['items'] = dbRes.value.items.map(
          (item, idx) => ({
            index: item.index,
            input: normalizedInputs[idx]?.echo ?? {
              name: null,
              corporate_number: null,
              prefecture: null,
              address_hint: null,
            },
            status: item.status,
            match_confidence: item.match_confidence,
            corporation: item.corporation ? toStrictCorporationInfoOutput(item.corporation) : null,
            candidates: item.candidates.map((c) => ({
              corporate_number: c.corporate_number,
              name: c.name,
              en_name: c.en_name ?? null,
              legal_type: c.legal_type,
              location: c.location,
              update_date: c.update_date,
              status: c.status,
              address_may_be_outdated: c.address_may_be_outdated,
            })),
            notes: item.notes,
          }),
        );

        const counts = {
          total: outItems.length,
          matched: outItems.filter((i) => i.status === 'matched').length,
          ambiguous: outItems.filter((i) => i.status === 'ambiguous').length,
          not_found: outItems.filter((i) => i.status === 'not_found').length,
          invalid_input: outItems.filter((i) => i.status === 'invalid_input').length,
        };

        const output: EnrichCorporateBatchOutput = {
          items: outItems,
          summary_counts: counts,
          data_as_of: dbRes.value.data_as_of,
          attribution: NTA_CORPORATE_HOST_ATTRIBUTION,
        };

        deps.logger.info('tool_access', {
          tool: 'enrich_corporate_batch',
          count: counts.matched,
          duration_ms: Math.round(performance.now() - startTime),
          trace_id: trace.traceContext.traceId,
        });

        return respondWithA2ui(buildSummaryText(output), output, trace.traceContext.traceId);
      }

      // 3. ローカル Web-API モード: 10件単位 /4/num バッチ + 重複排除 /4/name (mode='2') + 中断シグナル保護
      const ntaClient = deps.ntaClient;
      if (!ntaClient) {
        return createErrorResponse('DATA_UNAVAILABLE', MISSING_NTA_CLIENT_MESSAGE);
      }
      let dataAsOf: string | null = null;
      const resolvedMap = new Map<number, z.infer<typeof BatchResultItemSchema>>();

      for (const entry of normalizedInputs) {
        if (entry.query.invalid_reason) {
          resolvedMap.set(entry.query.index, {
            index: entry.query.index,
            input: entry.echo,
            status: 'invalid_input',
            match_confidence: 'none',
            corporation: null,
            candidates: [],
            notes: [entry.query.invalid_reason],
          });
        }
      }

      // 3a. 法人番号指定アイテムを最大10件ずつ /4/num で一括取得
      const numEntries = normalizedInputs.filter(
        (
          e,
        ): e is {
          query: BatchEnrichQueryInput & { corporate_number: string };
          echo: z.infer<typeof BatchResultItemSchema>['input'];
        } => !e.query.invalid_reason && e.query.corporate_number !== null,
      );
      if (numEntries.length > 0) {
        const uniqueNums = Array.from(new Set(numEntries.map((e) => e.query.corporate_number)));
        const corpByNumber = new Map<string, z.infer<typeof CorporationInfoSchema>>();

        for (let offset = 0; offset < uniqueNums.length; offset += 10) {
          if (extra.signal?.aborted) {
            return createErrorResponse('DATA_UNAVAILABLE', 'リクエストが中断されました。');
          }
          const chunk = uniqueNums.slice(offset, offset + 10);
          let apiRes: Awaited<ReturnType<NtaClient['lookupByNumber']>>;
          try {
            apiRes = await ntaClient.lookupByNumber({ numbers: chunk, history: '0' });
          } catch (err) {
            if (err instanceof RateLimitError) {
              return createErrorResponse(
                'RATE_LIMITED',
                '利用上限（レート制限）に達しました。しばらく待ってから再試行してください。',
              );
            }
            throw err;
          }
          if (Result.isErr(apiRes)) {
            const err = apiRes.error;
            if (err.code === 'http_403' || err.httpStatus === 429) {
              return createErrorResponse(
                'RATE_LIMITED',
                '利用上限（レート制限）に達しました。しばらく待ってから再試行してください。',
              );
            }
            if (err.code !== 'http_404' && err.httpStatus !== 404) {
              return createErrorResponse(
                'DATA_UNAVAILABLE',
                '国税庁公表データの取得に失敗しました。時間をおいて再試行してください。',
              );
            }
          } else {
            if (apiRes.value.header.lastUpdateDate) {
              dataAsOf = apiRes.value.header.lastUpdateDate;
            }
            for (const rawCorp of apiRes.value.corporations) {
              if (rawCorp.process === '99') continue;
              if (!corpByNumber.has(rawCorp.corporate_number) || rawCorp.latest === '1') {
                corpByNumber.set(rawCorp.corporate_number, mapNtaRawCorporationToOutput(rawCorp));
              }
            }
          }
        }

        for (const entry of numEntries) {
          const found = corpByNumber.get(entry.query.corporate_number) ?? null;
          if (!found) {
            resolvedMap.set(entry.query.index, {
              index: entry.query.index,
              input: entry.echo,
              status: 'not_found',
              match_confidence: 'none',
              corporation: null,
              candidates: [],
              notes: [
                `指定された法人番号 (${entry.query.corporate_number}) に該当する公表データがありません`,
              ],
            });
            continue;
          }
          const notes: string[] = [];
          if (entry.query.name) {
            const nc = compareCounterpartyName(entry.query.name, found.name, {
              officialEnName: found.en_name,
              officialKana: found.name_kana,
            });
            if (nc.status === 'mismatch') {
              notes.push(`入力社名「${entry.query.name}」と公表商号「${found.name}」が異なります`);
            } else if (nc.differences.length > 0) {
              notes.push(...nc.differences);
            }
          }
          if (found.status === 'closed') {
            notes.push(
              found.successor_corporate_number
                ? `閉鎖法人（承継先法人番号: ${found.successor_corporate_number}）`
                : '閉鎖法人',
            );
          }
          resolvedMap.set(entry.query.index, {
            index: entry.query.index,
            input: entry.echo,
            status: 'matched',
            match_confidence: 'exact',
            corporation: found,
            candidates: [],
            notes,
          });
        }
      }

      // 3b. 商号指定アイテムを重複排除キャッシュ付きで /4/name (mode='2') 照会
      const searchCache = new Map<string, CorporationInfo[]>();

      for (const entry of normalizedInputs) {
        if (resolvedMap.has(entry.query.index)) continue;
        if (extra.signal?.aborted) {
          return createErrorResponse('DATA_UNAVAILABLE', 'リクエストが中断されました。');
        }

        const queryName = entry.query.name;
        if (queryName === null || queryName === '') continue;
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

        const explicitPref = entry.query.prefecture;
        const hintPref = extractLeadingPrefecture(entry.query.address_hint)?.code ?? null;
        const effectivePref = explicitPref ?? hintPref;
        const target: '1' | '3' = pureLatin ? '3' : '1';
        const cacheKey = `${target}|${searchTerm}|${effectivePref ?? ''}`;

        let mappedList = searchCache.get(cacheKey);
        if (mappedList === undefined) {
          const callSearch = async (
            term: string,
            mode: '1' | '2',
            tgt: '1' | '3',
            addr?: string | null,
          ) => {
            try {
              return await ntaClient.searchByName({
                name: term,
                mode,
                target: tgt,
                ...(addr ? { address: addr } : {}),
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

          const isZeroOr404 = (res: Awaited<ReturnType<typeof callSearch>>): boolean =>
            (Result.isOk(res) &&
              res.value.corporations.filter((c) => c.process !== '99').length === 0) ||
            (Result.isErr(res) && (res.error.code === 'http_404' || res.error.httpStatus === 404));

          let apiRes = await callSearch(searchTerm, '2', target, effectivePref);
          // address_hint 由来の都道府県で0件かつ explicitPref でない場合は全国検索にフォールバック
          if (
            explicitPref === null &&
            hintPref !== null &&
            !extra.signal?.aborted &&
            isZeroOr404(apiRes)
          ) {
            apiRes = await callSearch(searchTerm, '2', target, null);
          }
          // ヒット過多 (http_400) の場合は mode='1' にフォールバック
          if (Result.isErr(apiRes) && apiRes.error.httpStatus === 400 && !extra.signal?.aborted) {
            apiRes = await callSearch(queryName, '1', target, effectivePref);
          }
          // 純ラテン文字で target='3'（登録英語商号）が0件/404/400の場合は英語コア名 → target='1'（ラテン文字商号）へフォールバック
          if (
            pureLatin &&
            !extra.signal?.aborted &&
            (isZeroOr404(apiRes) || (Result.isErr(apiRes) && apiRes.error.httpStatus === 400))
          ) {
            if (latinCore.length >= 2 && latinCore.toLowerCase() !== searchTerm.toLowerCase()) {
              apiRes = await callSearch(latinCore, '2', '3', effectivePref);
              if (
                explicitPref === null &&
                hintPref !== null &&
                !extra.signal?.aborted &&
                isZeroOr404(apiRes)
              ) {
                apiRes = await callSearch(latinCore, '2', '3', null);
              }
            }
            if (
              !extra.signal?.aborted &&
              (isZeroOr404(apiRes) || (Result.isErr(apiRes) && apiRes.error.httpStatus === 400))
            ) {
              const target1Term = latinCore.length >= 2 ? latinCore : queryName;
              apiRes = await callSearch(target1Term, '2', '1', effectivePref);
              if (
                explicitPref === null &&
                hintPref !== null &&
                !extra.signal?.aborted &&
                isZeroOr404(apiRes)
              ) {
                apiRes = await callSearch(target1Term, '2', '1', null);
              }
            }
          }

          if (Result.isErr(apiRes)) {
            const err = apiRes.error;
            if (err.code === 'http_403' || err.httpStatus === 429) {
              deps.logger.warn('tool_access', {
                tool: 'enrich_corporate_batch',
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
            if (err.httpStatus === 400) {
              resolvedMap.set(entry.query.index, {
                index: entry.query.index,
                input: entry.echo,
                status: 'ambiguous',
                match_confidence: 'none',
                corporation: null,
                candidates: [],
                notes: ['該当件数が多すぎるため都道府県や正式法人格を指定して絞り込んでください'],
              });
              continue;
            }
            if (err.code === 'http_404' || err.httpStatus === 404) {
              mappedList = [];
            } else {
              deps.logger.error('tool_access', {
                tool: 'enrich_corporate_batch',
                duration_ms: Math.round(performance.now() - startTime),
                error_type: err.code,
                trace_id: trace.traceContext.traceId,
              });
              return createErrorResponse(
                'DATA_UNAVAILABLE',
                '国税庁公表データの検索に失敗しました。時間をおいて再試行してください。',
              );
            }
          } else {
            if (apiRes.value.header.lastUpdateDate) {
              dataAsOf = apiRes.value.header.lastUpdateDate;
            }
            mappedList = apiRes.value.corporations
              .filter((c) => c.process !== '99')
              .map((c) => strictOutputToCorporationInfo(mapNtaRawCorporationToOutput(c)));
          }
          searchCache.set(cacheKey, mappedList);
        }

        const resolved = resolveCorporateCandidates(
          mappedList,
          queryName,
          entry.query.address_hint,
        );
        resolvedMap.set(entry.query.index, {
          index: entry.query.index,
          input: entry.echo,
          status: resolved.status,
          match_confidence: resolved.match_confidence,
          corporation: resolved.corporation
            ? toStrictCorporationInfoOutput(resolved.corporation)
            : null,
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
        });
      }

      const orderedItems: EnrichCorporateBatchOutput['items'] = normalizedInputs.map(
        (e) =>
          resolvedMap.get(e.query.index) ?? {
            index: e.query.index,
            input: e.echo,
            status: 'not_found' as const,
            match_confidence: 'none' as const,
            corporation: null,
            candidates: [],
            notes: [],
          },
      );

      const counts = {
        total: orderedItems.length,
        matched: orderedItems.filter((i) => i.status === 'matched').length,
        ambiguous: orderedItems.filter((i) => i.status === 'ambiguous').length,
        not_found: orderedItems.filter((i) => i.status === 'not_found').length,
        invalid_input: orderedItems.filter((i) => i.status === 'invalid_input').length,
      };

      const output: EnrichCorporateBatchOutput = {
        items: orderedItems,
        summary_counts: counts,
        data_as_of: dataAsOf,
        attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
      };

      deps.logger.info('tool_access', {
        tool: 'enrich_corporate_batch',
        count: counts.matched,
        duration_ms: Math.round(performance.now() - startTime),
        trace_id: trace.traceContext.traceId,
      });

      return respondWithA2ui(buildSummaryText(output), output, trace.traceContext.traceId);
    },
  );
}
