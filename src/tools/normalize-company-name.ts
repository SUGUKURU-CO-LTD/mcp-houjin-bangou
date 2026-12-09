/**
 * T5: normalize_company_name
 * 企業名の表記ゆれを正規化 (ローカル処理)
 *
 * 根拠 / Source:
 *   docs/plan/corp-check-interface-v1.md §1.5, §3.1, §4, §6.2
 *   国税庁仕様書 第二編 §4.6.2 (target=1 の内蔵あいまい検索の挙動補完)
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  applyOldToNew,
  normalizeCompanyName,
  sanitizeCompanyNameInput,
  type KindHint,
} from '../domain/normalizer.js';
import { getToolAnnotations } from '../domain/tool-annotations.js';
import { createErrorResponse, createSuccessResponse } from '../lib/tool-response.js';

const InputSchema = z
  .object({
    raw_name: z
      .string()
      .min(1, '正規化する企業名を指定してください')
      .max(200, '企業名は200文字以内で指定してください')
      .describe(
        "Raw company name string (1-200 chars, Japanese or Latin, e.g., '（株）髙橋商事', 'ｶ)ｽｸﾞｸﾙ', 'SUGUKURU CO., LTD.')",
      ),
  })
  .strict();

const OutputSchema = z
  .object({
    normalized_name: z.string().describe('正規化された企業名'),
    legal_type: z.string().nullable().describe('検出された法人種別（未検出の場合は null）'),
    search_query_optimized: z.string().describe('検索用に最適化されたコア企業名'),
  })
  .strict();

export type NormalizeCompanyNameInput = z.infer<typeof InputSchema>;
export type NormalizeCompanyNameOutput = z.infer<typeof OutputSchema>;

const DESCRIPTION_JA =
  "企業名の表記ゆれ（前後株・略称・全銀協半角カナ・旧字体75字種・英字法人格）をローカルで正規化します。Deterministically normalize a company name offline across NFKC width, 75 old-to-new kanji variants, IVS stripping, and legal-entity abbreviations ('(株)', '㈱', Zengin half-width kana such as 'ｶ)'/'(ｶ', and English suffixes like 'Co., Ltd.'/'K.K.'/'LLC'), returning normalized_name, legal_type, and entity-stripped search_query_optimized. Already-normalized or non-Japanese names return unchanged with legal_type=null; control-character or whitespace-only inputs return INVALID_INPUT. Call before search_corporate_by_name in local web-api mode or for offline CRM deduplication.";

const KIND_HINT_TO_LABEL: Record<KindHint, string | null> = {
  kabushiki_kaisha: '株式会社',
  yugen_kaisha: '有限会社',
  gomei_kaisha: '合名会社',
  goshi_kaisha: '合資会社',
  godo_kaisha: '合同会社',
  ippan_shadan_hojin: '一般社団法人',
  ippan_zaidan_hojin: '一般財団法人',
  koueki_shadan_hojin: '公益社団法人',
  koueki_zaidan_hojin: '公益財団法人',
  npo_hojin: '特定非営利活動法人',
  state_agency: '国の機関',
  local_government: '地方公共団体',
  other_registered: 'その他の設立登記法人',
  foreign_company: '外国会社等',
  other: null,
  unknown: null,
};

const EXPANDABLE_CORPORATE_KIND_HINTS = new Set<KindHint>([
  'kabushiki_kaisha',
  'yugen_kaisha',
  'gomei_kaisha',
  'goshi_kaisha',
  'godo_kaisha',
  'ippan_shadan_hojin',
  'ippan_zaidan_hojin',
  'koueki_shadan_hojin',
  'koueki_zaidan_hojin',
  'npo_hojin',
]);

export function registerNormalizeCompanyNameTool(server: McpServer): void {
  const annotations = getToolAnnotations('normalize_company_name', 'web-api');

  server.registerTool(
    'normalize_company_name',
    {
      title: annotations.title,
      description: DESCRIPTION_JA,
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      annotations: {
        title: annotations.title,
        readOnlyHint: annotations.readOnlyHint,
        destructiveHint: annotations.destructiveHint,
        idempotentHint: annotations.idempotentHint,
        openWorldHint: annotations.openWorldHint,
      },
    },
    async (args) => {
      const { raw_name } = args;
      const sanitizedInput = sanitizeCompanyNameInput(raw_name);
      if (!sanitizedInput.ok) {
        return createErrorResponse(
          'INVALID_INPUT',
          sanitizedInput.reason === 'control_char'
            ? '企業名に制御文字は指定できません。'
            : '正規化する企業名を指定してください。',
        );
      }
      const result = normalizeCompanyName(sanitizedInput.sanitized);

      const topCandidate = result.normalized_candidates[0];
      if (!topCandidate) {
        return createErrorResponse('INVALID_INPUT', '正規化する企業名を指定してください。');
      }
      const legalType = KIND_HINT_TO_LABEL[topCandidate.kind_hint] ?? null;
      const extractedCore = result.extracted_core_name;
      const rawCoreName =
        extractedCore || topCandidate.name || sanitizedInput.sanitized.normalize('NFKC');
      const searchQueryOptimized = applyOldToNew(rawCoreName);

      // (株) などの略称を正式名称に展開した商号を生成（汎用区分ラベルは上書きせず、法人種別単独入力の二重付与も防ぐ）
      let normalizedName = topCandidate.name;
      if (
        extractedCore &&
        legalType &&
        EXPANDABLE_CORPORATE_KIND_HINTS.has(topCandidate.kind_hint)
      ) {
        if (topCandidate.prefix_or_suffix === 'mae_kabu') {
          normalizedName = `${legalType}${extractedCore}`;
        } else if (topCandidate.prefix_or_suffix === 'ato_kabu') {
          normalizedName = `${extractedCore}${legalType}`;
        }
      }

      const structuredContent: NormalizeCompanyNameOutput = {
        normalized_name: normalizedName,
        legal_type: legalType,
        search_query_optimized: searchQueryOptimized,
      };

      const summary = `会社名の正規化結果: "${normalizedName}"（法人種別: ${legalType ?? '未検出'}、検索最適化名: "${searchQueryOptimized}"）`;

      return createSuccessResponse(summary, structuredContent);
    },
  );
}
