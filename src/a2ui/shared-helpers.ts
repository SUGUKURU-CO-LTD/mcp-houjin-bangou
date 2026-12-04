export const ADDRESS_OUTDATED_WARNING =
  '※登記上の所在地の表記が、住居表示の実施等により現在の住所と異なる可能性があります。';

export const INDIVIDUAL_PRIVACY_NOTICE =
  '個人事業者のため、個人情報保護および公表サイト利用規約に基づき氏名・屋号・所在地は表示されません。';

export const INVOICE_NOT_FOUND_NOTICE =
  '※公表データに該当がないことを示すものであり、未登録であることを確定するものではありません（登録直後で月次公表データに未反映の可能性があります）。';

export interface SearchQueryContext {
  name: string;
  prefecture?: string;
  limit?: number;
}

export function nonEmptyOrNull(value: string | null | undefined): string | null {
  if (typeof value === 'string' && value.trim() !== '') {
    return value.trim();
  }
  return null;
}

export function nonEmptyOrFallback(value: string | null | undefined, fallback: string): string {
  return nonEmptyOrNull(value) ?? fallback;
}

/**
 * 郵便番号が半角数字7桁のときだけ「471-0826」の形にして表示する。
 * ツールが返す post_code 自体は変えない。表示用の文字列だけを返す。
 */
export function formatPostalCodeDisplay(postCode: string | null | undefined): string {
  if (postCode === null || postCode === undefined || postCode.trim() === '') {
    return '未登録';
  }
  if (/^[0-9]{7}$/.test(postCode)) {
    return `${postCode.slice(0, 3)}-${postCode.slice(3)}`;
  }
  return postCode;
}

const SIMILAR_SEARCH_LEGAL_TYPES: ReadonlyArray<string> = [
  '特定非営利活動法人',
  '社会保険労務士法人',
  '土地家屋調査士法人',
  '地方独立行政法人',
  '有限責任監査法人',
  '商店街振興組合',
  '一般社団法人',
  '一般財団法人',
  '公益社団法人',
  '公益財団法人',
  '医療法人社団',
  '医療法人財団',
  '社会医療法人',
  '社会福祉法人',
  '更生保護法人',
  '国立大学法人',
  '公立大学法人',
  '独立行政法人',
  '司法書士法人',
  '行政書士法人',
  '特許業務法人',
  '農業協同組合',
  '漁業協同組合',
  '生活協同組合',
  '事業協同組合',
  '管理組合法人',
  '特例有限会社',
  '弁護士法人',
  '税理士法人',
  '弁理士法人',
  '株式会社',
  '有限会社',
  '合同会社',
  '合名会社',
  '合資会社',
  '相互会社',
  '医療法人',
  '学校法人',
  '宗教法人',
  '監査法人',
  '信用金庫',
  '信用組合',
  '労働金庫',
  '協同組合',
  '企業組合',
  '協業組合',
  '商工組合',
  '投資法人',
  'NPO法人',
  '（株）',
  '(株)',
  '㈱',
  '㍿',
  '（有）',
  '(有)',
  '㈲',
  '（同）',
  '(同)',
];

/**
 * 「類似商号を検索」ボタンが search_corporate_by_name に渡す引数を生成する。
 * 先頭・末尾の主要法人格を最長一致で除去し、コア商号で類似法人を広くヒットさせる
 * （除去後に空文字となる場合のみ元の文字列を維持する）。
 */
export function buildSearchSimilarArgs(name: string): { name: string } {
  const trimmed = name.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
  for (const kw of SIMILAR_SEARCH_LEGAL_TYPES) {
    if (trimmed.startsWith(kw)) {
      const stripped = trimmed.slice(kw.length).replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
      if (stripped.length > 0) {
        return { name: stripped };
      }
    }
    if (trimmed.endsWith(kw)) {
      const stripped = trimmed
        .slice(0, trimmed.length - kw.length)
        .replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
      if (stripped.length > 0) {
        return { name: stripped };
      }
    }
  }
  return { name: trimmed || name };
}

/**
 * 国税庁法人番号公表サイトの変更履歴照会 URL を生成する。
 */
export function buildNtaHistoryUrl(corporateNumber: string): string {
  return `https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=${encodeURIComponent(corporateNumber)}`;
}

/**
 * next_cursor トークン単体から元の検索条件 (queryContext) を復元する。
 */
export function extractQueryContextFromCursor(
  cursor: string | null | undefined,
  pageResultCount?: number,
): SearchQueryContext | null {
  if (typeof cursor !== 'string' || cursor.trim() === '') {
    return null;
  }
  try {
    const base64 = cursor.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decodedJson = new TextDecoder('utf-8').decode(bytes);
    const parsed = JSON.parse(decodedJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed['queryKey'] !== 'string') {
      return null;
    }
    const rawOffset = parsed['offset'];
    const inferredLimit =
      typeof pageResultCount === 'number' &&
      typeof rawOffset === 'number' &&
      Number.isInteger(rawOffset) &&
      rawOffset >= 1 &&
      rawOffset <= 20 &&
      pageResultCount === rawOffset
        ? rawOffset
        : undefined;
    const qk = parsed['queryKey'];
    const sepIdx = qk.lastIndexOf('|');
    if (sepIdx <= 0) {
      if (qk.trim() === '') return null;
      return inferredLimit !== undefined
        ? { name: qk.trim(), limit: inferredLimit }
        : { name: qk.trim() };
    }
    const name = qk.slice(0, sepIdx);
    const prefecture = qk.slice(sepIdx + 1);
    if (name.trim() === '') return null;
    const ctx: SearchQueryContext = prefecture !== '' ? { name, prefecture } : { name };
    if (inferredLimit !== undefined) {
      ctx.limit = inferredLimit;
    }
    return ctx;
  } catch {
    return null;
  }
}
