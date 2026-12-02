/**
 * 取引先突合（社名・住所・法人格ゲート）の決定論的比較ロジック
 * Deterministic counterparty name & Japanese address comparison utilities
 *
 * 根拠 / Source:
 *   - 75字種旧字体・前後株・略称・全銀カナ・英語商号・フリガナによる決定論的商号照合
 *   - 都道府県先頭アンカー抽出・街区符号前の漢数字（一丁目二番三十二号 等）→算用数字変換・hihyoji 考慮の住所照合
 *   - 非法人 T番号における個人名外部送信・部分一致検索の抑止ゲート
 */

import {
  applyOldToNew,
  decodeZenginKana,
  extractCorporateKindDetails,
  hasDisallowedControlChar,
  hiraganaToKatakana,
  normalizeCompanyName,
} from './normalizer.js';
import { PREFECTURE_CODES, type PrefectureCode } from './prefecture-codes.js';

export type CounterpartyFieldMatchStatus =
  | 'exact'
  | 'normalized_match'
  | 'partial_match'
  | 'predecessor_match'
  | 'mismatch'
  | 'not_provided'
  | 'not_applicable';

export interface NameComparisonResult {
  status: CounterpartyFieldMatchStatus;
  differences: string[];
}

export interface AddressComparisonResult {
  status: CounterpartyFieldMatchStatus;
  extracted_prefecture_code: PrefectureCode | null;
  extracted_post_code: string | null;
  differences: string[];
}

const INVISIBLE_CHARS_REGEX =
  /[\u00AD\u061C\u115F\u1160\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0]|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]/gu;

const DOMESTIC_PREFECTURE_ENTRIES: ReadonlyArray<{ code: PrefectureCode; name: string }> = (
  Object.entries(PREFECTURE_CODES) as Array<[PrefectureCode, string]>
)
  .filter(([code]) => code !== '99')
  .map(([code, name]) => ({ code, name }));

const SMALL_TO_LARGE_KANA_MAP: ReadonlyArray<readonly [string, string]> = [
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

export interface SpelledOutKanaKindMatch {
  canonicalKind: string;
  kanaToken: string;
  position: 'mae_kabu' | 'ato_kabu';
  invertible: boolean;
  coreKana: string;
}

const SPELLED_OUT_KANA_KINDS: ReadonlyArray<{
  kana: string;
  canonicalKind: string;
  invertible: boolean;
}> = [
  {
    kana: 'トクテイヒエイリカツドウホウジン',
    canonicalKind: '特定非営利活動法人',
    invertible: false,
  },
  { kana: 'イッパンシャダンホウジン', canonicalKind: '一般社団法人', invertible: false },
  { kana: 'イッパンザイダンホウジン', canonicalKind: '一般財団法人', invertible: false },
  { kana: 'コウエキシャダンホウジン', canonicalKind: '公益社団法人', invertible: false },
  { kana: 'コウエキザイダンホウジン', canonicalKind: '公益財団法人', invertible: false },
  { kana: 'シャカイフクシホウジン', canonicalKind: '社会福祉法人', invertible: false },
  { kana: 'シュウキョウホウジン', canonicalKind: '宗教法人', invertible: false },
  { kana: 'ドクリツギョウセイホウジン', canonicalKind: '独立行政法人', invertible: false },
  { kana: 'イリョウホウジンシャダン', canonicalKind: '医療法人社団', invertible: false },
  { kana: 'イリョウホウジンザイダン', canonicalKind: '医療法人財団', invertible: false },
  { kana: 'イリョウホウジン', canonicalKind: '医療法人', invertible: false },
  { kana: 'ガッコウホウジン', canonicalKind: '学校法人', invertible: false },
  { kana: 'カブシキガイシャ', canonicalKind: '株式会社', invertible: true },
  { kana: 'カブシキカイシャ', canonicalKind: '株式会社', invertible: true },
  { kana: 'ユウゲンガイシャ', canonicalKind: '有限会社', invertible: true },
  { kana: 'ユウゲンカイシャ', canonicalKind: '有限会社', invertible: true },
  { kana: 'ゴウドウガイシャ', canonicalKind: '合同会社', invertible: true },
  { kana: 'ゴウドウカイシャ', canonicalKind: '合同会社', invertible: true },
  { kana: 'ゴウシガイシャ', canonicalKind: '合資会社', invertible: true },
  { kana: 'ゴウシカイシャ', canonicalKind: '合資会社', invertible: true },
  { kana: 'ゴウメイガイシャ', canonicalKind: '合名会社', invertible: true },
  { kana: 'ゴウメイカイシャ', canonicalKind: '合名会社', invertible: true },
  { kana: 'ソウゴガイシャ', canonicalKind: '相互会社', invertible: true },
  { kana: 'ソウゴカイシャ', canonicalKind: '相互会社', invertible: true },
];

const KANJI_DIGIT_VALUE: Readonly<Record<string, number>> = {
  〇: 0,
  零: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const KANJI_MULTIPLIER_VALUE: Readonly<Record<string, number>> = {
  十: 10,
  百: 100,
  千: 1000,
};

/**
 * 住所のサニタイズ（制御文字検証 + 不可視文字除去 + 改行・タブの半角空白化）
 */
export function sanitizeAddressInput(
  raw: string,
): { ok: true; sanitized: string } | { ok: false; reason: 'control_char' | 'empty' } {
  if (hasDisallowedControlChar(raw)) {
    return { ok: false, reason: 'control_char' };
  }
  const sanitized = raw
    .replace(INVISIBLE_CHARS_REGEX, '')
    .replace(/[\r\n\t\u2028\u2029]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
  if (sanitized.length === 0) {
    return { ok: false, reason: 'empty' };
  }
  return { ok: true, sanitized };
}

/**
 * フルスペルのカナ法人格（カブシキガイシャ / ｶﾌﾞｼｷｶﾞｲｼｬ / ゴウドウガイシャ 等）を先頭・末尾境界で検出し、
 * 法人種別を除いたコアフリガナ（国税庁公表データの furigana 項番29 形式）を抽出する。
 */
export function extractSpelledOutKanaKind(rawName: string): SpelledOutKanaKindMatch | null {
  const cleaned = rawName.replace(INVISIBLE_CHARS_REGEX, '').trim();
  if (cleaned.length === 0 || /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/.test(cleaned)) {
    return null;
  }
  const normalized = unifySmallLargeKana(
    hiraganaToKatakana(
      cleaned
        .normalize('NFKC')
        .replace(/([\u30A1-\u30C2\u30C4-\u30F2\u30F4-\u30FA])[-‐‑–—―－\u2212]/gu, '$1ー')
        .replace(/[\s\u3000・.()（）]+/g, ''),
    ),
  )
    .replace(/イツパン/g, 'イッパン')
    .replace(/ガツコウ/g, 'ガッコウ');

  if (!/[\u30A1-\u30FC]/.test(normalized)) {
    return null;
  }

  for (const entry of SPELLED_OUT_KANA_KINDS) {
    if (normalized.startsWith(entry.kana)) {
      const coreKana = normalized.slice(entry.kana.length).trim();
      if (coreKana.length > 0) {
        return {
          canonicalKind: entry.canonicalKind,
          kanaToken: entry.kana,
          position: 'mae_kabu',
          invertible: entry.invertible,
          coreKana,
        };
      }
    }
    if (normalized.endsWith(entry.kana)) {
      const coreKana = normalized.slice(0, normalized.length - entry.kana.length).trim();
      if (coreKana.length > 0) {
        return {
          canonicalKind: entry.canonicalKind,
          kanaToken: entry.kana,
          position: 'ato_kabu',
          invertible: entry.invertible,
          coreKana,
        };
      }
    }
  }
  return null;
}

/**
 * 非法人 T番号照会時のプライバシー保護ゲート:
 * 入力名称に明確な法人格キーワード（株式会社・(株)・合同会社・一般社団法人・医療法人・ｶ)・カブシキガイシャ・Co., Ltd.・Inc.・LLC 等）が
 * 含まれるかを決定論的に判定する。個人氏名や屋号のみの文字列では false を返す。
 */
export function hasExplicitCorporateKeyword(rawName: string): boolean {
  const cleaned = rawName.replace(INVISIBLE_CHARS_REGEX, '').trim();
  if (cleaned.length === 0) return false;

  const details = extractCorporateKindDetails(cleaned);
  if (details.hadKind) return true;

  if (extractSpelledOutKanaKind(cleaned) !== null) {
    return true;
  }

  const norm = normalizeCompanyName(cleaned);
  const topCandidate = norm.normalized_candidates[0];
  if (topCandidate && topCandidate.kind_hint !== 'unknown') {
    return true;
  }
  return false;
}

/**
 * 漢数字（位置表記「二〇一」および十進法表記「二十三」「百十二」双方に対応）を半角算用数字へ変換する。
 */
export function kanjiNumeralToArabic(kanji: string): string {
  if (kanji.length === 0) return kanji;

  const hasMultiplier = /[十百千]/.test(kanji);
  if (!hasMultiplier) {
    let digits = '';
    for (const ch of kanji) {
      const val = KANJI_DIGIT_VALUE[ch];
      if (val === undefined) return kanji;
      digits += String(val);
    }
    const parsed = Number(digits);
    return Number.isSafeInteger(parsed) ? String(parsed) : digits;
  }

  let total = 0;
  let currentDigit = 0;
  for (const ch of kanji) {
    const d = KANJI_DIGIT_VALUE[ch];
    if (d !== undefined) {
      currentDigit = currentDigit * 10 + d;
      continue;
    }
    const mult = KANJI_MULTIPLIER_VALUE[ch];
    if (mult !== undefined) {
      total += (currentDigit === 0 ? 1 : currentDigit) * mult;
      currentDigit = 0;
      continue;
    }
    return kanji;
  }
  total += currentDigit;
  return String(total);
}

/**
 * 日本語住所における街区符号・住居番号単位（丁目・番地・番・号・条・線・街区・画地）直前の漢数字のみを
 * 算用数字に変換する（三鷹市・四日市市・六本木・一番町などの固有名詞は保持する）。
 */
export function convertAddressBlockKanjiNumerals(address: string): string {
  // 1. 単位直前の漢数字を変換（一番町・二番町等の「番町」や、一号館・二号棟等の「号館/号棟」は除外）
  let converted = address.replace(
    /([〇零一二三四五六七八九十百千]+)(?=(?:丁目|番地|番(?!町)|号(?!館|棟)|条|線|街区|画地))/gu,
    (_m, k: string) => kanjiNumeralToArabic(k),
  );

  // 2. 「1丁目2番32」や「1番地二」のように単位直後に続く番・号の漢数字（「番地の三」「番三号」等）も変換（「一号館」「二号棟」は除外）
  converted = converted.replace(
    /((?:\d+)(?:丁目|番地|番|[-ー－‐‑–—―\u2212\uFF70のノ]))([〇零一二三四五六七八九十百千]+)(?=$|[\s　\-ー－‐‑–—―\u2212\uFF70室階FＦ]|号(?!館|棟))/gu,
    (_m, prefix: string, k: string) => `${prefix}${kanjiNumeralToArabic(k)}`,
  );

  return converted;
}

const LEADING_POSTAL_REGEX =
  /^〒?\s*([0-9]{3})[-ー－‐‑–—―\u2212\uFF70\s]?([0-9]{4})(?:[\s　,、]+|$)/u;

function stripLeadingPostalCode(rawAddress: string): {
  postCode: string | null;
  rest: string;
} {
  const nfkcPrefix = rawAddress
    .replace(INVISIBLE_CHARS_REGEX, '')
    .trim()
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));

  const m = LEADING_POSTAL_REGEX.exec(nfkcPrefix);
  if (m && m[1] && m[2]) {
    return {
      postCode: `${m[1]}${m[2]}`,
      rest: nfkcPrefix.slice(m[0].length).trim(),
    };
  }
  return { postCode: null, rest: nfkcPrefix };
}

/**
 * 住所文字列の先頭アンカー（郵便番号除去直後）から都道府県コード (01-47) を抽出する。
 * 住所途中に現れる「東京都通」「京都町」等には誤反応しない。
 */
export function extractLeadingPrefecture(rawAddress: string | null | undefined): {
  code: PrefectureCode;
  name: string;
  remainder: string;
} | null {
  if (!rawAddress) return null;
  const { rest } = stripLeadingPostalCode(rawAddress);
  if (rest.length === 0) return null;

  for (const entry of DOMESTIC_PREFECTURE_ENTRIES) {
    if (rest.startsWith(entry.name)) {
      return {
        code: entry.code,
        name: entry.name,
        remainder: rest.slice(entry.name.length).trim(),
      };
    }
  }

  // 旧字体都道府県表記（廣島県、鹿兒島県 等）の先頭アンカー対応
  const newForm = applyOldToNew(rest);
  if (newForm !== rest) {
    for (const entry of DOMESTIC_PREFECTURE_ENTRIES) {
      if (newForm.startsWith(entry.name)) {
        return {
          code: entry.code,
          name: entry.name,
          remainder: newForm.slice(entry.name.length).trim(),
        };
      }
    }
  }

  return null;
}

function unifySmallLargeKana(text: string): string {
  let out = text;
  for (const [small, large] of SMALL_TO_LARGE_KANA_MAP) {
    if (out.includes(large)) {
      out = out.split(large).join(small);
    }
  }
  return out;
}

function normalizeCoreForComparison(core: string): {
  nfkcCompact: string;
  canonical: string;
} {
  const nfkcCompact = core
    .replace(INVISIBLE_CHARS_REGEX, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/([\u30A1-\u30C2\u30C4-\u30F2\u30F4-\u30FA])[-‐‑–—―－\u2212]/gu, '$1ー')
    .replace(/[\s\u3000・.,，．'’"”()（）]+/g, '');

  const canonical = unifySmallLargeKana(hiraganaToKatakana(applyOldToNew(nfkcCompact)));
  return { nfkcCompact, canonical };
}

function normalizeEnglishNameForComparison(text: string): {
  full: string;
  core: string;
} {
  const cleaned = text
    .replace(INVISIBLE_CHARS_REGEX, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[.,'"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const core = cleaned
    .replace(
      /\b(?:kabushiki\s+kaisha|godo\s+kaisha|co\s+ltd|k\s*k|g\s*k|incorporated|inc|corporation|corp|limited|ltd|llc)\b/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();

  return { full: cleaned, core };
}

/**
 * 取引先商号と公表商号（日本語・英語・フリガナ）の決定論的比較を行う。
 */
export function compareCounterpartyName(
  inputName: string | null | undefined,
  officialName: string | null | undefined,
  options?: {
    officialEnName?: string | null;
    officialKana?: string | null;
  },
): NameComparisonResult {
  const cleanInput = inputName?.replace(INVISIBLE_CHARS_REGEX, '').trim() ?? '';
  if (cleanInput === '') {
    return { status: 'not_provided', differences: [] };
  }

  const cleanOfficial = officialName?.replace(INVISIBLE_CHARS_REGEX, '').trim() ?? '';
  if (cleanOfficial === '') {
    return { status: 'not_applicable', differences: [] };
  }

  if (cleanInput === cleanOfficial) {
    return { status: 'exact', differences: [] };
  }

  // 1. 登録英語商号 (en_name) との照合（ラテン文字主体入力時）
  const officialEn = options?.officialEnName?.replace(INVISIBLE_CHARS_REGEX, '').trim() ?? '';
  if (officialEn !== '' && /[A-Za-z\uFF21-\uFF3A\uFF41-\uFF5A]/.test(cleanInput)) {
    const inEn = normalizeEnglishNameForComparison(cleanInput);
    const offEn = normalizeEnglishNameForComparison(officialEn);
    if (inEn.full !== '' && inEn.full === offEn.full) {
      return {
        status: 'normalized_match',
        differences: ['登録英語商号（en_name）と一致'],
      };
    }
    if (inEn.core !== '' && inEn.core.length >= 2 && inEn.core === offEn.core) {
      return {
        status: 'partial_match',
        differences: ['登録英語商号（en_name）のコア名称と一致（英語法人格表記の差）'],
      };
    }
  }

  const rawInKind = extractCorporateKindDetails(cleanInput);
  const spelledKana = !rawInKind.hadKind ? extractSpelledOutKanaKind(cleanInput) : null;
  const inKind =
    spelledKana !== null
      ? {
          core: spelledKana.coreKana,
          hadKind: true,
          canonicalKind: spelledKana.canonicalKind,
          position: spelledKana.position,
          invertible: spelledKana.invertible,
        }
      : rawInKind;
  const offKind = extractCorporateKindDetails(cleanOfficial);

  const inCoreNorm = normalizeCoreForComparison(inKind.core);
  const offCoreNorm = normalizeCoreForComparison(offKind.core);

  // 2. 全銀カナ・カナ入力と公表フリガナ (name_kana) の照合
  const officialKanaRaw = options?.officialKana?.replace(INVISIBLE_CHARS_REGEX, '').trim() ?? '';
  const zengin = decodeZenginKana(cleanInput);
  if ((zengin.isZenginOrKanaQuery || spelledKana !== null) && officialKanaRaw !== '') {
    const inKanaCore =
      spelledKana !== null ? spelledKana.coreKana : unifySmallLargeKana(zengin.coreKana);
    const offKanaClean = unifySmallLargeKana(
      hiraganaToKatakana(officialKanaRaw.normalize('NFKC').replace(/[\s\u3000・]+/g, '')),
    );
    const strippedOffKana = extractSpelledOutKanaKind(offKanaClean)?.coreKana ?? offKanaClean;
    if (
      inKanaCore !== '' &&
      (inKanaCore === offKanaClean || (strippedOffKana !== '' && inKanaCore === strippedOffKana))
    ) {
      if (inKind.hadKind && offKind.hadKind && inKind.canonicalKind !== offKind.canonicalKind) {
        return {
          status: 'mismatch',
          differences: [
            `法人種別の相違（入力: ${inKind.canonicalKind ?? '不明'} / 公表: ${offKind.canonicalKind ?? '不明'}）`,
          ],
        };
      }
      const sameKindAndPos =
        inKind.hadKind &&
        offKind.hadKind &&
        inKind.canonicalKind === offKind.canonicalKind &&
        inKind.position === offKind.position;
      if (sameKindAndPos) {
        return {
          status: 'normalized_match',
          differences: ['全銀協カナ・フリガナ表記による一致'],
        };
      }
      if (!inKind.hadKind || inKind.canonicalKind === offKind.canonicalKind) {
        return {
          status: 'partial_match',
          differences: [
            inKind.hadKind
              ? 'フリガナ一致・前後株（法人格の位置）の相違'
              : 'フリガナ一致・法人格の省略',
          ],
        };
      }
    }
  }

  // 3. コア商号の一致判定
  if (inCoreNorm.canonical !== '' && inCoreNorm.canonical === offCoreNorm.canonical) {
    const collectCoreDiffs = (): string[] => {
      const diffs: string[] = [];
      const nfkcIn = cleanInput.normalize('NFKC').replace(/\s+/g, ' ').trim();
      const nfkcOff = cleanOfficial.normalize('NFKC').replace(/\s+/g, ' ').trim();
      if (
        inKind.hadKind &&
        inKind.canonicalKind !== null &&
        !nfkcIn.includes(inKind.canonicalKind)
      ) {
        diffs.push(
          spelledKana !== null
            ? 'カナ法人格表記による一致'
            : `略称展開（→ ${inKind.canonicalKind}）`,
        );
      }
      if (applyOldToNew(inKind.core) !== applyOldToNew(offKind.core)) {
        // covered below
      } else if (
        inKind.core.normalize('NFKC') !== offKind.core.normalize('NFKC') &&
        applyOldToNew(inKind.core.normalize('NFKC')) ===
          applyOldToNew(offKind.core.normalize('NFKC'))
      ) {
        diffs.push('旧字体・新字体の表記差');
      }
      if (inCoreNorm.nfkcCompact !== offCoreNorm.nfkcCompact && diffs.length === 0) {
        if (
          applyOldToNew(inCoreNorm.nfkcCompact) !== inCoreNorm.nfkcCompact ||
          applyOldToNew(offCoreNorm.nfkcCompact) !== offCoreNorm.nfkcCompact
        ) {
          diffs.push('旧字体・新字体の表記差');
        } else {
          diffs.push('カナ表記（小書き文字・長音・ひらがな等）の表記差');
        }
      }
      if (nfkcIn === nfkcOff && cleanInput !== cleanOfficial && diffs.length === 0) {
        diffs.push('全角・半角または空白幅の表記差');
      }
      if (diffs.length === 0) {
        diffs.push('文字幅・空白・記号等の表記揺れを正規化して一致');
      }
      return diffs;
    };

    // 3a. 法人格と前後位置が完全一致（または双方とも法人格なし）
    if (
      inKind.hadKind === offKind.hadKind &&
      inKind.canonicalKind === offKind.canonicalKind &&
      inKind.position === offKind.position
    ) {
      return {
        status: 'normalized_match',
        differences: collectCoreDiffs(),
      };
    }

    // 3b. 同一法人格だが前後位置（前株・後株）が逆
    if (
      inKind.hadKind &&
      offKind.hadKind &&
      inKind.canonicalKind === offKind.canonicalKind &&
      inKind.position !== offKind.position
    ) {
      const posLabel =
        inKind.position === 'mae_kabu' && offKind.position === 'ato_kabu'
          ? '前後株の相違（入力: 前付け / 公表: 後付け）'
          : inKind.position === 'ato_kabu' && offKind.position === 'mae_kabu'
            ? '前後株の相違（入力: 後付け / 公表: 前付け）'
            : '法人格の位置の相違';
      return {
        status: 'partial_match',
        differences: [posLabel, ...collectCoreDiffs().filter((d) => !d.startsWith('文字幅'))],
      };
    }

    // 3c. 一方で法人格が省略されている場合
    if (!inKind.hadKind && offKind.hadKind) {
      return {
        status: 'partial_match',
        differences: ['法人格の省略'],
      };
    }

    // 3d. 異なる法人種別（例: 有限会社 ↔ 株式会社）
    if (inKind.hadKind && offKind.hadKind && inKind.canonicalKind !== offKind.canonicalKind) {
      return {
        status: 'mismatch',
        differences: [
          `法人種別の相違（入力: ${inKind.canonicalKind ?? '不明'} / 公表: ${offKind.canonicalKind ?? '不明'}）`,
        ],
      };
    }
  }

  // 4. 支店名・営業所名・部署名等の末尾付記（例: "スグクル株式会社 鹿児島営業所"）
  const fullInCanonical = normalizeCoreForComparison(cleanInput).canonical;
  const fullOffCanonical = normalizeCoreForComparison(cleanOfficial).canonical;
  if (
    fullOffCanonical.length >= 4 &&
    fullInCanonical.length > fullOffCanonical.length &&
    fullInCanonical.startsWith(fullOffCanonical)
  ) {
    return {
      status: 'partial_match',
      differences: ['公表商号の末尾に支店・部署名等の付記あり'],
    };
  }

  return {
    status: 'mismatch',
    differences: ['商号・名称が一致しません'],
  };
}

function stripOazaOrAzaPrefix(compact: string, municipality: string | null): string {
  if (municipality === null || !compact.startsWith(municipality)) {
    return compact;
  }
  const rest = compact.slice(municipality.length).replace(/^(?:大字|字)(?=[^\d\s-])/u, '');
  return `${municipality}${rest}`;
}

function stripKyotoToriPrefix(compact: string, municipality: string | null): string {
  if (
    municipality === null ||
    !municipality.startsWith('京都市') ||
    !compact.startsWith(municipality)
  ) {
    return compact;
  }
  const rest = compact
    .slice(municipality.length)
    .replace(
      /^.+?(?:上がる|下がる|上る|下る|上ル|下ル|東入る|西入る|東入ル|西入ル|東入|西入)(?=(?:\d+条)?[\u4E00-\u9FFF々ヶケ]+\d)/u,
      '',
    );
  return `${municipality}${rest}`;
}

function canonicalizeJapaneseAddressBody(body: string): {
  compact: string;
  municipality: string | null;
  blockSegmentCount: number;
} {
  let s = body.replace(INVISIBLE_CHARS_REGEX, '').normalize('NFKC').trim();

  s = applyOldToNew(s);
  // 地名中の「ヶ」「ヵ」「が」「ガ」表記揺れ（霞が関/霞ヶ関/霞ケ関、自由が丘/自由ヶ丘 等）を統一
  s = s.replace(/([\u4E00-\u9FFF々])[ヶヵがガ](?=[\u4E00-\u9FFF々])/gu, '$1ケ');
  s = s.replace(/[ヶヵ]/g, 'ケ');
  s = convertAddressBlockKanjiNumerals(s);

  // 丁目・番地・番・号・の・ハイフン類（U+2212 MINUS SIGN / 半角長音含む）を数字間の単一ハイフン `-` に正規化
  s = s.replace(/(\d+)\s*(?:丁目|丁|番地|番|街区|画地)\s*(?=\d)/gu, '$1-');
  s = s.replace(/(\d+)\s*[-‐‑–—―－ー\u2212\uFF70のノ]+\s*(?=\d)/gu, '$1-');
  s = s.replace(/(\d+)\s*(?:番地|番|号)(?=$|[^\d])/gu, '$1');
  // 数字同士の間の空白（例: "1-2-32 3F" や "1-2-32 301号室"）は単一スペース境界として保持し、"323F" への誤連結を防ぐ
  s = s.replace(/[\s\u3000,、]+/g, (match, offset: number, full: string) => {
    const prev = offset > 0 ? full[offset - 1] : undefined;
    const next = full[offset + match.length];
    return prev !== undefined && next !== undefined && /\d/.test(prev) && /\d/.test(next)
      ? ' '
      : '';
  });

  const muniMatch = /^(.+?(?:市.+?区|特別区|郡.+?[町村]|市|区|町|村))/u.exec(s);
  const municipality = muniMatch?.[1] ?? null;

  const blockMatch = /(\d+(?:-\d+)*)/.exec(s);
  const blockSegmentCount = blockMatch?.[1] ? blockMatch[1].split('-').length : 0;

  return {
    compact: s,
    municipality,
    blockSegmentCount,
  };
}

/**
 * 取引先住所と公表本店所在地の決定論的比較を行う。
 */
export function compareCounterpartyAddress(
  inputAddress: string | null | undefined,
  officialAddress: string | null | undefined,
  options?: {
    officialEnAddress?: string | null;
    officialPostCode?: string | null;
    addressMayBeOutdated?: boolean;
  },
): AddressComparisonResult {
  const cleanInput = inputAddress?.replace(INVISIBLE_CHARS_REGEX, '').trim() ?? '';
  if (cleanInput === '') {
    return {
      status: 'not_provided',
      extracted_prefecture_code: null,
      extracted_post_code: null,
      differences: [],
    };
  }

  const { postCode: extractedPostCode, rest: inputWithoutPostal } =
    stripLeadingPostalCode(cleanInput);
  const inputPref = extractLeadingPrefecture(inputWithoutPostal);

  const cleanOfficial = officialAddress?.replace(INVISIBLE_CHARS_REGEX, '').trim() ?? '';
  if (cleanOfficial === '' || cleanOfficial === '所在地不明') {
    return {
      status: 'not_applicable',
      extracted_prefecture_code: inputPref?.code ?? null,
      extracted_post_code: extractedPostCode,
      differences: [],
    };
  }

  const postCodeDiffs: string[] = [];
  const cleanOfficialPost = options?.officialPostCode?.replace(/[^0-9]/g, '') ?? '';
  if (
    extractedPostCode !== null &&
    cleanOfficialPost.length === 7 &&
    extractedPostCode !== cleanOfficialPost
  ) {
    postCodeDiffs.push(
      `郵便番号が公表値と異なります（入力: ${extractedPostCode} / 公表: ${cleanOfficialPost}）`,
    );
  }

  // 完全一致（空白のみ除去して比較）
  if (
    extractedPostCode === null &&
    cleanInput.replace(/[\s\u3000]+/g, '') === cleanOfficial.replace(/[\s\u3000]+/g, '')
  ) {
    return {
      status: 'exact',
      extracted_prefecture_code: inputPref?.code ?? null,
      extracted_post_code: null,
      differences: [],
    };
  }
  const rawCompactIn = inputWithoutPostal.replace(/[\s\u3000]+/g, '');
  const rawCompactOff = cleanOfficial
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s\u3000]+/g, '');
  if (rawCompactIn === rawCompactOff && extractedPostCode === null) {
    return {
      status: 'normalized_match',
      extracted_prefecture_code: inputPref?.code ?? null,
      extracted_post_code: null,
      differences: ['数字の全角・半角表記を正規化して一致'],
    };
  }
  if (rawCompactIn === rawCompactOff) {
    if (postCodeDiffs.length > 0) {
      return {
        status: 'partial_match',
        extracted_prefecture_code: inputPref?.code ?? null,
        extracted_post_code: extractedPostCode,
        differences: postCodeDiffs,
      };
    }
    return {
      status: 'exact',
      extracted_prefecture_code: inputPref?.code ?? null,
      extracted_post_code: extractedPostCode,
      differences: [],
    };
  }

  // 英語所在地 (en_address) との比較
  const officialEnAddr =
    options?.officialEnAddress?.replace(INVISIBLE_CHARS_REGEX, '').trim() ?? '';
  if (
    officialEnAddr !== '' &&
    /[A-Za-z]/.test(inputWithoutPostal) &&
    !/[\u3040-\u9FFF]/.test(inputWithoutPostal)
  ) {
    const normEn = (v: string): string =>
      v
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[,.\-#]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const inEn = normEn(inputWithoutPostal);
    const offEn = normEn(officialEnAddr);
    if (inEn === offEn || (offEn.length >= 6 && inEn.includes(offEn))) {
      return {
        status: 'normalized_match',
        extracted_prefecture_code: inputPref?.code ?? null,
        extracted_post_code: extractedPostCode,
        differences: ['登録英語所在地（en_address）と一致', ...postCodeDiffs],
      };
    }
  }

  const officialPref = extractLeadingPrefecture(cleanOfficial);

  // 都道府県が双方明記されていて異なる場合は明確に不一致（支店・営業所住所等の可能性）
  if (inputPref !== null && officialPref !== null && inputPref.code !== officialPref.code) {
    return {
      status: 'mismatch',
      extracted_prefecture_code: inputPref.code,
      extracted_post_code: extractedPostCode,
      differences: [
        `都道府県が異なります（入力: ${inputPref.name} / 公表本店: ${officialPref.name}）`,
        ...postCodeDiffs,
      ],
    };
  }

  const inBodyRaw = inputPref ? inputPref.remainder : inputWithoutPostal;
  const offBodyRaw = officialPref ? officialPref.remainder : cleanOfficial;

  const inNorm = canonicalizeJapaneseAddressBody(inBodyRaw);
  const offNorm = canonicalizeJapaneseAddressBody(offBodyRaw);

  if (inNorm.compact !== '' && inNorm.compact === offNorm.compact) {
    const notes: string[] = [];
    if (inputPref === null && officialPref !== null) {
      notes.push(`都道府県省略（${officialPref.name}）`);
    }
    notes.push('丁目・番地・数字表記の正規化により一致');
    notes.push(...postCodeDiffs);
    return {
      status: postCodeDiffs.length > 0 ? 'partial_match' : 'normalized_match',
      extracted_prefecture_code: inputPref?.code ?? null,
      extracted_post_code: extractedPostCode,
      differences: notes,
    };
  }

  // 大字・字の有無または京都市の通り名表記の有無を正規化して比較
  const inSubNorm = stripKyotoToriPrefix(
    stripOazaOrAzaPrefix(inNorm.compact, inNorm.municipality),
    inNorm.municipality,
  );
  const offSubNorm = stripKyotoToriPrefix(
    stripOazaOrAzaPrefix(offNorm.compact, offNorm.municipality),
    offNorm.municipality,
  );
  const usedKyotoTori =
    inSubNorm !== stripOazaOrAzaPrefix(inNorm.compact, inNorm.municipality) ||
    offSubNorm !== stripOazaOrAzaPrefix(offNorm.compact, offNorm.municipality);
  const usedOaza =
    stripOazaOrAzaPrefix(inNorm.compact, inNorm.municipality) !== inNorm.compact ||
    stripOazaOrAzaPrefix(offNorm.compact, offNorm.municipality) !== offNorm.compact;

  if (inSubNorm !== '' && inSubNorm === offSubNorm) {
    const notes: string[] = [];
    if (inputPref === null && officialPref !== null) {
      notes.push(`都道府県省略（${officialPref.name}）`);
    }
    if (usedKyotoTori) {
      notes.push('京都市の通り名表記の有無を正規化して一致');
    } else if (usedOaza) {
      notes.push('大字・字表記の有無を正規化して一致');
    } else {
      notes.push('丁目・番地・数字表記の正規化により一致');
    }
    notes.push(...postCodeDiffs);
    return {
      status: postCodeDiffs.length > 0 ? 'partial_match' : 'normalized_match',
      extracted_prefecture_code: inputPref?.code ?? null,
      extracted_post_code: extractedPostCode,
      differences: notes,
    };
  }

  // 公表所在地（丁目・番・号まで）の後ろにビル名・階数・部屋番号または詳細枝番が付記されているケース
  if (offSubNorm.length >= 4 && inSubNorm.startsWith(offSubNorm)) {
    const tail = inSubNorm.slice(offSubNorm.length);
    // 公表側が "1-2" で入力側が "1-23" のような番地違いを誤って前方一致させない
    const isDigitContinuation = /^\d/.test(tail);
    const isExplicitFloorOrRoom = /^[- ]\d+(?:F|Ｆ|階|号室|室)(?:$|[^\d])/iu.test(tail);
    const isSubNumberOnShortBlock =
      !isExplicitFloorOrRoom && /^[- ]\d/.test(tail) && offNorm.blockSegmentCount < 3;
    if (!isDigitContinuation && !isSubNumberOnShortBlock) {
      const notes: string[] = [];
      if (usedKyotoTori) notes.push('京都市の通り名表記の有無を正規化');
      if (usedOaza) notes.push('大字・字表記の有無を正規化');
      notes.push('ビル名・階数・部屋番号等の付記を除き公表所在地と一致', ...postCodeDiffs);
      return {
        status: postCodeDiffs.length > 0 ? 'partial_match' : 'normalized_match',
        extracted_prefecture_code: inputPref?.code ?? null,
        extracted_post_code: extractedPostCode,
        differences: notes,
      };
    }
    if (isSubNumberOnShortBlock) {
      return {
        status: 'partial_match',
        extracted_prefecture_code: inputPref?.code ?? null,
        extracted_post_code: extractedPostCode,
        differences: ['公表所在地（丁目・番地まで）に対し番・号等の詳細付記あり', ...postCodeDiffs],
      };
    }
  }

  // 入力側が公表所在地の途中（市区町村・町名・丁目まで）で省略されているケース（番地数字の途中切れ "1-2" vs "1-23" は除外）
  if (inSubNorm.length >= 3 && offSubNorm.startsWith(inSubNorm)) {
    const tail = offSubNorm.slice(inSubNorm.length);
    if (!/^\d/.test(tail)) {
      return {
        status: 'partial_match',
        extracted_prefecture_code: inputPref?.code ?? null,
        extracted_post_code: extractedPostCode,
        differences: [
          '入力住所が公表所在地の途中（市区町村・丁目等）までの記載で一致',
          ...postCodeDiffs,
        ],
      };
    }
  }

  // 同一市区町村内で町名・番地が異なる場合: hihyoji=1（住居表示実施等による表記未更新の可能性）のときのみ partial_match とし、それ以外は mismatch とする
  if (
    inNorm.municipality !== null &&
    offNorm.municipality !== null &&
    inNorm.municipality === offNorm.municipality
  ) {
    if (options?.addressMayBeOutdated === true) {
      return {
        status: 'partial_match',
        extracted_prefecture_code: inputPref?.code ?? null,
        extracted_post_code: extractedPostCode,
        differences: [
          '市区町村まで一致（住居表示の実施等により公表所在地表記が現在の住所と異なる可能性があります: hihyoji=1）',
          ...postCodeDiffs,
        ],
      };
    }
    return {
      status: 'mismatch',
      extracted_prefecture_code: inputPref?.code ?? null,
      extracted_post_code: extractedPostCode,
      differences: ['市区町村までは一致していますが町名・丁目・番地が異なります', ...postCodeDiffs],
    };
  }

  const mismatchDiffs = [
    '公表本店所在地と一致しません（支店・営業所所在地または移転前の可能性があります）',
  ];
  if (options?.addressMayBeOutdated === true) {
    mismatchDiffs.push(
      '※公表データに住居表示実施等による所在地相違可能性フラグ（hihyoji=1）があります',
    );
  }
  mismatchDiffs.push(...postCodeDiffs);

  return {
    status: 'mismatch',
    extracted_prefecture_code: inputPref?.code ?? null,
    extracted_post_code: extractedPostCode,
    differences: mismatchDiffs,
  };
}
