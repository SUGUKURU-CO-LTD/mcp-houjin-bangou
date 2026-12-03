/**
 * Unit tests for `src/domain/counterparty-matcher.ts`
 *
 * Covers:
 * - Address sanitization & control-char rejection
 * - Explicit corporate keyword detection (sole-proprietor privacy gate)
 * - Positional & decimal kanji numeral conversion (`一丁目二番三十二号` vs proper nouns `三鷹市`, `一番町`)
 * - Leading-anchor prefecture extraction (ignoring mid-string `東京都通` / `京都町`)
 * - Deterministic company name comparison (75 old/new kanji, mae/ato-kabu, Zengin kana, English name, branch suffix)
 * - Deterministic Japanese address comparison (block boundary safety `1-2` vs `1-23`, building suffix, `hihyoji=1`, postal code mismatch, English address)
 */

import { describe, it, expect } from 'vitest';
import {
  sanitizeAddressInput,
  hasExplicitCorporateKeyword,
  kanjiNumeralToArabic,
  convertAddressBlockKanjiNumerals,
  extractLeadingPrefecture,
  compareCounterpartyName,
  compareCounterpartyAddress,
} from '../../src/domain/counterparty-matcher.js';

describe('counterparty-matcher', () => {
  describe('sanitizeAddressInput', () => {
    it('normalizes newlines/tabs and strips invisible characters', () => {
      const res = sanitizeAddressInput('〒899-4332\n\t鹿児島県霧島市\u200B国分中央  1-2-32');
      expect(res).toEqual({
        ok: true,
        sanitized: '〒899-4332 鹿児島県霧島市国分中央 1-2-32',
      });
    });

    it('rejects control characters and empty strings', () => {
      expect(sanitizeAddressInput('東京都千代田区\x00丸の内1-1')).toEqual({
        ok: false,
        reason: 'control_char',
      });
      expect(sanitizeAddressInput('   \u200B  ')).toEqual({
        ok: false,
        reason: 'empty',
      });
    });
  });

  describe('hasExplicitCorporateKeyword (privacy gate for non-corporate T-numbers)', () => {
    it('returns false for personal names, trade names without legal-entity markers, and empty input', () => {
      expect(hasExplicitCorporateKeyword('')).toBe(false);
      expect(hasExplicitCorporateKeyword('山田 太郎')).toBe(false);
      expect(hasExplicitCorporateKeyword('ヤマダデザイン事務所')).toBe(false);
      expect(hasExplicitCorporateKeyword('佐藤商店')).toBe(false);
      expect(hasExplicitCorporateKeyword('田中税理士事務所')).toBe(false);
    });

    it('returns true for Japanese, Zengin kana, and English corporate legal-entity markers (including branch suffixes)', () => {
      expect(hasExplicitCorporateKeyword('スグクル株式会社')).toBe(true);
      expect(hasExplicitCorporateKeyword('（株）スグクル 東京本社')).toBe(true);
      expect(hasExplicitCorporateKeyword('合同会社テストラボ')).toBe(true);
      expect(hasExplicitCorporateKeyword('一般社団法人デジタル推進協会')).toBe(true);
      expect(hasExplicitCorporateKeyword('ｶ)ｽｸﾞｸﾙ')).toBe(true);
      expect(hasExplicitCorporateKeyword('ｶﾌﾞｼｷｶﾞｲｼｬ ｽｸﾞｸﾙ')).toBe(true);
      expect(hasExplicitCorporateKeyword('カブシキガイシャスグクル')).toBe(true);
      expect(hasExplicitCorporateKeyword('Sugukuru Co., Ltd.')).toBe(true);
      expect(hasExplicitCorporateKeyword('Acme Holdings Inc.')).toBe(true);
    });
  });

  describe('kanjiNumeralToArabic & convertAddressBlockKanjiNumerals', () => {
    it('converts both decimal and positional kanji numerals', () => {
      expect(kanjiNumeralToArabic('一')).toBe('1');
      expect(kanjiNumeralToArabic('十')).toBe('10');
      expect(kanjiNumeralToArabic('十二')).toBe('12');
      expect(kanjiNumeralToArabic('二十')).toBe('20');
      expect(kanjiNumeralToArabic('三十二')).toBe('32');
      expect(kanjiNumeralToArabic('百二十三')).toBe('123');
      expect(kanjiNumeralToArabic('二〇五')).toBe('205');
    });

    it('converts block numerals before address units while preserving proper-noun kanji', () => {
      expect(convertAddressBlockKanjiNumerals('東京都三鷹市下連雀三丁目三十五番一号')).toBe(
        '東京都三鷹市下連雀3丁目35番1号',
      );

      expect(convertAddressBlockKanjiNumerals('東京都千代田区一番町二番地三')).toBe(
        '東京都千代田区一番町2番地3',
      );

      expect(convertAddressBlockKanjiNumerals('三重県四日市市六呂見町一丁目二番一号館')).toBe(
        '三重県四日市市六呂見町1丁目2番一号館',
      );

      expect(convertAddressBlockKanjiNumerals('北海道札幌市中央区北一条西二丁目三番')).toBe(
        '北海道札幌市中央区北1条西2丁目3番',
      );
    });
  });

  describe('extractLeadingPrefecture', () => {
    it('extracts prefecture anchored at the start or right after postal code', () => {
      expect(extractLeadingPrefecture('鹿児島県霧島市国分中央1-2-32')).toEqual({
        code: '46',
        name: '鹿児島県',
        remainder: '霧島市国分中央1-2-32',
      });

      expect(extractLeadingPrefecture('〒899-4332 鹿児島県霧島市国分中央1-2-32')).toEqual({
        code: '46',
        name: '鹿児島県',
        remainder: '霧島市国分中央1-2-32',
      });

      // Old-kanji prefecture form
      expect(extractLeadingPrefecture('廣島県広島市中区基町1-1')?.code).toBe('34');
    });

    it('does NOT falsely match prefecture names appearing mid-address without a leading prefecture', () => {
      expect(extractLeadingPrefecture('霧島市東京都通1-2-3')).toBeNull();
      expect(extractLeadingPrefecture('札幌市中央区京都町1-1')).toBeNull();
      expect(extractLeadingPrefecture(null)).toBeNull();
    });
  });

  describe('compareCounterpartyName', () => {
    it('handles exact, abbreviated, old/new kanji, small/large kana, Zengin kana, and English name matches', () => {
      expect(compareCounterpartyName('スグクル株式会社', 'スグクル株式会社')).toEqual({
        status: 'exact',
        differences: [],
      });

      // Abbreviated legal entity + prefix/suffix reversal -> partial_match with objective diff note
      const rev = compareCounterpartyName('（株）スグクル', 'スグクル株式会社');
      expect(rev.status).toBe('partial_match');
      expect(rev.differences.some((d) => d.includes('前後株'))).toBe(true);

      // Abbreviated legal entity at same position -> normalized_match
      const abbrSamePos = compareCounterpartyName('スグクル(株)', 'スグクル株式会社');
      expect(abbrSamePos.status).toBe('normalized_match');

      // 75 old/new kanji pairs (髙橋 ⇔ 高橋, 證券 ⇔ 証券)
      const oldKanji = compareCounterpartyName('株式会社高橋証券', '株式会社髙橋證券');
      expect(oldKanji.status).toBe('normalized_match');
      expect(oldKanji.differences.some((d) => d.includes('旧字体'))).toBe(true);

      // Small vs large katakana (キャノン ⇔ キヤノン)
      const kanaDiff = compareCounterpartyName('キャノン株式会社', 'キヤノン株式会社');
      expect(kanaDiff.status).toBe('normalized_match');

      // Zengin half-width kana vs furigana
      const zengin = compareCounterpartyName('ｶ)ｽｸﾞｸﾙ', 'スグクル株式会社', {
        officialKana: 'スグクル',
      });
      expect(['normalized_match', 'partial_match']).toContain(zengin.status);

      // Spelled-out kana corporate types (ｶﾌﾞｼｷｶﾞｲｼｬ / カブシキガイシャ) against NTA furigana (which omits corporate type)
      const spelledAto = compareCounterpartyName('スグクル カブシキガイシャ', 'スグクル株式会社', {
        officialKana: 'スグクル',
      });
      expect(spelledAto.status).toBe('normalized_match');

      const spelledMae = compareCounterpartyName('ｶﾌﾞｼｷｶﾞｲｼｬ ｽｸﾞｸﾙ', 'トヨタ自動車株式会社', {
        officialKana: 'トヨタジドウシャ',
      });
      expect(spelledMae.status).toBe('mismatch');

      const spelledToyotaMae = compareCounterpartyName(
        'ｶﾌﾞｼｷｶﾞｲｼｬ ﾄﾖﾀｼﾞﾄﾞｳｼｬ',
        'トヨタ自動車株式会社',
        { officialKana: 'トヨタジドウシャ' },
      );
      expect(spelledToyotaMae.status).toBe('partial_match');

      // Spelled-out kana with wrong corporate kind -> mismatch even if furigana core matches
      const spelledWrongKind = compareCounterpartyName(
        'ゴウドウガイシャ スグクル',
        'スグクル株式会社',
        { officialKana: 'スグクル' },
      );
      expect(spelledWrongKind.status).toBe('mismatch');

      // Registered English name
      const enExact = compareCounterpartyName('SUGUKURU CO., LTD.', 'スグクル株式会社', {
        officialEnName: 'Sugukuru Co., Ltd.',
      });
      expect(enExact.status).toBe('normalized_match');

      // Branch/department suffix on invoice
      const branch = compareCounterpartyName(
        'スグクル株式会社 鹿児島本社経理部',
        'スグクル株式会社',
      );
      expect(branch.status).toBe('partial_match');

      // Different legal entity kind (合同会社 vs 株式会社) -> mismatch
      const wrongKind = compareCounterpartyName('スグクル合同会社', 'スグクル株式会社');
      expect(wrongKind.status).toBe('mismatch');

      // Unrelated company -> mismatch
      const unrelated = compareCounterpartyName('全く別の商事株式会社', 'スグクル株式会社');
      expect(unrelated.status).toBe('mismatch');

      // Empty / missing input -> not_provided
      expect(compareCounterpartyName('', 'スグクル株式会社').status).toBe('not_provided');
    });
  });

  describe('compareCounterpartyAddress', () => {
    it('matches kanji vs hyphenated block numbers and building suffixes while preventing 1-2 vs 1-23 false prefix matches', () => {
      // Exact match
      expect(
        compareCounterpartyAddress(
          '鹿児島県霧島市国分中央一丁目２−３２',
          '鹿児島県霧島市国分中央一丁目２−３２',
        ).status,
      ).toBe('exact');

      // Hyphenated + postal code vs kanji block numerals
      const normMatch = compareCounterpartyAddress(
        '〒899-4332 鹿児島県霧島市国分中央1-2-32',
        '鹿児島県霧島市国分中央一丁目２番３２号',
        { officialPostCode: '8994332' },
      );
      expect(normMatch.status).toBe('normalized_match');

      // Building/floor suffix on invoice -> normalized_match with building diff note (avoids false discrepancy on floor suffixes)
      const withBldg = compareCounterpartyAddress(
        '鹿児島県霧島市国分中央1-2-32 スグクルビル3F',
        '鹿児島県霧島市国分中央一丁目２−３２',
      );
      expect(withBldg.status).toBe('normalized_match');
      expect(withBldg.differences.some((d) => d.includes('ビル名'))).toBe(true);

      // Crucial boundary guard: 1-2 must NOT match 1-23 as a prefix!
      const boundaryMismatch = compareCounterpartyAddress(
        '鹿児島県霧島市国分中央1-2',
        '鹿児島県霧島市国分中央1-23',
      );
      expect(boundaryMismatch.status).toBe('mismatch');

      // Postal code mismatch when street matches -> partial_match with postal diff
      const postMismatch = compareCounterpartyAddress(
        '〒899-0000 鹿児島県霧島市国分中央1-2-32',
        '鹿児島県霧島市国分中央一丁目２−３２',
        { officialPostCode: '8994332' },
      );
      expect(postMismatch.status).toBe('partial_match');
      expect(postMismatch.differences.some((d) => d.includes('郵便番号'))).toBe(true);

      // hihyoji=1 same city street discrepancy -> partial_match (not hard mismatch)
      const hihyojiDiff = compareCounterpartyAddress(
        '鹿児島県霧島市国分中央9-9-9',
        '鹿児島県霧島市国分中央一丁目',
        { addressMayBeOutdated: true },
      );
      expect(hihyojiDiff.status).toBe('partial_match');
      expect(hihyojiDiff.differences.some((d) => d.includes('hihyoji'))).toBe(true);

      // Different prefecture (e.g. Tokyo branch office on invoice vs Kagoshima head office) -> mismatch
      const diffPref = compareCounterpartyAddress(
        '東京都千代田区丸の内1-1-1',
        '鹿児島県霧島市国分中央一丁目２−３２',
      );
      expect(diffPref.status).toBe('mismatch');

      // English address match
      const enAddr = compareCounterpartyAddress(
        '1-2-32 Kokubuchuo, Kirishima-shi, Kagoshima',
        '鹿児島県霧島市国分中央一丁目２−３２',
        { officialEnAddress: '1-2-32 Kokubuchuo, Kirishima-shi, Kagoshima' },
      );
      expect(enAddr.status).toBe('normalized_match');

      // Space-separated floor / room numbers WITHOUT a building name must NOT concatenate into banchi digits ("32 3F" !== "323F")
      const spaceFloor = compareCounterpartyAddress(
        '鹿児島県霧島市国分中央1-2-32 3F',
        '鹿児島県霧島市国分中央一丁目２−３２',
      );
      expect(spaceFloor.status).toBe('normalized_match');

      const spaceRoom = compareCounterpartyAddress(
        '鹿児島県霧島市国分中央1-2-32 301号室',
        '鹿児島県霧島市国分中央一丁目２−３２',
      );
      expect(spaceRoom.status).toBe('normalized_match');

      const shortBlockFloor = compareCounterpartyAddress(
        '東京都千代田区丸の内1-1 5F',
        '東京都千代田区丸の内一丁目１番',
      );
      expect(shortBlockFloor.status).toBe('normalized_match');

      // Kyoto street-grid (Tori-na) inclusion/omission
      const kyotoTori = compareCounterpartyAddress(
        '京都府京都市中京区烏丸通御池上る二条殿町551',
        '京都府京都市中京区二条殿町５５１',
      );
      expect(kyotoTori.status).toBe('normalized_match');
      expect(kyotoTori.differences.some((d) => d.includes('通り名'))).toBe(true);

      // Oaza / Aza prefix inclusion/omission
      const oazaMatch = compareCounterpartyAddress(
        '福岡県糟屋郡志免町志免1-2-3',
        '福岡県糟屋郡志免町大字志免一丁目２番３号',
      );
      expect(oazaMatch.status).toBe('normalized_match');
      expect(oazaMatch.differences.some((d) => d.includes('大字・字'))).toBe(true);

      const azaMatch = compareCounterpartyAddress(
        '沖縄県那覇市字安里1-2-3',
        '沖縄県那覇市安里一丁目２−３',
      );
      expect(azaMatch.status).toBe('normalized_match');
    });
  });
});
