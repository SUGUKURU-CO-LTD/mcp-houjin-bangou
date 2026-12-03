/**
 * Corporate Data Provider Interface & Database Implementation
 *
 * 根拠 / Source:
 *   docs/plan/corp-check-interface-v1.md §1, §6.1, §6.2 (v1.9 凍結仕様)
 *   実装指示書v1 §5(B4):
 *     - データ源の切り替え（ホスト版はDB、ローカル版はWeb-API）は、設定1か所で行う。
 *     - 名前検索の一致方式: 1〜2文字は前方一致、3文字以上は部分一致（半角/全角英数字の双方に一致）
 *     - 処理区分 '99'（削除）は検索・照会結果から除外
 *     - DB エラーログに入力値（\nparams:）を残さない
 */

import {
  eq,
  and,
  or,
  isNull,
  isNotNull,
  ne,
  like,
  ilike,
  inArray,
  notInArray,
  desc,
  asc,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { DbClient } from '../db/client.js';
import { datasetVersions, corporateNumbers } from '../db/schema.js';
import { Result } from '../lib/result.js';
import { formatErrorWithCause } from '../lib/errors.js';
import { kindLabel } from '../domain/kind-codes.js';
import { closeCauseLabel } from '../domain/close-cause-codes.js';
import { processLabel } from '../domain/process-codes.js';
import {
  applyOldToNew,
  decodeZenginKana,
  extractCorporateKindDetails,
  hiraganaToKatakana,
  sanitizeCompanyNameInput,
} from '../domain/normalizer.js';
import {
  compareCounterpartyAddress,
  compareCounterpartyName,
  extractLeadingPrefecture,
  extractSpelledOutKanaKind,
} from '../domain/counterparty-matcher.js';
import { encodeNameSearchCursor, validateNameSearchCursor } from '../lib/pagination.js';
import { NTA_CORPORATE_HOST_ATTRIBUTION } from '../lib/tool-response.js';

function codePointLength(input: string): number {
  return Array.from(input).length;
}

function toAsciiTitleCase(input: string): string {
  return input
    .toLowerCase()
    .replace(/(^|[\s\u3000・\-./&()+])([a-z])/g, (_m, sep: string, ch: string) => {
      return `${sep}${ch.toUpperCase()}`;
    });
}

/**
 * PostgreSQL LIKE / ILIKE 検索用ワイルドカード文字のエスケープ
 * %, _, \ をエスケープして通常のリテラル文字として解釈させる。
 */
export function escapeLikeWildcards(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/**
 * 全角英数記号 (U+FF01..U+FF5E) を半角 ASCII (U+0021..U+007E) に変換する
 */
export function toHalfWidthAscii(input: string): string {
  return input.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

/**
 * 半角 ASCII 英数記号 (U+0021..U+007E) を全角 (U+FF01..U+FF5E) に変換する
 */
export function toFullWidthAscii(input: string): string {
  return input.replace(/[\x21-\x7E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xfee0));
}

/**
 * 商業登記・国税庁 CSV では英数字が全角・商号内空白が全角スペース (U+3000)（例: Ａｐｐｌｅ　Ｊａｐａｎ合同会社）で
 * 格納される一方、normalize_company_name (NFKC) や手入力では半角（Apple Japan、NTTデータ）になるため、
 * 半角または全角 ASCII を含む検索語は文字幅および空白幅 (U+0020 ⇔ U+3000) の双方のバリエーションを展開する。
 */
export function buildAsciiWidthSearchVariants(
  query: string,
  includeCaseVariantsForLike = false,
): string[] {
  const hasHalfAscii = /[\x21-\x7E]/.test(query);
  const hasFullAscii = /[\uFF01-\uFF5E]/.test(query);
  if (!hasHalfAscii && !hasFullAscii) {
    return [query];
  }

  const half = toHalfWidthAscii(query).replace(/\u3000/g, ' ');
  const halfTitle = toAsciiTitleCase(half);
  const halfUpper = half.toUpperCase();
  const halfLower = half.toLowerCase();
  const toFullWithSpace = (s: string): string => toFullWidthAscii(s).replace(/ /g, '\u3000');

  const variants = new Set<string>([
    query,
    half,
    toFullWithSpace(half),
    toFullWithSpace(halfTitle),
    toFullWithSpace(halfUpper),
    toFullWithSpace(halfLower),
  ]);

  if (/[ ・]/.test(half)) {
    const compactHalf = half.replace(/[ ・]+/g, '');
    if (compactHalf.length > 0) {
      variants.add(compactHalf);
      variants.add(toFullWidthAscii(compactHalf));
      variants.add(toFullWidthAscii(toAsciiTitleCase(half).replace(/[ ・]+/g, '')));
      variants.add(toFullWidthAscii(halfUpper.replace(/[ ・]+/g, '')));
    }
  }

  if (half.includes(' ')) {
    variants.add(half.replace(/ /g, '\u3000'));
    variants.add(toFullWidthAscii(half));
  }

  if (includeCaseVariantsForLike) {
    variants.add(halfTitle);
    variants.add(halfUpper);
    variants.add(halfLower);
  }

  return Array.from(variants);
}

export const MAX_SEARCH_VARIANTS = 8;

const HIRAGANA_ONLY_PATTERN = /^(?=.*[\u3041-\u3096])[\u3041-\u3096\u30FC\s\u3000・]+$/u;

/**
 * 商業登記の旧かな表記（キヤノン、富士フイルム、キユーピー、シヤチハタ、チヨダ等）と
 * 一般入力の小書きカナを双方向に展開する連語ペア
 */
const SMALL_LARGE_KANA_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['キャ', 'キヤ'],
  ['キュ', 'キユ'],
  ['キョ', 'キヨ'],
  ['シャ', 'シヤ'],
  ['シュ', 'シユ'],
  ['ショ', 'シヨ'],
  ['チャ', 'チヤ'],
  ['チュ', 'チユ'],
  ['チョ', 'チヨ'],
  ['ジャ', 'ジヤ'],
  ['ジュ', 'ジユ'],
  ['ジョ', 'ジヨ'],
  ['ファ', 'フア'],
  ['フィ', 'フイ'],
  ['フェ', 'フエ'],
  ['フォ', 'フオ'],
  ['ティ', 'テイ'],
  ['ディ', 'デイ'],
];

/**
 * 商業登記で旧字体が正式商号として頻出する主要漢字の新字 → 旧字逆展開マップ
 * （例: 野村証券 → 野村證券、高橋 → 髙橋、川崎/山崎 → 山﨑、日本製鉄 → 日本製鐵）
 */
const COMMERCIAL_NEW_TO_OLD_KANJI: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['証', ['證']],
  ['高', ['髙']],
  ['崎', ['﨑']],
  ['吉', ['𠮷']],
  ['斎', ['齋']],
  ['斉', ['齊']],
  ['浜', ['濱', '濵']],
  ['沢', ['澤']],
  ['広', ['廣']],
  ['桜', ['櫻']],
  ['辺', ['邊', '邉']],
  ['鉄', ['鐵']],
  ['国', ['國']],
  ['会', ['會']],
  ['栄', ['榮']],
  ['実', ['實']],
  ['寿', ['壽']],
  ['総', ['總']],
  ['島', ['嶋']],
  ['富', ['冨']],
  ['柳', ['栁']],
  ['徳', ['德']],
  ['真', ['眞']],
];

function buildCoreNameVariants(
  coreQuery: string,
  isShortQuery: boolean,
  maxVariants: number,
): string[] {
  const trimmed = coreQuery.trim();
  if (trimmed.length === 0) {
    return [];
  }

  const variants = new Set<string>();
  const addVariant = (candidate: string): void => {
    if (variants.size >= maxVariants) return;
    if (candidate.length === 0) return;
    if (!isShortQuery && codePointLength(candidate) < 3) return;
    variants.add(candidate);
  };

  variants.add(trimmed);

  // 1. 旧字体 → 新字体
  const newForm = applyOldToNew(trimmed);
  addVariant(newForm);

  // 2. 英数全半角 & スペース・中点 (U+0020 ⇔ U+3000 / 中点 / 空白除去)
  for (const base of [trimmed, newForm]) {
    for (const w of buildAsciiWidthSearchVariants(base, isShortQuery)) {
      addVariant(w);
    }
    if (/[ \u3000・]/.test(base)) {
      if (/[ \u3000]/.test(base)) {
        addVariant(base.replace(/[ \u3000]+/g, '\u3000'));
        addVariant(base.replace(/[ \u3000]+/g, ' '));
        addVariant(base.replace(/[ \u3000]+/g, '・'));
      }
      addVariant(base.replace(/[ \u3000・]+/g, ''));
    }
  }

  // 3. ひらがなのみのクエリ → カタカナ併記
  if (HIRAGANA_ONLY_PATTERN.test(newForm)) {
    addVariant(hiraganaToKatakana(newForm));
  }

  // 4. 小書きカナ ⇔ 大書きカナ 双方向展開（キャノン⇔キヤノン、富士フィルム⇔富士フイルム等）
  const kanaBases = Array.from(variants).slice(0, 3);
  for (const base of kanaBases) {
    let allToLarge = base;
    let allToSmall = base;
    for (const [smallDigraph, largeDigraph] of SMALL_LARGE_KANA_PAIRS) {
      if (base.includes(smallDigraph)) {
        addVariant(base.split(smallDigraph).join(largeDigraph));
        allToLarge = allToLarge.split(smallDigraph).join(largeDigraph);
      }
      if (base.includes(largeDigraph)) {
        addVariant(base.split(largeDigraph).join(smallDigraph));
        allToSmall = allToSmall.split(largeDigraph).join(smallDigraph);
      }
    }
    addVariant(allToLarge);
    addVariant(allToSmall);
  }

  // 5. 主要商業旧字体の新字 → 旧字 逆方向展開（野村証券→野村證券、高橋→髙橋、吉野家→𠮷野家等）
  let allPrimaryOld = newForm;
  let matchedKanjiGroups = 0;
  for (const [newChar, oldChars] of COMMERCIAL_NEW_TO_OLD_KANJI) {
    if (variants.size >= maxVariants) break;
    if (newForm.includes(newChar)) {
      matchedKanjiGroups += 1;
      const primaryOld = oldChars[0];
      if (primaryOld !== undefined) {
        allPrimaryOld = allPrimaryOld.split(newChar).join(primaryOld);
      }
      for (const oldChar of oldChars) {
        addVariant(newForm.split(newChar).join(oldChar));
      }
    }
  }
  if (matchedKanjiGroups >= 2) {
    addVariant(allPrimaryOld);
  }

  return Array.from(variants);
}

/**
 * DB 商号検索向けに、上限 (maxVariants) 付きで法人格略称・前後株・空白・英数全半角・
 * ひらがな→カタカナ・小書きカナ双方向・旧字体/新字体双方向の検索パターンを展開する。
 * 3文字以上クエリ (!isShortQuery) では pg_trgm GIN 索引を確実に利用するため 3文字未満への縮退を除外する。
 */
export function buildSearchNameVariants(
  query: string,
  isShortQuery = codePointLength(query.trim()) <= 2,
  maxVariants = MAX_SEARCH_VARIANTS,
): string[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return [];
  }

  const kindDetails = extractCorporateKindDetails(trimmed);
  if (kindDetails.hadKind && kindDetails.core.length > 0 && kindDetails.canonicalKind !== null) {
    const variants = new Set<string>();
    const addVariant = (candidate: string): void => {
      if (variants.size >= maxVariants) return;
      if (candidate.length === 0) return;
      if (!isShortQuery && codePointLength(candidate) < 3) return;
      variants.add(candidate);
    };

    const canonicalKind = kindDetails.canonicalKind;
    const coreIsShort = isShortQuery;
    // コア商号自体が1〜2文字（例: (株)アイ）でも法人格結合後は5文字以上になるため coreIsShort=true で縮退せず保持する
    const coreVariants = buildCoreNameVariants(kindDetails.core, true, 6);
    for (const cv of coreVariants) {
      const samePos =
        kindDetails.position === 'mae_kabu' ? `${canonicalKind}${cv}` : `${cv}${canonicalKind}`;
      addVariant(samePos);
      if (!coreIsShort && kindDetails.invertible) {
        const invertedPos =
          kindDetails.position === 'mae_kabu' ? `${cv}${canonicalKind}` : `${canonicalKind}${cv}`;
        addVariant(invertedPos);
      }
    }
    addVariant(trimmed);
    return Array.from(variants);
  }

  return buildCoreNameVariants(trimmed, isShortQuery, maxVariants);
}

/**
 * B-tree 索引 `idx_corporate_numbers_name` で先行取得する完全一致候補名リストを生成する。
 * 3文字以上の部分一致検索では前後双方の代表法人格を補完し、1〜2文字の前方一致検索 (isShortQuery) では
 * 前方一致仕様（`LIKE 'prefix%'`）を守るため後株・完全一致のみに限定する。
 * 法人格のみの検索語（例: "株式会社"）では空配列を返して先行取得をスキップする。
 */
export function buildPriorityExactNames(
  trimmedName: string,
  variants: string[],
  isShortQuery = codePointLength(trimmedName) <= 2,
): string[] {
  const kindDetails = extractCorporateKindDetails(trimmedName);
  if (kindDetails.core.length === 0) {
    return [];
  }

  const exactNames = new Set<string>();
  if (kindDetails.hadKind && kindDetails.canonicalKind !== null) {
    const canonicalKind = kindDetails.canonicalKind;
    const coreVariants = buildCoreNameVariants(kindDetails.core, true, 8);
    for (const cv of coreVariants) {
      const samePos =
        kindDetails.position === 'mae_kabu' ? `${canonicalKind}${cv}` : `${cv}${canonicalKind}`;
      exactNames.add(samePos);
      if (!isShortQuery && kindDetails.invertible) {
        const invertedPos =
          kindDetails.position === 'mae_kabu' ? `${cv}${canonicalKind}` : `${canonicalKind}${cv}`;
        exactNames.add(invertedPos);
      }
    }
    for (const v of variants) {
      exactNames.add(v);
    }
  } else {
    for (const v of variants.slice(0, 6)) {
      exactNames.add(v);
      exactNames.add(`${v}株式会社`);
      exactNames.add(`${v}合同会社`);
      exactNames.add(`${v}有限会社`);
      if (!isShortQuery) {
        exactNames.add(`株式会社${v}`);
        exactNames.add(`合同会社${v}`);
        exactNames.add(`有限会社${v}`);
      }
    }
  }

  return Array.from(exactNames).slice(0, 36);
}

export function buildEnglishAddress(
  enAddressOutside: string | null | undefined,
  enCityName: string | null | undefined,
  enPrefectureName: string | null | undefined,
): string | null {
  const outside = enAddressOutside?.trim() ?? '';
  if (outside !== '') {
    return outside;
  }
  const joined = [enCityName, enPrefectureName]
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter((s) => s !== '')
    .join(', ');
  return joined !== '' ? joined : null;
}

const EN_SEARCH_SUFFIX_REGEX =
  /(?:^|\s*,?\s*)\b(?:Kabushiki\s+Kaisha|Godo\s+Kaisha|Co\.?\s*,?\s*Ltd\.?|K\.?\s*K\.?|G\.?\s*K\.?|Incorporated|Inc\.?|Corporation|Corp\.?|Limited|Ltd\.?|LLC)\b\.?/gi;

/**
 * 英語商号逆引き検索向けに、半角 ASCII 正規化および英語法人格サフィックスを除去した検索候補を生成する（最大4件）。
 * pg_trgm GIN 索引を確実に利用するため、3コードポイント未満の候補は除外する。
 */
export function buildEnglishSearchVariants(trimmedName: string): string[] {
  const half = toHalfWidthAscii(trimmedName)
    .replace(/\u3000/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
  if (!/[A-Za-z]/.test(half)) {
    return [];
  }

  const variants = new Set<string>();
  const addVariant = (candidate: string): void => {
    if (variants.size >= 4) return;
    const clean = candidate.replace(/^[\s,]+|[\s,]+$/g, '').trim();
    if (clean.length === 0 || codePointLength(clean) < 3) return;
    variants.add(clean);
  };

  addVariant(half);

  const suffixRegex = new RegExp(EN_SEARCH_SUFFIX_REGEX.source, EN_SEARCH_SUFFIX_REGEX.flags);
  if (suffixRegex.test(half)) {
    const stripped = half
      .replace(new RegExp(EN_SEARCH_SUFFIX_REGEX.source, EN_SEARCH_SUFFIX_REGEX.flags), ' ')
      .replace(/\s+,/g, ',')
      .replace(/ {2,}/g, ' ')
      .replace(/^[\s,]+|[\s,]+$/g, '')
      .trim();
    addVariant(stripped);
  }

  if (half.includes(',')) {
    addVariant(half.replace(/,/g, '').replace(/ {2,}/g, ' ').trim());
  }

  return Array.from(variants);
}

export interface FuriganaSearchVariants {
  isZenginOrKanaQuery: boolean;
  priorityFurigana: string[];
  stage2Furigana: string[];
  coreKanaTokens: string[];
}

/**
 * 全銀協カナ略語（ｶ), ﾕ), ﾄﾞ) 等）・半角カナ・ひらがな入力に対して、
 * B-tree (`idx_corporate_numbers_furigana`) 用の完全一致候補と
 * `text_pattern_ops` / `gin_trgm_ops` 用の Stage 2 フリガナ検索候補を生成する。
 *
 * 注意: `furigana` 列の横断検索はホスト版 DB モード専用（国税庁 Web-API `/4/name` はフリガナ単独索引非対応）。
 */
export function buildFuriganaSearchVariants(
  trimmedName: string,
  isShortQuery = codePointLength(trimmedName) <= 2,
): FuriganaSearchVariants {
  const zengin = decodeZenginKana(trimmedName);
  if (!zengin.isZenginOrKanaQuery || zengin.coreKana.length === 0) {
    return {
      isZenginOrKanaQuery: false,
      priorityFurigana: [],
      stage2Furigana: [],
      coreKanaTokens: [],
    };
  }

  const prioritySet = new Set<string>();
  const stage2Set = new Set<string>();
  const coreTokens = new Set<string>(zengin.coreKanaVariants);

  const addPriority = (val: string): void => {
    if (prioritySet.size >= 24 || val.length === 0) return;
    prioritySet.add(val);
  };
  const addStage2 = (val: string): void => {
    if (stage2Set.size >= 8 || val.length === 0) return;
    stage2Set.add(val);
  };

  // フルスペルのカナ法人格（カブシキガイシャ / ｶﾌﾞｼｷｶﾞｲｼｬ 等）が含まれる場合、法人種別を除いたコアフリガナ（項番29形式）を最優先で追加
  const spelledKana = zengin.kanaKind === null ? extractSpelledOutKanaKind(trimmedName) : null;
  if (spelledKana !== null && spelledKana.coreKana.length > 0) {
    coreTokens.add(spelledKana.coreKana);
    addPriority(spelledKana.coreKana);
    addStage2(spelledKana.coreKana);
  }

  for (const ck of zengin.coreKanaVariants) {
    addPriority(ck);
    addStage2(ck);
  }

  // 小書きカナ ⇔ 大書きカナ 双方向展開（ｷﾔﾉﾝ ⇔ キャノン 等）
  const kanaExpandBases =
    spelledKana !== null
      ? [spelledKana.coreKana, ...zengin.coreKanaVariants.slice(0, 1)]
      : zengin.coreKanaVariants.slice(0, 2);
  for (const base of kanaExpandBases) {
    for (const [smallDigraph, largeDigraph] of SMALL_LARGE_KANA_PAIRS) {
      if (base.includes(smallDigraph)) {
        const expanded = base.split(smallDigraph).join(largeDigraph);
        coreTokens.add(expanded);
        addPriority(expanded);
        addStage2(expanded);
      }
      if (base.includes(largeDigraph)) {
        const expanded = base.split(largeDigraph).join(smallDigraph);
        coreTokens.add(expanded);
        addPriority(expanded);
        addStage2(expanded);
      }
    }
  }

  if (zengin.kanaKind !== null) {
    const kanaKind = zengin.kanaKind;
    for (const ck of zengin.coreKanaVariants.slice(0, 2)) {
      if (!isShortQuery || zengin.position === 'mae_kabu') {
        const prefixForm = `${kanaKind}${ck}`;
        addPriority(prefixForm);
        if (!isShortQuery && codePointLength(ck) < 3) {
          addStage2(prefixForm);
        }
      }
      if (zengin.invertible || zengin.position === 'ato_kabu') {
        const suffixForm = `${ck}${kanaKind}`;
        addPriority(suffixForm);
        if (!isShortQuery && codePointLength(ck) < 3) {
          addStage2(suffixForm);
        }
      }
    }
  } else {
    for (const ck of zengin.coreKanaVariants.slice(0, 3)) {
      addPriority(`${ck}カブシキガイシャ`);
      addPriority(`${ck}ゴウドウガイシャ`);
      addPriority(`${ck}ユウゲンガイシャ`);
      if (!isShortQuery) {
        addPriority(`カブシキガイシャ${ck}`);
        addPriority(`ゴウドウガイシャ${ck}`);
        addPriority(`ユウゲンガイシャ${ck}`);
      }
    }
  }

  return {
    isZenginOrKanaQuery: true,
    priorityFurigana: Array.from(prioritySet),
    stage2Furigana: Array.from(stage2Set),
    coreKanaTokens: Array.from(coreTokens),
  };
}

interface RankableCorporateRow {
  corporateNumber: string;
  name: string;
  furigana?: string | null;
  kind: string;
  closeDate?: string | null;
  closeCause?: string | null;
}

function comparePriorityCorporations(
  a: RankableCorporateRow,
  b: RankableCorporateRow,
  exactNames: ReadonlySet<string>,
  exactFurigana: ReadonlySet<string> = new Set(),
  coreKanaTokens: ReadonlySet<string> = new Set(),
): number {
  const aClosed = Boolean(a.closeDate || a.closeCause) ? 1 : 0;
  const bClosed = Boolean(b.closeDate || b.closeCause) ? 1 : 0;
  if (aClosed !== bClosed) {
    return aClosed - bClosed;
  }

  const coreList = Array.from(coreKanaTokens);
  const rankTier = (row: RankableCorporateRow): number => {
    const furiganaVal = row.furigana;
    if (
      exactNames.has(row.name) ||
      (furiganaVal !== null && furiganaVal !== undefined && exactFurigana.has(furiganaVal))
    ) {
      return 0;
    }
    if (
      coreList.length > 0 &&
      (coreList.some((c) => row.name.includes(c)) ||
        (furiganaVal !== null &&
          furiganaVal !== undefined &&
          coreList.some((c) => furiganaVal.includes(c))))
    ) {
      return 1;
    }
    return 2;
  };
  const aTier = rankTier(a);
  const bTier = rankTier(b);
  if (aTier !== bTier) {
    return aTier - bTier;
  }

  const kindTieBreak = (kind: string): number => {
    if (kind === '301') return 0; // 株式会社
    if (kind === '305') return 1; // 合同会社
    return 2;
  };
  const aKind = kindTieBreak(a.kind);
  const bKind = kindTieBreak(b.kind);
  if (aKind !== bKind) {
    return aKind - bKind;
  }

  return a.corporateNumber.localeCompare(b.corporateNumber);
}

/**
 * PostgreSQL クエリタイムアウト（エラーコード 57014: query_canceled）の判定
 */
export function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  return (
    e.code === '57014' ||
    (typeof e.message === 'string' &&
      (e.message.includes('statement timeout') || e.message.includes('canceling statement')))
  );
}

function writeCorporateRepositoryErrorLog(operation: string, err: unknown): void {
  const errorType = err instanceof Error ? err.name : 'UnknownError';
  const msg = formatErrorWithCause(err);
  process.stderr.write(
    JSON.stringify({
      level: 'error',
      severity: 'ERROR',
      time: new Date().toISOString(),
      logger: 'corporate_repository',
      operation,
      error_type: errorType,
      msg,
    }) + '\n',
  );
}

function nonEmptyOrNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed !== '' ? trimmed : null;
}

export interface CorporationInfo {
  corporate_number: string;
  name: string;
  name_kana: string | null;
  en_name: string | null;
  en_address: string | null;
  legal_type: string;
  location: string;
  post_code: string | null;
  assignment_date: string | null;
  update_date: string;
  change_date: string | null;
  process_code: string | null;
  process_label: string | null;
  status: 'active' | 'closed';
  close_date: string | null;
  close_cause: string | null;
  successor_corporate_number?: string | null;
  successorCorporateNumber: string | null;
  address_may_be_outdated?: boolean;
}

export type CorporateRecord = CorporationInfo;

export interface LookupCorporateResult {
  corporation: CorporationInfo;
  data_as_of: string;
  attribution: string;
}

export interface SearchCorporationItem {
  corporate_number: string;
  name: string;
  en_name?: string | null;
  legal_type: string;
  location: string;
  update_date: string;
  status: 'active' | 'closed';
  address_may_be_outdated?: boolean;
}

export interface SearchCorporateResult {
  results: SearchCorporationItem[];
  total_count?: number | null;
  next_cursor: string | null;
  data_as_of: string;
  attribution: string;
}

export interface CorporateError {
  code: 'INVALID_INPUT' | 'NOT_FOUND' | 'DATA_UNAVAILABLE' | 'INTERNAL_ERROR';
  message: string;
}

export type BatchItemResolutionStatus = 'matched' | 'ambiguous' | 'not_found' | 'invalid_input';
export type BatchMatchConfidence = 'exact' | 'normalized' | 'core_or_address' | 'none';

export interface BatchEnrichQueryInput {
  index: number;
  name: string | null;
  corporate_number: string | null;
  prefecture: string | null;
  address_hint: string | null;
  invalid_reason?: string | null;
}

export interface BatchEnrichResolvedItem {
  index: number;
  status: BatchItemResolutionStatus;
  match_confidence: BatchMatchConfidence;
  corporation: CorporationInfo | null;
  candidates: SearchCorporationItem[];
  notes: string[];
}

export interface BatchEnrichDbResult {
  items: BatchEnrichResolvedItem[];
  data_as_of: string;
  attribution: string;
}

export function mapDbRowToCorporationInfo(
  row: typeof corporateNumbers.$inferSelect,
): CorporationInfo {
  const isClosed = Boolean(row.closeDate || row.closeCause);
  const locationParts = [
    row.prefectureName,
    row.cityName,
    row.streetNumber,
    row.addressOutside,
  ].filter(Boolean);
  const location = locationParts.join('') || '所在地不明';

  const successorVal = nonEmptyOrNull(row.successorCorporateNumber);
  const enName = nonEmptyOrNull(row.enName);
  const enAddress = buildEnglishAddress(row.enAddressOutside, row.enCityName, row.enPrefectureName);
  const assignmentDate = nonEmptyOrNull(row.assignmentDate);
  const changeDate = nonEmptyOrNull(row.changeDate);
  const processCode = nonEmptyOrNull(row.process);
  const processLabelJa = processCode ? processLabel(processCode, 'ja') : null;

  const info = {
    corporate_number: row.corporateNumber,
    name: row.name,
    name_kana: nonEmptyOrNull(row.furigana),
    en_name: enName,
    en_address: enAddress,
    legal_type: kindLabel(row.kind),
    location,
    post_code: nonEmptyOrNull(row.postCode),
    assignment_date: assignmentDate,
    update_date: row.updateDate,
    change_date: changeDate,
    process_code: processCode,
    process_label: processLabelJa,
    status: (isClosed ? 'closed' : 'active') as 'active' | 'closed',
    close_date: nonEmptyOrNull(row.closeDate),
    close_cause: row.closeCause ? closeCauseLabel(row.closeCause) : null,
    ...(successorVal !== null ? { successor_corporate_number: successorVal } : {}),
    address_may_be_outdated: row.hihyoji === '1',
  } as CorporationInfo;

  // camelCase アクセサを非列挙プロパティとして定義し、strict OutputSchema (additionalProperties: false) と両立させる
  Object.defineProperty(info, 'successorCorporateNumber', {
    value: successorVal,
    enumerable: false,
    configurable: true,
    writable: true,
  });

  return info;
}

export function mapCorporationInfoToSearchItem(corp: CorporationInfo): SearchCorporationItem {
  return {
    corporate_number: corp.corporate_number,
    name: corp.name,
    en_name: corp.en_name,
    legal_type: corp.legal_type,
    location: corp.location,
    update_date: corp.update_date,
    status: corp.status,
    address_may_be_outdated: corp.address_may_be_outdated,
  };
}

/**
 * 商号検索候補群から、名称・英語名・フリガナ・所在地ヒント・存続状態に基づき
 * 単一法人の特定 (matched) / 候補複数・要確認 (ambiguous) / 該当なし (not_found) を決定論的に判定する。
 * DB モード・Web-API モード双方で共通利用する。
 */
export function resolveCorporateCandidates(
  candidatesInput: ReadonlyArray<CorporationInfo>,
  targetName: string,
  addressHint?: string | null,
): {
  status: 'matched' | 'ambiguous' | 'not_found';
  match_confidence: BatchMatchConfidence;
  corporation: CorporationInfo | null;
  candidates: SearchCorporationItem[];
  notes: string[];
} {
  if (candidatesInput.length === 0) {
    return {
      status: 'not_found',
      match_confidence: 'none',
      corporation: null,
      candidates: [],
      notes: [],
    };
  }

  // 重複除去
  const deduped: CorporationInfo[] = [];
  const seenNums = new Set<string>();
  for (const c of candidatesInput) {
    if (seenNums.has(c.corporate_number)) continue;
    seenNums.add(c.corporate_number);
    deduped.push(c);
  }

  const cleanHint = addressHint?.trim() ?? '';
  const scored = deduped.map((corp) => {
    const nameComp = compareCounterpartyName(targetName, corp.name, {
      officialEnName: corp.en_name,
      officialKana: corp.name_kana,
    });
    const addrComp =
      cleanHint !== ''
        ? compareCounterpartyAddress(cleanHint, corp.location, {
            officialEnAddress: corp.en_address,
            officialPostCode: corp.post_code,
            addressMayBeOutdated: corp.address_may_be_outdated,
          })
        : null;

    const nameTier =
      nameComp.status === 'exact'
        ? 0
        : nameComp.status === 'normalized_match'
          ? 1
          : nameComp.status === 'partial_match'
            ? 2
            : 3;

    const addrTier =
      addrComp === null
        ? 2
        : addrComp.status === 'exact' || addrComp.status === 'normalized_match'
          ? 0
          : addrComp.status === 'partial_match'
            ? 1
            : 3;

    return {
      corp,
      nameComp,
      addrComp,
      isActive: corp.status === 'active',
      nameTier,
      addrTier,
    };
  });

  scored.sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    if (a.nameTier !== b.nameTier) return a.nameTier - b.nameTier;
    if (a.addrTier !== b.addrTier) return a.addrTier - b.addrTier;
    return a.corp.corporate_number.localeCompare(b.corp.corporate_number);
  });

  const topSummaryCandidates = scored
    .slice(0, 5)
    .map((s) => mapCorporationInfoToSearchItem(s.corp));

  const buildMatchedNotes = (
    item: (typeof scored)[number],
    extraNotes: string[] = [],
  ): string[] => {
    const notes: string[] = [...extraNotes, ...item.nameComp.differences];
    if (item.corp.status === 'closed') {
      const succ = item.corp.successor_corporate_number ?? item.corp.successorCorporateNumber;
      notes.push(
        succ
          ? `閉鎖法人（承継先法人番号: ${succ}）`
          : `閉鎖法人${item.corp.close_cause ? `（${item.corp.close_cause}）` : ''}`,
      );
    }
    return Array.from(new Set(notes));
  };

  // 1. 存続中かつ完全一致・正規化一致 (nameTier <= 1)
  const activeStrong = scored.filter((s) => s.isActive && s.nameTier <= 1);
  const singleActiveStrong = activeStrong.length === 1 ? activeStrong[0] : undefined;
  if (singleActiveStrong !== undefined) {
    return {
      status: 'matched',
      match_confidence: singleActiveStrong.nameTier === 0 ? 'exact' : 'normalized',
      corporation: singleActiveStrong.corp,
      candidates: [],
      notes: buildMatchedNotes(singleActiveStrong),
    };
  }
  if (activeStrong.length > 1) {
    if (cleanHint !== '') {
      const addrExact = activeStrong.filter((s) => s.addrTier === 0);
      const singleAddrExact = addrExact.length === 1 ? addrExact[0] : undefined;
      if (singleAddrExact !== undefined) {
        return {
          status: 'matched',
          match_confidence: 'core_or_address',
          corporation: singleAddrExact.corp,
          candidates: [],
          notes: buildMatchedNotes(singleAddrExact, ['所在地ヒントにより同名法人から特定']),
        };
      }
      const addrPartial = activeStrong.filter((s) => s.addrTier <= 1);
      const singleAddrPartial = addrPartial.length === 1 ? addrPartial[0] : undefined;
      if (singleAddrPartial !== undefined) {
        return {
          status: 'matched',
          match_confidence: 'core_or_address',
          corporation: singleAddrPartial.corp,
          candidates: [],
          notes: buildMatchedNotes(singleAddrPartial, [
            '所在地ヒント（市区町村一致）により同名法人から特定',
          ]),
        };
      }
    }
    return {
      status: 'ambiguous',
      match_confidence: 'none',
      corporation: null,
      candidates: activeStrong.slice(0, 5).map((s) => mapCorporationInfoToSearchItem(s.corp)),
      notes: [`同名の存続法人が複数存在します（候補 ${activeStrong.length} 件）`],
    };
  }

  // 2. 存続中のコア一致・前後株反転一致 (nameTier === 2)
  const activePartial = scored.filter((s) => s.isActive && s.nameTier === 2);
  const activeOther = scored.filter((s) => s.isActive && s.nameTier > 2);
  const singleActivePartial =
    activePartial.length === 1 && activeOther.length === 0 ? activePartial[0] : undefined;
  if (singleActivePartial !== undefined) {
    return {
      status: 'matched',
      match_confidence: 'core_or_address',
      corporation: singleActivePartial.corp,
      candidates: [],
      notes: buildMatchedNotes(singleActivePartial),
    };
  }
  if (activePartial.length >= 1) {
    if (cleanHint !== '') {
      const addrMatched = activePartial.filter((s) => s.addrTier <= 1);
      const singleAddrMatched = addrMatched.length === 1 ? addrMatched[0] : undefined;
      if (singleAddrMatched !== undefined) {
        return {
          status: 'matched',
          match_confidence: 'core_or_address',
          corporation: singleAddrMatched.corp,
          candidates: [],
          notes: buildMatchedNotes(singleAddrMatched, ['所在地ヒントにより候補から特定']),
        };
      }
    }
    return {
      status: 'ambiguous',
      match_confidence: 'none',
      corporation: null,
      candidates: topSummaryCandidates,
      notes: ['複数の候補法人が該当するため一意に特定できません'],
    };
  }

  // 3. 存続法人が部分一致 (nameTier === 3) で存在する場合、閉鎖法人に誤吸着させず候補提示 (ambiguous) とする
  if (activeOther.length > 0) {
    return {
      status: 'ambiguous',
      match_confidence: 'none',
      corporation: null,
      candidates: topSummaryCandidates,
      notes: ['完全一致する法人がなく、部分一致する候補法人が存在します'],
    };
  }

  // 4. 閉鎖法人のみヒットした場合: 完全一致・正規化一致・コア一致が1社のみなら閉鎖法人として特定
  const closedStrongOrPartial = scored.filter((s) => !s.isActive && s.nameTier <= 2);
  const singleClosed =
    closedStrongOrPartial.length === 1 && scored.length === 1
      ? closedStrongOrPartial[0]
      : undefined;
  if (singleClosed !== undefined) {
    return {
      status: 'matched',
      match_confidence:
        singleClosed.nameTier === 0
          ? 'exact'
          : singleClosed.nameTier === 1
            ? 'normalized'
            : 'core_or_address',
      corporation: singleClosed.corp,
      candidates: [],
      notes: buildMatchedNotes(singleClosed),
    };
  }
  if (closedStrongOrPartial.length > 1 && cleanHint !== '') {
    const addrMatched = closedStrongOrPartial.filter((s) => s.addrTier <= 1);
    const singleClosedAddr = addrMatched.length === 1 ? addrMatched[0] : undefined;
    if (singleClosedAddr !== undefined) {
      return {
        status: 'matched',
        match_confidence: 'core_or_address',
        corporation: singleClosedAddr.corp,
        candidates: [],
        notes: buildMatchedNotes(singleClosedAddr, ['所在地ヒントにより閉鎖法人を特定']),
      };
    }
  }

  return {
    status: 'ambiguous',
    match_confidence: 'none',
    corporation: null,
    candidates: topSummaryCandidates,
    notes: ['閉鎖法人を含む複数の候補が存在します'],
  };
}

export interface CorporateDataProvider {
  readonly mode: 'db' | 'web-api';
  lookupByNumber(corporateNumber: string): Promise<Result<LookupCorporateResult, CorporateError>>;
  searchByName(
    name: string,
    prefecture?: string,
    cursor?: string,
    limit?: number,
  ): Promise<Result<SearchCorporateResult, CorporateError>>;
}

interface BatchNameSearchPlan {
  req: BatchEnrichQueryInput;
  trimmedName: string;
  isShortQuery: boolean;
  effectivePref: string | null;
  isExplicitPref: boolean;
  variants: string[];
  priorityNames: string[];
  priorityNameSet: Set<string>;
  enVariants: string[];
  furiganaPlan: FuriganaSearchVariants;
  priorityFuriganaSet: Set<string>;
}

function doesRowMatchBatchStage2Plan(
  row: typeof corporateNumbers.$inferSelect,
  plan: BatchNameSearchPlan,
): boolean {
  if (row.process === '99') return false;
  if (
    plan.isExplicitPref &&
    plan.effectivePref !== null &&
    row.prefectureCode !== plan.effectivePref
  ) {
    return false;
  }
  const lowerName = row.name.toLowerCase();
  for (const v of plan.variants) {
    if (plan.isShortQuery ? row.name.startsWith(v) : lowerName.includes(v.toLowerCase())) {
      return true;
    }
  }
  if (row.enName) {
    const lowerEn = row.enName.toLowerCase();
    for (const ev of plan.enVariants) {
      if (lowerEn.includes(ev.toLowerCase())) {
        return true;
      }
    }
  }
  if (row.furigana) {
    const lowerFuri = row.furigana.toLowerCase();
    for (const fv of plan.furiganaPlan.stage2Furigana) {
      if (
        plan.isShortQuery || codePointLength(fv) < 3
          ? row.furigana.startsWith(fv)
          : lowerFuri.includes(fv.toLowerCase())
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * ホスト版: 自社 PostgreSQL データベースから公表法人情報を検索・取得するプロバイダー
 */
export class DbCorporateDataProvider implements CorporateDataProvider {
  readonly mode = 'db' as const;

  constructor(private db: DbClient) {}

  /**
   * 現在 active な最新の法人データセットバージョンを取得
   */
  private async getActiveVersion(): Promise<{ id: number; dataAsOf: string } | null> {
    const versions = await this.db
      .select({ id: datasetVersions.id, dataAsOf: datasetVersions.dataAsOf })
      .from(datasetVersions)
      .where(
        and(
          eq(datasetVersions.sourceType, 'nta_corporate_download'),
          eq(datasetVersions.status, 'active'),
        ),
      )
      .orderBy(desc(datasetVersions.importedAt))
      .limit(1);

    const first = versions[0];
    return first ?? null;
  }

  /**
   * 0件・該当なし時を含め、現在 active な法人データセットの基準日 (data_as_of) を取得する
   */
  async getActiveDataAsOf(): Promise<Result<string, CorporateError>> {
    try {
      const activeVersion = await this.getActiveVersion();
      if (!activeVersion) {
        return Result.err({
          code: 'INTERNAL_ERROR',
          message: 'Active corporate dataset not found in database',
        });
      }
      return Result.ok(activeVersion.dataAsOf);
    } catch (err) {
      if (isTimeoutError(err)) {
        return Result.err({
          code: 'DATA_UNAVAILABLE',
          message: 'データベースの検索が上限時間を超過しました。時間をおいて再試行してください。',
        });
      }
      writeCorporateRepositoryErrorLog('getActiveDataAsOf', err);
      return Result.err({
        code: 'INTERNAL_ERROR',
        message: 'データベースで予期しないエラーが発生しました。時間をおいて再試行してください。',
      });
    }
  }

  /**
   * 合併承継元の旧法人逆引き検索:
   * `successor_corporate_number` には単独索引がないため、必ず `name IN (...priorityNames)` を併用して
   * 既存 B-tree 索引 `idx_corporate_numbers_name` で高速に絞り込む。
   */
  async findMergedPredecessors(
    formerName: string,
    successorCorporateNumber: string,
  ): Promise<Result<CorporationInfo[], CorporateError>> {
    const sanitized = sanitizeCompanyNameInput(formerName);
    if (!sanitized.ok) {
      return Result.ok([]);
    }

    try {
      const activeVersion = await this.getActiveVersion();
      if (!activeVersion) {
        return Result.err({
          code: 'INTERNAL_ERROR',
          message: 'Active corporate dataset not found in database',
        });
      }

      const trimmed = sanitized.sanitized;
      const isShort = codePointLength(trimmed) <= 2;
      const variants = buildSearchNameVariants(trimmed, isShort);
      const priorityNames = buildPriorityExactNames(trimmed, variants, isShort);
      if (priorityNames.length === 0) {
        return Result.ok([]);
      }

      const notDeletedCondition = or(
        isNull(corporateNumbers.process),
        ne(corporateNumbers.process, '99'),
      );

      const rows = await this.db
        .select()
        .from(corporateNumbers)
        .where(
          and(
            eq(corporateNumbers.datasetVersionId, activeVersion.id),
            ...(notDeletedCondition ? [notDeletedCondition] : []),
            inArray(corporateNumbers.name, priorityNames),
            eq(corporateNumbers.successorCorporateNumber, successorCorporateNumber),
          ),
        )
        .orderBy(asc(corporateNumbers.corporateNumber))
        .limit(10)
        .offset(0);

      const nameSet = new Set(priorityNames);
      const valid = rows
        .filter(
          (r) =>
            r.process !== '99' &&
            r.successorCorporateNumber === successorCorporateNumber &&
            nameSet.has(r.name),
        )
        .map((r) => mapDbRowToCorporationInfo(r));

      return Result.ok(valid);
    } catch (err) {
      if (isTimeoutError(err)) {
        return Result.err({
          code: 'DATA_UNAVAILABLE',
          message: 'データベースの検索が上限時間を超過しました。時間をおいて再試行してください。',
        });
      }
      writeCorporateRepositoryErrorLog('findMergedPredecessors', err);
      return Result.err({
        code: 'INTERNAL_ERROR',
        message: 'データベースで予期しないエラーが発生しました。時間をおいて再試行してください。',
      });
    }
  }

  /**
   * 法人マスタ限定バッチ名寄せ（最大20社）:
   *   - Stage 0: 法人番号指定分の B-tree 一括取得 (`corporate_number IN (...)`)
   *   - Stage 1: 商号指定分の B-tree 一括完全一致解決 (`name IN (...)` / `furigana IN (...)`)
   *   - Stage 2: 未解決分・閉鎖法人のみヒット分・Stage 1 LIMIT 枯渇時のみトライグラム/前方一致検索を実行
   */
  async enrichBatch(
    requests: ReadonlyArray<BatchEnrichQueryInput>,
  ): Promise<Result<BatchEnrichDbResult, CorporateError>> {
    try {
      const activeVersion = await this.getActiveVersion();
      if (!activeVersion) {
        return Result.err({
          code: 'INTERNAL_ERROR',
          message: 'Active corporate dataset not found in database',
        });
      }

      const notDeletedCondition = or(
        isNull(corporateNumbers.process),
        ne(corporateNumbers.process, '99'),
      );

      const resultsByIndex = new Map<number, BatchEnrichResolvedItem>();

      // 1. 事前入力エラー分の確定
      for (const req of requests) {
        if (req.invalid_reason) {
          resultsByIndex.set(req.index, {
            index: req.index,
            status: 'invalid_input',
            match_confidence: 'none',
            corporation: null,
            candidates: [],
            notes: [req.invalid_reason],
          });
        }
      }

      // 2. 法人番号指定アイテムの一括取得
      const numberRequests = requests.filter(
        (r): r is BatchEnrichQueryInput & { corporate_number: string } =>
          !r.invalid_reason && r.corporate_number !== null && r.corporate_number !== '',
      );
      if (numberRequests.length > 0) {
        const uniqueNums = Array.from(new Set(numberRequests.map((r) => r.corporate_number)));
        const uniqueNumSet = new Set(uniqueNums);

        const numRows = await this.db
          .select()
          .from(corporateNumbers)
          .where(
            and(
              eq(corporateNumbers.datasetVersionId, activeVersion.id),
              ...(notDeletedCondition ? [notDeletedCondition] : []),
              inArray(corporateNumbers.corporateNumber, uniqueNums),
            ),
          )
          .orderBy(asc(corporateNumbers.corporateNumber))
          .limit(Math.max(uniqueNums.length * 2, 25))
          .offset(0);

        const rowByNum = new Map<string, CorporationInfo>();
        for (const row of numRows) {
          if (row.process === '99' || !uniqueNumSet.has(row.corporateNumber)) continue;
          rowByNum.set(row.corporateNumber, mapDbRowToCorporationInfo(row));
        }

        for (const req of numberRequests) {
          const found = rowByNum.get(req.corporate_number);
          if (!found) {
            resultsByIndex.set(req.index, {
              index: req.index,
              status: 'not_found',
              match_confidence: 'none',
              corporation: null,
              candidates: [],
              notes: [
                `指定された法人番号 (${req.corporate_number}) に該当する公表データがありません`,
              ],
            });
            continue;
          }
          const notes: string[] = [];
          if (req.name) {
            const nameComp = compareCounterpartyName(req.name, found.name, {
              officialEnName: found.en_name,
              officialKana: found.name_kana,
            });
            if (nameComp.status === 'mismatch') {
              notes.push(`入力社名「${req.name}」と公表商号「${found.name}」が異なります`);
            } else if (nameComp.differences.length > 0) {
              notes.push(...nameComp.differences);
            }
          }
          if (found.status === 'closed') {
            const succ = found.successor_corporate_number ?? found.successorCorporateNumber;
            notes.push(
              succ
                ? `閉鎖法人（承継先法人番号: ${succ}）`
                : `閉鎖法人${found.close_cause ? `（${found.close_cause}）` : ''}`,
            );
          }
          resultsByIndex.set(req.index, {
            index: req.index,
            status: 'matched',
            match_confidence: 'exact',
            corporation: found,
            candidates: [],
            notes,
          });
        }
      }

      // 3. 商号指定アイテムの Stage 1 B-tree 一括解決計画
      const namePlans: BatchNameSearchPlan[] = [];
      const allPriorityNamesSet = new Set<string>();
      const allPriorityFuriganaSet = new Set<string>();

      for (const req of requests) {
        if (resultsByIndex.has(req.index)) continue;
        const rawName = req.name ?? '';
        const sanitized = sanitizeCompanyNameInput(rawName);
        if (!sanitized.ok) {
          resultsByIndex.set(req.index, {
            index: req.index,
            status: 'invalid_input',
            match_confidence: 'none',
            corporation: null,
            candidates: [],
            notes: [
              sanitized.reason === 'control_char'
                ? '企業名に制御文字は指定できません'
                : '企業名または法人番号を指定してください',
            ],
          });
          continue;
        }
        const trimmedName = sanitized.sanitized;
        const isShortQuery = codePointLength(trimmedName) <= 2;
        const extractedPref = extractLeadingPrefecture(req.address_hint)?.code ?? null;
        const effectivePref = req.prefecture ?? extractedPref;
        const isExplicitPref = req.prefecture !== null;
        const variants = buildSearchNameVariants(trimmedName, isShortQuery);
        const priorityNames = buildPriorityExactNames(trimmedName, variants, isShortQuery).slice(
          0,
          20,
        );
        const enVariants = isShortQuery ? [] : buildEnglishSearchVariants(trimmedName);
        const furiganaPlan = buildFuriganaSearchVariants(trimmedName, isShortQuery);

        for (const pn of priorityNames) allPriorityNamesSet.add(pn);
        for (const pf of furiganaPlan.priorityFurigana) allPriorityFuriganaSet.add(pf);

        namePlans.push({
          req,
          trimmedName,
          isShortQuery,
          effectivePref,
          isExplicitPref,
          variants,
          priorityNames,
          priorityNameSet: new Set(priorityNames),
          enVariants,
          furiganaPlan,
          priorityFuriganaSet: new Set(furiganaPlan.priorityFurigana),
        });
      }

      if (namePlans.length > 0) {
        const STAGE1_BATCH_LIMIT = 500;
        const allPriorityNames = Array.from(allPriorityNamesSet);
        const allPriorityFurigana = Array.from(allPriorityFuriganaSet);
        const activeOrderExpr = sql<number>`CASE WHEN ${corporateNumbers.closeDate} IS NULL AND ${corporateNumbers.closeCause} IS NULL THEN 0 ELSE 1 END`;
        const kindOrderExpr = sql<number>`CASE WHEN ${corporateNumbers.kind} = '301' THEN 1 WHEN ${corporateNumbers.kind} = '305' THEN 2 ELSE 3 END`;

        let rawStage1NameBatch: Array<typeof corporateNumbers.$inferSelect> = [];
        if (allPriorityNames.length > 0) {
          rawStage1NameBatch = await this.db
            .select()
            .from(corporateNumbers)
            .where(
              and(
                eq(corporateNumbers.datasetVersionId, activeVersion.id),
                ...(notDeletedCondition ? [notDeletedCondition] : []),
                inArray(corporateNumbers.name, allPriorityNames),
              ),
            )
            .orderBy(
              asc(activeOrderExpr),
              asc(kindOrderExpr),
              asc(corporateNumbers.corporateNumber),
            )
            .limit(STAGE1_BATCH_LIMIT)
            .offset(0);
        }

        let rawStage1FuriganaBatch: Array<typeof corporateNumbers.$inferSelect> = [];
        if (allPriorityFurigana.length > 0) {
          rawStage1FuriganaBatch = await this.db
            .select()
            .from(corporateNumbers)
            .where(
              and(
                eq(corporateNumbers.datasetVersionId, activeVersion.id),
                ...(notDeletedCondition ? [notDeletedCondition] : []),
                isNotNull(corporateNumbers.furigana),
                inArray(corporateNumbers.furigana, allPriorityFurigana),
              ),
            )
            .orderBy(
              asc(activeOrderExpr),
              asc(kindOrderExpr),
              asc(corporateNumbers.corporateNumber),
            )
            .limit(STAGE1_BATCH_LIMIT)
            .offset(0);
        }

        const nameLimitExhausted = rawStage1NameBatch.length >= STAGE1_BATCH_LIMIT;
        const furiganaLimitExhausted = rawStage1FuriganaBatch.length >= STAGE1_BATCH_LIMIT;
        const rawStage1Batch = [...rawStage1NameBatch, ...rawStage1FuriganaBatch];

        for (const plan of namePlans) {
          const matchesPlanStage1 = (r: typeof corporateNumbers.$inferSelect): boolean =>
            r.process !== '99' &&
            (plan.priorityNameSet.has(r.name) ||
              (r.furigana !== null &&
                r.furigana !== undefined &&
                plan.priorityFuriganaSet.has(r.furigana))) &&
            (!plan.isExplicitPref ||
              plan.effectivePref === null ||
              r.prefectureCode === plan.effectivePref);

          let itemRows = rawStage1Batch.filter(matchesPlanStage1);

          // Stage 1 が LIMIT 500 に達していた場合、同名多数法人によって別アイテムの行が押し出された可能性があるため個別 B-tree 照会で補完
          if (nameLimitExhausted && plan.priorityNames.length > 0) {
            const perItemNameConds = [
              eq(corporateNumbers.datasetVersionId, activeVersion.id),
              ...(notDeletedCondition ? [notDeletedCondition] : []),
              inArray(corporateNumbers.name, plan.priorityNames),
              ...(plan.isExplicitPref && plan.effectivePref !== null
                ? [eq(corporateNumbers.prefectureCode, plan.effectivePref)]
                : []),
            ];
            const perItemNameRows = await this.db
              .select()
              .from(corporateNumbers)
              .where(and(...perItemNameConds))
              .orderBy(
                asc(activeOrderExpr),
                asc(kindOrderExpr),
                asc(corporateNumbers.corporateNumber),
              )
              .limit(50)
              .offset(0);
            itemRows = [...itemRows, ...perItemNameRows.filter(matchesPlanStage1)];
          }

          if (furiganaLimitExhausted && plan.furiganaPlan.priorityFurigana.length > 0) {
            const perItemFuriConds = [
              eq(corporateNumbers.datasetVersionId, activeVersion.id),
              ...(notDeletedCondition ? [notDeletedCondition] : []),
              isNotNull(corporateNumbers.furigana),
              inArray(corporateNumbers.furigana, plan.furiganaPlan.priorityFurigana),
              ...(plan.isExplicitPref && plan.effectivePref !== null
                ? [eq(corporateNumbers.prefectureCode, plan.effectivePref)]
                : []),
            ];
            const perItemFuriRows = await this.db
              .select()
              .from(corporateNumbers)
              .where(and(...perItemFuriConds))
              .orderBy(
                asc(activeOrderExpr),
                asc(kindOrderExpr),
                asc(corporateNumbers.corporateNumber),
              )
              .limit(50)
              .offset(0);
            itemRows = [...itemRows, ...perItemFuriRows.filter(matchesPlanStage1)];
          }

          if (itemRows.length > 1) {
            const seenCorp = new Set<string>();
            itemRows = itemRows.filter((r) => {
              if (seenCorp.has(r.corporateNumber)) return false;
              seenCorp.add(r.corporateNumber);
              return true;
            });
          }

          const hasActiveStage1Hit = itemRows.some((r) => !r.closeDate && !r.closeCause);

          // 存続法人の完全一致・代表法人格ヒットが無い場合（0件または閉鎖法人のみヒット時、英語商号入力時等）は Stage 2 トライグラム検索を実行
          if (!hasActiveStage1Hit) {
            const variantConditions = plan.variants.map((v) => {
              const escaped = escapeLikeWildcards(v);
              return plan.isShortQuery
                ? like(corporateNumbers.name, `${escaped}%`)
                : ilike(corporateNumbers.name, `%${escaped}%`);
            });
            const firstVariant =
              variantConditions[0] ??
              ilike(corporateNumbers.name, `%${escapeLikeWildcards(plan.trimmedName)}%`);

            const stage2OrClauses: SQL[] = [...variantConditions];
            if (plan.enVariants.length > 0) {
              const enClauses = plan.enVariants.map((ev) =>
                ilike(corporateNumbers.enName, `%${escapeLikeWildcards(ev)}%`),
              );
              const enGroup = enClauses.length === 1 ? enClauses[0] : or(...enClauses);
              const enCond = enGroup ? and(isNotNull(corporateNumbers.enName), enGroup) : undefined;
              if (enCond) stage2OrClauses.push(enCond);
            }
            if (plan.furiganaPlan.stage2Furigana.length > 0) {
              const fClauses = plan.furiganaPlan.stage2Furigana.map((fv) => {
                const escaped = escapeLikeWildcards(fv);
                return plan.isShortQuery || codePointLength(fv) < 3
                  ? like(corporateNumbers.furigana, `${escaped}%`)
                  : ilike(corporateNumbers.furigana, `%${escaped}%`);
              });
              const fGroup = fClauses.length === 1 ? fClauses[0] : or(...fClauses);
              const fCond = fGroup ? and(isNotNull(corporateNumbers.furigana), fGroup) : undefined;
              if (fCond) stage2OrClauses.push(fCond);
            }

            const nameCondition =
              stage2OrClauses.length === 1
                ? (stage2OrClauses[0] ?? firstVariant)
                : (or(...stage2OrClauses) ?? firstVariant);

            const existingCorpNums = Array.from(new Set(itemRows.map((r) => r.corporateNumber)));
            const stage2Conds = [
              eq(corporateNumbers.datasetVersionId, activeVersion.id),
              ...(notDeletedCondition ? [notDeletedCondition] : []),
              ...(existingCorpNums.length > 0
                ? [notInArray(corporateNumbers.corporateNumber, existingCorpNums)]
                : []),
              nameCondition,
              ...(plan.isExplicitPref && plan.effectivePref !== null
                ? [eq(corporateNumbers.prefectureCode, plan.effectivePref)]
                : []),
            ];

            const stage2OrderExpr =
              plan.priorityNames.length > 0 || plan.furiganaPlan.priorityFurigana.length > 0
                ? sql<string>`(${corporateNumbers.corporateNumber} || '')`
                : corporateNumbers.corporateNumber;

            try {
              const fetchedStage2 = await this.db
                .select()
                .from(corporateNumbers)
                .where(and(...stage2Conds))
                .orderBy(asc(stage2OrderExpr))
                .limit(20)
                .offset(0);

              const validStage2 = fetchedStage2.filter((r) => doesRowMatchBatchStage2Plan(r, plan));
              itemRows = [...itemRows, ...validStage2];
            } catch (stage2Err) {
              // 閉鎖法人等が Stage 1 で既に取れている場合はタイムアウト時も Stage 1 結果を生かす
              if (!(isTimeoutError(stage2Err) && itemRows.length > 0)) {
                throw stage2Err;
              }
            }
          }

          const mappedCandidates = itemRows.map((r) => mapDbRowToCorporationInfo(r));
          const resolved = resolveCorporateCandidates(
            mappedCandidates,
            plan.trimmedName,
            plan.req.address_hint,
          );
          resultsByIndex.set(plan.req.index, {
            index: plan.req.index,
            status: resolved.status,
            match_confidence: resolved.match_confidence,
            corporation: resolved.corporation,
            candidates: resolved.candidates,
            notes: resolved.notes,
          });
        }
      }

      const orderedItems = requests.map(
        (req) =>
          resultsByIndex.get(req.index) ?? {
            index: req.index,
            status: 'not_found' as const,
            match_confidence: 'none' as const,
            corporation: null,
            candidates: [],
            notes: [],
          },
      );

      return Result.ok({
        items: orderedItems,
        data_as_of: activeVersion.dataAsOf,
        attribution: NTA_CORPORATE_HOST_ATTRIBUTION,
      });
    } catch (err) {
      if (isTimeoutError(err)) {
        return Result.err({
          code: 'DATA_UNAVAILABLE',
          message:
            'データベースの検索が上限時間を超過しました。件数や検索条件を絞り込んで再試行してください。',
        });
      }
      writeCorporateRepositoryErrorLog('enrichBatch', err);
      return Result.err({
        code: 'INTERNAL_ERROR',
        message: 'データベースで予期しないエラーが発生しました。時間をおいて再試行してください。',
      });
    }
  }

  async lookupByNumber(
    corporateNumber: string,
  ): Promise<Result<LookupCorporateResult, CorporateError>> {
    try {
      const activeVersion = await this.getActiveVersion();
      if (!activeVersion) {
        return Result.err({
          code: 'INTERNAL_ERROR',
          message: 'Active corporate dataset not found in database',
        });
      }

      const rows = await this.db
        .select()
        .from(corporateNumbers)
        .where(
          and(
            eq(corporateNumbers.corporateNumber, corporateNumber),
            eq(corporateNumbers.datasetVersionId, activeVersion.id),
          ),
        )
        .limit(1);

      const row = rows[0];
      // 処理区分 '99'（削除）は公表対象外（削除済み）のため該当なし扱いとする
      if (!row || row.process === '99') {
        return Result.err({
          code: 'NOT_FOUND',
          message: `指定された法人番号 (${corporateNumber}) に該当する公表データは見つかりませんでした。`,
        });
      }

      const isClosed = Boolean(row.closeDate || row.closeCause);

      const locationParts = [
        row.prefectureName,
        row.cityName,
        row.streetNumber,
        row.addressOutside,
      ].filter(Boolean);
      const location = locationParts.join('') || '所在地不明';

      const successorVal = nonEmptyOrNull(row.successorCorporateNumber);
      const enName = nonEmptyOrNull(row.enName);
      const enAddress = buildEnglishAddress(
        row.enAddressOutside,
        row.enCityName,
        row.enPrefectureName,
      );
      const assignmentDate = nonEmptyOrNull(row.assignmentDate);
      const changeDate = nonEmptyOrNull(row.changeDate);
      const processCode = nonEmptyOrNull(row.process);
      const processLabelJa = processCode ? processLabel(processCode, 'ja') : null;

      const info = {
        corporate_number: row.corporateNumber,
        name: row.name,
        name_kana: nonEmptyOrNull(row.furigana),
        en_name: enName,
        en_address: enAddress,
        legal_type: kindLabel(row.kind),
        location,
        post_code: nonEmptyOrNull(row.postCode),
        assignment_date: assignmentDate,
        update_date: row.updateDate,
        change_date: changeDate,
        process_code: processCode,
        process_label: processLabelJa,
        status: (isClosed ? 'closed' : 'active') as 'active' | 'closed',
        close_date: nonEmptyOrNull(row.closeDate),
        close_cause: row.closeCause ? closeCauseLabel(row.closeCause) : null,
        ...(successorVal !== null ? { successor_corporate_number: successorVal } : {}),
        address_may_be_outdated: row.hihyoji === '1',
      } as CorporationInfo;

      // camelCase アクセサを非列挙プロパティとして定義し、strict OutputSchema (additionalProperties: false) と両立させる
      Object.defineProperty(info, 'successorCorporateNumber', {
        value: successorVal,
        enumerable: false,
        configurable: true,
        writable: true,
      });

      return Result.ok({
        corporation: info,
        data_as_of: activeVersion.dataAsOf,
        attribution: NTA_CORPORATE_HOST_ATTRIBUTION,
      });
    } catch (err) {
      if (isTimeoutError(err)) {
        return Result.err({
          code: 'DATA_UNAVAILABLE',
          message: 'データベースの検索が上限時間を超過しました。時間をおいて再試行してください。',
        });
      }
      writeCorporateRepositoryErrorLog('lookupByNumber', err);
      return Result.err({
        code: 'INTERNAL_ERROR',
        message: 'データベースで予期しないエラーが発生しました。時間をおいて再試行してください。',
      });
    }
  }

  async searchByName(
    name: string,
    prefecture?: string,
    cursor?: string,
    requestedLimit?: number,
  ): Promise<Result<SearchCorporateResult, CorporateError>> {
    const sanitizedInput = sanitizeCompanyNameInput(name);
    if (!sanitizedInput.ok) {
      return Result.err({
        code: 'INVALID_INPUT',
        message:
          sanitizedInput.reason === 'control_char'
            ? '検索する法人名に制御文字は指定できません。'
            : '検索する法人名を指定してください。',
      });
    }
    const trimmedName = sanitizedInput.sanitized;

    try {
      const activeVersion = await this.getActiveVersion();
      if (!activeVersion) {
        return Result.err({
          code: 'INTERNAL_ERROR',
          message: 'Active corporate dataset not found in database',
        });
      }

      const queryKey = `${trimmedName}|${prefecture ?? ''}`;

      let offset = 0;
      if (cursor) {
        const validation = validateNameSearchCursor(cursor, activeVersion.dataAsOf, queryKey);
        if (!validation.valid) {
          return Result.err({
            code: 'INVALID_INPUT',
            message: validation.message,
          });
        }
        offset = validation.payload.offset;
      }

      // 1〜2文字（サロゲートペアを考慮したコードポイント数）の語は前方一致 (LIKE 'prefix%') で
      // text_pattern_ops 索引を活用し、3文字以上の語は pg_trgm の部分一致 (ILIKE '%query%') を使用する。
      // 法人格略称・前後株・空白・英数全半角・ひらがな→カタカナ・小書きカナ・旧字体のバリエーションを最大8件で展開する。
      // さらに、英語商号 (en_name) 逆引きおよび全銀協カナ・フリガナ (furigana) 横断検索（ホスト版 DB 専用）を統合する。
      const isShortQuery = codePointLength(trimmedName) <= 2;
      const variants = buildSearchNameVariants(trimmedName, isShortQuery);
      const variantConditions = variants.map((v) => {
        const escaped = escapeLikeWildcards(v);
        return isShortQuery
          ? like(corporateNumbers.name, `${escaped}%`)
          : ilike(corporateNumbers.name, `%${escaped}%`);
      });
      const firstVariantCondition =
        variantConditions[0] ??
        ilike(corporateNumbers.name, `%${escapeLikeWildcards(trimmedName)}%`);

      // Stage 2 OR 条件は必ず corporateNumbers.name 句を先頭に配置し、次に en_name / furigana を追加する
      const stage2OrClauses: SQL[] = [...variantConditions];

      const enVariants = isShortQuery ? [] : buildEnglishSearchVariants(trimmedName);
      if (enVariants.length > 0) {
        const enClauses = enVariants.map((v) =>
          ilike(corporateNumbers.enName, `%${escapeLikeWildcards(v)}%`),
        );
        const enGroup = enClauses.length === 1 ? enClauses[0] : or(...enClauses);
        const enCondition = enGroup ? and(isNotNull(corporateNumbers.enName), enGroup) : undefined;
        if (enCondition) {
          stage2OrClauses.push(enCondition);
        }
      }

      const furiganaPlan = buildFuriganaSearchVariants(trimmedName, isShortQuery);
      if (furiganaPlan.stage2Furigana.length > 0) {
        const furiganaClauses = furiganaPlan.stage2Furigana.map((fv) => {
          const escaped = escapeLikeWildcards(fv);
          // 1〜2文字クエリまたは2文字コア（例: ｶ)ｱｲ の 'アイ'）は text_pattern_ops 前方一致のみ許可し、
          // 3コードポイント未満の無索引 %..% 部分一致を絶対に発行しない。
          return isShortQuery || codePointLength(fv) < 3
            ? like(corporateNumbers.furigana, `${escaped}%`)
            : ilike(corporateNumbers.furigana, `%${escaped}%`);
        });
        const furiganaGroup =
          furiganaClauses.length === 1 ? furiganaClauses[0] : or(...furiganaClauses);
        const furiganaCondition = furiganaGroup
          ? and(isNotNull(corporateNumbers.furigana), furiganaGroup)
          : undefined;
        if (furiganaCondition) {
          stage2OrClauses.push(furiganaCondition);
        }
      }

      const nameCondition =
        stage2OrClauses.length === 1
          ? (stage2OrClauses[0] ?? firstVariantCondition)
          : (or(...stage2OrClauses) ?? firstVariantCondition);

      // 処理区分 '99'（削除）を除外（process が NULL の行は保持する）
      const notDeletedCondition = or(
        isNull(corporateNumbers.process),
        ne(corporateNumbers.process, '99'),
      );

      // 既定10件、最大20件。次ページの有無判定のために +1 件取得
      const limit = Math.min(Math.max(requestedLimit ?? 10, 1), 20);
      const fetchLimit = limit + 1;

      // Stage 1: B-tree 索引 `idx_corporate_numbers_name` / `idx_corporate_numbers_furigana` による完全一致・代表法人格候補の先行取得
      // （SQL 側でも存続法人・株式会社/合同会社を優先ソートしたうえで LIMIT 100 し、100件超の同名法人でも存続法人が埋もれないようにする）
      const priorityNames = buildPriorityExactNames(trimmedName, variants, isShortQuery);
      const priorityFurigana = furiganaPlan.priorityFurigana;
      let stage1Rows: Array<typeof corporateNumbers.$inferSelect> = [];
      if (priorityNames.length > 0 || priorityFurigana.length > 0) {
        const stage1MatchClauses: SQL[] = [];
        if (priorityNames.length > 0) {
          stage1MatchClauses.push(inArray(corporateNumbers.name, priorityNames));
        }
        if (priorityFurigana.length > 0) {
          const fClause = and(
            isNotNull(corporateNumbers.furigana),
            inArray(corporateNumbers.furigana, priorityFurigana),
          );
          if (fClause) {
            stage1MatchClauses.push(fClause);
          }
        }
        const stage1MatchCondition =
          stage1MatchClauses.length === 1 ? stage1MatchClauses[0] : or(...stage1MatchClauses);

        const stage1Conditions = [
          eq(corporateNumbers.datasetVersionId, activeVersion.id),
          ...(notDeletedCondition ? [notDeletedCondition] : []),
          ...(stage1MatchCondition ? [stage1MatchCondition] : []),
        ];
        if (prefecture) {
          stage1Conditions.push(eq(corporateNumbers.prefectureCode, prefecture));
        }

        const activeOrderExpr = sql<number>`CASE WHEN ${corporateNumbers.closeDate} IS NULL AND ${corporateNumbers.closeCause} IS NULL THEN 0 ELSE 1 END`;
        const kindOrderExpr = sql<number>`CASE WHEN ${corporateNumbers.kind} = '301' THEN 1 WHEN ${corporateNumbers.kind} = '305' THEN 2 ELSE 3 END`;

        const rawStage1 = await this.db
          .select()
          .from(corporateNumbers)
          .where(and(...stage1Conditions))
          .orderBy(asc(activeOrderExpr), asc(kindOrderExpr), asc(corporateNumbers.corporateNumber))
          .limit(100)
          .offset(0);

        const priorityNameSet = new Set(priorityNames);
        const priorityFuriganaSet = new Set(priorityFurigana);
        const variantSet = new Set(variants);
        const coreKanaSet = new Set(furiganaPlan.coreKanaTokens);
        stage1Rows = rawStage1
          .filter(
            (r) =>
              r.process !== '99' &&
              (priorityNameSet.has(r.name) ||
                (r.furigana !== null &&
                  r.furigana !== undefined &&
                  priorityFuriganaSet.has(r.furigana))),
          )
          .sort((a, b) =>
            comparePriorityCorporations(a, b, variantSet, priorityFuriganaSet, coreKanaSet),
          );
      }

      const stage1Count = stage1Rows.length;
      const stage1Slice = offset < stage1Count ? stage1Rows.slice(offset, offset + fetchLimit) : [];
      const neededFromStage2 = fetchLimit - stage1Slice.length;

      let stage2ValidRows: Array<typeof corporateNumbers.$inferSelect> = [];
      let stage2TimedOut = false;
      if (neededFromStage2 > 0) {
        const stage2Offset = Math.max(0, offset - stage1Count);
        const stage1CorpNumbers = stage1Rows.map((r) => r.corporateNumber);
        const stage1CorpNumberSet = new Set(stage1CorpNumbers);

        const conditions = [
          eq(corporateNumbers.datasetVersionId, activeVersion.id),
          ...(notDeletedCondition ? [notDeletedCondition] : []),
          ...(stage1CorpNumbers.length > 0
            ? [notInArray(corporateNumbers.corporateNumber, stage1CorpNumbers)]
            : []),
          nameCondition,
        ];

        if (prefecture) {
          conditions.push(eq(corporateNumbers.prefectureCode, prefecture));
        }

        // 複数バリアントの OR 条件 + LIMIT では PostgreSQL プランナが pg_trgm GIN / text_pattern_ops 索引より
        // 主キー順 Index Scan（573万件走査）を誤選択する場合があるため、法人格単独クエリ（priorityNames 空）以外は
        // 式ソート `(corporate_number || '')` を用いて GIN / pattern Bitmap Index Scan を強制する。
        const stage2OrderExpr =
          priorityNames.length > 0 || priorityFurigana.length > 0
            ? sql<string>`(${corporateNumbers.corporateNumber} || '')`
            : corporateNumbers.corporateNumber;

        try {
          const fetchedRows = await this.db
            .select()
            .from(corporateNumbers)
            .where(and(...conditions))
            .orderBy(asc(stage2OrderExpr))
            .limit(neededFromStage2)
            .offset(stage2Offset);

          // モック DB 環境への防御的フィルタ（実 DB では WHERE 句で既に除外済み）
          stage2ValidRows = fetchedRows.filter(
            (r) => r.process !== '99' && !stage1CorpNumberSet.has(r.corporateNumber),
          );
        } catch (stage2Err) {
          if (isTimeoutError(stage2Err) && stage1Slice.length > 0) {
            stage2ValidRows = [];
            stage2TimedOut = true;
          } else {
            throw stage2Err;
          }
        }
      }

      const validFetchedRows = [...stage1Slice, ...stage2ValidRows];

      const hasNext = validFetchedRows.length > limit;
      const rows = hasNext ? validFetchedRows.slice(0, limit) : validFetchedRows;

      // Stage 2 がタイムアウトして Stage 1 のみ返却した場合は、残件が存在し得るため total_count を null（不明）とする
      const totalCount: number | null =
        hasNext || stage2TimedOut ? null : offset + validFetchedRows.length;

      const items: SearchCorporationItem[] = rows.map((row) => {
        const isClosed = Boolean(row.closeDate || row.closeCause);
        const locationParts = [
          row.prefectureName,
          row.cityName,
          row.streetNumber,
          row.addressOutside,
        ].filter(Boolean);
        const location = locationParts.join('') || '所在地不明';

        return {
          corporate_number: row.corporateNumber,
          name: row.name,
          en_name: nonEmptyOrNull(row.enName),
          legal_type: kindLabel(row.kind),
          location,
          update_date: row.updateDate,
          status: isClosed ? 'closed' : 'active',
          address_may_be_outdated: row.hihyoji === '1',
        };
      });

      const next_cursor = hasNext
        ? encodeNameSearchCursor({
            offset: offset + limit,
            data_as_of: activeVersion.dataAsOf,
            queryKey,
          })
        : null;

      return Result.ok({
        results: items,
        total_count: totalCount,
        next_cursor,
        data_as_of: activeVersion.dataAsOf,
        attribution: NTA_CORPORATE_HOST_ATTRIBUTION,
      });
    } catch (err) {
      if (isTimeoutError(err)) {
        return Result.err({
          code: 'DATA_UNAVAILABLE',
          message:
            'データベースの検索が上限時間を超過しました。検索条件を絞り込んで再試行してください。',
        });
      }
      writeCorporateRepositoryErrorLog('searchByName', err);
      return Result.err({
        code: 'INTERNAL_ERROR',
        message: 'データベースで予期しないエラーが発生しました。時間をおいて再試行してください。',
      });
    }
  }
}
