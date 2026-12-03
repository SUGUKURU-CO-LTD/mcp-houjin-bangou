/**
 * MCP Apps UI 共通の型定義・純粋変換関数
 *
 * DOM API を一切使用しない純粋関数として定義し、Node.js 環境の単体テストで
 * 実際のツール出力 (structuredContent / _meta) から表示値・再検索引数を直接検証できるようにする。
 */

export const ADDRESS_OUTDATED_WARNING =
  '※登記上の所在地の表記が、住居表示の実施等により現在の住所と異なる可能性があります。';

export const INDIVIDUAL_PRIVACY_NOTICE =
  '個人事業者のため、個人情報保護および公表サイト利用規約に基づき氏名・屋号・所在地は表示されません。';

export const INVOICE_NOT_FOUND_NOTICE =
  '※公表データに該当がないことを示すものであり、未登録であることを確定するものではありません（登録直後で月次公表データに未反映の可能性があります）。';

/**
 * 郵便番号が半角数字7桁のときだけ「471-0826」の形にして表示する。
 * ツールが返す post_code 自体は変えない。表示用の文字列だけを返す。
 */
export function formatPostalCodeDisplay(postCode: string | null): string {
  if (postCode === null || postCode.trim() === '') return '未登録';
  if (/^[0-9]{7}$/.test(postCode)) {
    return `${postCode.slice(0, 3)}-${postCode.slice(3)}`;
  }
  return postCode;
}

export interface CorporationRecord {
  corporate_number: string;
  name: string;
  name_kana: string | null;
  en_name?: string | null;
  en_address?: string | null;
  legal_type: string;
  location: string;
  post_code: string | null;
  assignment_date?: string | null;
  update_date: string;
  change_date?: string | null;
  process_code?: string | null;
  process_label?: string | null;
  status: 'active' | 'closed';
  close_date: string | null;
  close_cause: string | null;
  successor_corporate_number?: string | null;
  address_may_be_outdated?: boolean;
}

export interface SearchResultRecord {
  corporate_number: string;
  name: string;
  en_name?: string | null;
  legal_type: string;
  location: string;
  update_date: string;
  status: 'active' | 'closed';
  address_may_be_outdated?: boolean;
}

export interface LookupCorporateOutput {
  corporation?: CorporationRecord | null;
  data_as_of?: string;
  attribution?: string;
  results?: SearchResultRecord[];
}

export interface SearchCorporateOutput {
  results?: SearchResultRecord[];
  total_count?: number | null;
  next_cursor?: string | null;
  data_as_of?: string;
  attribution?: string;
  corporation?: CorporationRecord | null;
}

export type InvoiceRegistrationStatus = 'registered' | 'cancelled' | 'expired' | 'not_found';
export type InvoiceBusinessType = 'corporation' | 'individual' | 'other' | 'unknown';
export type InvoiceCountryCategory = 'domestic' | 'specified_foreign' | 'other_foreign';

export interface InvoiceRegistrationPeriod {
  registration_date: string;
  cancellation_date: string | null;
  expiration_date: string | null;
}

export interface LookupInvoiceOutput {
  registration_number?: string;
  status?: InvoiceRegistrationStatus;
  business_type?: InvoiceBusinessType;
  entity_type?: InvoiceBusinessType;
  country?: InvoiceCountryCategory | null;
  registration_date?: string | null;
  cancellation_date?: string | null;
  expiration_date?: string | null;
  periods?: InvoiceRegistrationPeriod[];
  corporate_name?: string | null;
  location?: string | null;
  was_registered_on_reference_date?: boolean | null;
  data_as_of?: string;
  attribution?: string;
  tax_disclaimer?: string;
}

export interface StatusBadgeViewModel {
  status: 'active' | 'closed';
  label: string;
  className: 'active' | 'closed';
}

export interface InvoiceStatusBadgeViewModel {
  status: InvoiceRegistrationStatus;
  label: string;
  glyph: string;
  className: 'registered' | 'cancelled' | 'expired' | 'not-found';
}

export interface CorporateCardViewModel {
  corporate_number: string;
  name: string;
  name_kana: string | null;
  name_kana_display: string;
  en_name: string | null;
  en_address: string | null;
  legal_type: string;
  location: string;
  post_code: string | null;
  post_code_display: string;
  assignment_date: string | null;
  update_date: string;
  change_date: string | null;
  process_code: string | null;
  process_label: string | null;
  status: 'active' | 'closed';
  status_badge: StatusBadgeViewModel;
  close_date: string | null;
  close_cause: string | null;
  successor_corporate_number: string | null;
  address_may_be_outdated: boolean;
  address_warning: string | null;
  data_as_of: string | null;
  attribution: string | null;
  search_similar_args: { name: string };
}

export interface InvoiceCardViewModel {
  registration_number: string;
  status: InvoiceRegistrationStatus;
  status_badge: InvoiceStatusBadgeViewModel;
  business_type: InvoiceBusinessType;
  entity_type: InvoiceBusinessType;
  business_type_label: string;
  country: InvoiceCountryCategory | null;
  country_label: string | null;
  corporate_name: string | null;
  location: string | null;
  registration_date: string | null;
  cancellation_date: string | null;
  expiration_date: string | null;
  periods: InvoiceRegistrationPeriod[];
  was_registered_on_reference_date: boolean | null;
  reference_date_verdict: {
    valid: boolean;
    label: string;
    glyph: string;
    className: 'active' | 'closed';
  } | null;
  derived_corporate_number: string | null;
  lookup_corporate_args: { corporate_number: string } | null;
  individual_privacy_notice: string | null;
  not_found_notice: string | null;
  data_as_of: string | null;
  attribution: string | null;
  tax_disclaimer: string | null;
}

export interface SearchResultRowViewModel {
  corporate_number: string;
  name: string;
  en_name: string | null;
  legal_type: string;
  location: string;
  update_date: string;
  status: 'active' | 'closed';
  status_badge: StatusBadgeViewModel;
  address_may_be_outdated: boolean;
  lookup_args: { corporate_number: string };
}

export interface SearchResultsViewModel {
  results: SearchResultRowViewModel[];
  total_count: number | null;
  returned_count: number;
  summary_text: string;
  next_cursor: string | null;
  data_as_of: string | null;
  attribution: string | null;
  address_warning: string | null;
}

export interface SearchQueryContext {
  name: string;
  prefecture?: string;
  limit?: number;
}

export interface ToolErrorInput {
  isError?: boolean;
  _meta?: Record<string, unknown>;
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type?: string; text?: string }>;
}

export interface ToolErrorViewModel {
  code: string | null;
  message: string;
  is_data_unavailable: boolean;
  is_rate_limited: boolean;
  is_not_found: boolean;
  is_invalid_input: boolean;
}

/**
 * status ('active' | 'closed') から表示用バッジ情報を生成する。
 */
export function statusBadge(status: 'active' | 'closed'): StatusBadgeViewModel {
  if (status === 'closed') {
    return {
      status: 'closed',
      label: '閉鎖 (closed)',
      className: 'closed',
    };
  }
  return {
    status: 'active',
    label: '登記中 (active)',
    className: 'active',
  };
}

/**
 * インボイス登録状態から表示用バッジ情報を生成する。
 */
export function invoiceStatusBadge(status: InvoiceRegistrationStatus): InvoiceStatusBadgeViewModel {
  switch (status) {
    case 'registered':
      return {
        status: 'registered',
        label: '登録有効',
        glyph: '●',
        className: 'registered',
      };
    case 'cancelled':
      return {
        status: 'cancelled',
        label: '登録取消',
        glyph: '■',
        className: 'cancelled',
      };
    case 'expired':
      return {
        status: 'expired',
        label: '登録失効',
        glyph: '▲',
        className: 'expired',
      };
    case 'not_found':
      return {
        status: 'not_found',
        label: '該当なし（未登録または公表対象外）',
        glyph: '○',
        className: 'not-found',
      };
  }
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
 * 取引先マスタ登録用の一括コピー文字列（タブ区切り TSV 行形式）を生成する。
 * Excel / スプレッドシート / ERP / kintone 等へそのまま貼り付け可能な構成とする。
 */
export function buildCorporateMasterCopyText(
  vm: CorporateCardViewModel,
  invVm?: InvoiceCardViewModel | null,
): string {
  const lines: string[] = [
    `商号又は名称\t${vm.name}`,
    `フリガナ\t${vm.name_kana ?? ''}`,
    `法人番号\t${vm.corporate_number}`,
  ];
  if (invVm) {
    if (invVm.status === 'not_found') {
      lines.push(`適格請求書登録番号\t該当なし (${invVm.registration_number} 照会済)`);
    } else {
      lines.push(`適格請求書登録番号\t${invVm.registration_number} (${invVm.status_badge.label})`);
    }
  }
  lines.push(
    `法人種別\t${vm.legal_type}`,
    `郵便番号\t${vm.post_code_display}`,
    `本店所在地\t${vm.location}`,
    `法人状態\t${vm.status_badge.label}`,
  );
  if (vm.close_date !== null) {
    lines.push(`閉鎖年月日\t${vm.close_date}`);
  }
  if (vm.successor_corporate_number !== null) {
    lines.push(`承継先法人番号\t${vm.successor_corporate_number}`);
  }
  if (vm.data_as_of !== null) {
    lines.push(`データ時点\t${vm.data_as_of}`);
  }
  if (vm.en_name !== null) {
    lines.push(`英語商号\t${vm.en_name}`);
  }
  if (vm.en_address !== null) {
    lines.push(`英語所在地\t${vm.en_address}`);
  }
  if (vm.assignment_date !== null) {
    lines.push(`指定年月日\t${vm.assignment_date}`);
  }
  return lines.join('\n');
}

/**
 * next_cursor トークン単体から元の検索条件 (queryContext) を復元する。
 * ホスト再描画等で toolinput を経由せず toolresult のみ届いた場合のページ送りを維持する。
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

/**
 * toolresult の要約テキストから検索語（「...」の検索結果）を補助抽出する。
 */
export function extractSearchQueryFromContent(
  content: Array<{ type?: string; text?: string }> | undefined,
): string | null {
  const text = content?.find((c) => c.type === 'text' && typeof c.text === 'string')?.text ?? '';
  const match = /^「([^」]+)」(?:の検索結果|に一致する法人)/.exec(text.trim());
  return match?.[1] ?? null;
}

/**
 * lookup_invoice_issuer の要約テキストから基準日（YYYY-MM-DD）を補助抽出する。
 */
export function extractReferenceDateFromContent(
  content: Array<{ type?: string; text?: string }> | undefined,
): string {
  const text = content?.find((c) => c.type === 'text' && typeof c.text === 'string')?.text ?? '';
  const match = /基準日（([0-9]{4}-[0-9]{2}-[0-9]{2})）/.exec(text);
  return match?.[1] ?? '';
}

/**
 * ページネーション操作時に search_corporate_by_name に渡す引数を生成する。
 */
export function buildPaginatedSearchArgs(
  query: SearchQueryContext,
  cursor: string | null,
): { name: string; prefecture?: string; limit?: number; cursor?: string } {
  const args: { name: string; prefecture?: string; limit?: number; cursor?: string } = {
    name: query.name,
  };
  if (query.prefecture !== undefined && query.prefecture !== '') {
    args.prefecture = query.prefecture;
  }
  if (typeof query.limit === 'number') {
    args.limit = query.limit;
  }
  if (cursor !== null && cursor !== '') {
    args.cursor = cursor;
  }
  return args;
}

/**
 * 検索結果行クリック時に lookup_corporate_by_number に渡す引数を生成する。
 */
export function buildLookupByNumberArgs(corporateNumber: string): { corporate_number: string } {
  return { corporate_number: corporateNumber };
}

/**
 * 法人カードまたはインボイス再照会から lookup_invoice_issuer に渡す引数を生成する。
 */
export function buildLookupInvoiceArgs(
  numberOrTNumber: string,
  referenceDate?: string | null,
): { registration_number: string; reference_date?: string } {
  const trimmed = numberOrTNumber.trim();
  const registrationNumber = trimmed.startsWith('T') ? trimmed : `T${trimmed}`;
  const cleanDate = referenceDate?.trim() ?? '';
  if (cleanDate !== '') {
    return {
      registration_number: registrationNumber,
      reference_date: cleanDate,
    };
  }
  return { registration_number: registrationNumber };
}

/**
 * 国税庁法人番号公表サイトの変更履歴照会 URL を生成する。
 */
export function buildNtaHistoryUrl(corporateNumber: string): string {
  return `https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=${encodeURIComponent(corporateNumber)}`;
}

/**
 * ツールが返した attribution 文字列をそのまま取り出す（固定文への置き換えは行わない）。
 */
export function extractAttributionText(attribution: unknown): string | null {
  if (typeof attribution === 'string' && attribution.length > 0) {
    return attribution;
  }
  return null;
}

function nonEmptyOrNull(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '') {
    return value.trim();
  }
  return null;
}

/**
 * structuredContent が lookup_invoice_issuer の出力かどうかを判定する。
 */
export function isInvoiceOutput(raw: unknown): raw is LookupInvoiceOutput {
  if (!raw || typeof raw !== 'object') return false;
  const rec = raw as Record<string, unknown>;
  return typeof rec['registration_number'] === 'string' && rec['registration_number'].length > 0;
}

/**
 * lookup_corporate_by_number の出力（または類似商号検索で返った先頭レコード）から
 * Corporate Card 表示用の ViewModel を構築する。
 */
export function buildCorporateCardViewModel(
  output: LookupCorporateOutput | null | undefined,
): CorporateCardViewModel | null {
  if (!output) return null;

  const fallbackFromResults = output.results?.[0];
  const corp: CorporationRecord | null =
    output.corporation ??
    (fallbackFromResults
      ? {
          corporate_number: fallbackFromResults.corporate_number,
          name: fallbackFromResults.name,
          name_kana: null,
          en_name: fallbackFromResults.en_name ?? null,
          en_address: null,
          legal_type: fallbackFromResults.legal_type,
          location: fallbackFromResults.location,
          post_code: null,
          assignment_date: null,
          update_date: fallbackFromResults.update_date,
          change_date: null,
          process_code: null,
          process_label: null,
          status: fallbackFromResults.status,
          close_date: null,
          close_cause: null,
          successor_corporate_number: null,
          address_may_be_outdated: fallbackFromResults.address_may_be_outdated,
        }
      : null);

  if (!corp || typeof corp.corporate_number !== 'string' || corp.corporate_number === '') {
    return null;
  }

  const isOutdated = corp.address_may_be_outdated === true;
  const normalizedStatus: 'active' | 'closed' = corp.status === 'closed' ? 'closed' : 'active';
  const nameKana = corp.name_kana && corp.name_kana.trim() !== '' ? corp.name_kana : null;
  const enName = nonEmptyOrNull(corp.en_name);
  const enAddress = nonEmptyOrNull(corp.en_address);
  const postCode = corp.post_code && corp.post_code.trim() !== '' ? corp.post_code : null;
  const assignmentDate = nonEmptyOrNull(corp.assignment_date);
  const changeDate = nonEmptyOrNull(corp.change_date);
  const processCode = nonEmptyOrNull(corp.process_code);
  const processLabelVal = nonEmptyOrNull(corp.process_label);
  const closeDate = nonEmptyOrNull(corp.close_date);
  const closeCause = nonEmptyOrNull(corp.close_cause);
  const successorNumber = nonEmptyOrNull(corp.successor_corporate_number);

  return {
    corporate_number: corp.corporate_number,
    name: corp.name,
    name_kana: nameKana,
    name_kana_display: nameKana ?? '未登録',
    en_name: enName,
    en_address: enAddress,
    legal_type: corp.legal_type,
    location: corp.location,
    post_code: postCode,
    post_code_display: formatPostalCodeDisplay(postCode),
    assignment_date: assignmentDate,
    update_date: corp.update_date,
    change_date: changeDate,
    process_code: processCode,
    process_label: processLabelVal,
    status: normalizedStatus,
    status_badge: statusBadge(normalizedStatus),
    close_date: closeDate,
    close_cause: closeCause,
    successor_corporate_number: successorNumber,
    address_may_be_outdated: isOutdated,
    address_warning: isOutdated ? ADDRESS_OUTDATED_WARNING : null,
    data_as_of:
      typeof output.data_as_of === 'string' && output.data_as_of.length > 0
        ? output.data_as_of
        : null,
    attribution: extractAttributionText(output.attribution),
    search_similar_args: buildSearchSimilarArgs(corp.name),
  };
}

const BUSINESS_TYPE_LABELS: Record<InvoiceBusinessType, string> = {
  corporation: '法人',
  individual: '個人事業者',
  other: '人格のない社団等',
  unknown: '不明',
};

const COUNTRY_CATEGORY_LABELS: Record<InvoiceCountryCategory, string> = {
  domestic: '国内事業者',
  specified_foreign: '特定国外事業者',
  other_foreign: '特定国外事業者以外の国外事業者',
};

function normalizeInvoiceCountry(value: unknown): InvoiceCountryCategory | null {
  if (value === 'domestic' || value === 'specified_foreign' || value === 'other_foreign') {
    return value;
  }
  return null;
}

function normalizeInvoicePeriods(rawPeriods: unknown): InvoiceRegistrationPeriod[] {
  if (!Array.isArray(rawPeriods)) return [];
  const normalized: InvoiceRegistrationPeriod[] = [];
  for (const item of rawPeriods) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const regDate = nonEmptyOrNull(rec['registration_date']);
    if (regDate === null) continue;
    normalized.push({
      registration_date: regDate,
      cancellation_date: nonEmptyOrNull(rec['cancellation_date']),
      expiration_date: nonEmptyOrNull(rec['expiration_date']),
    });
  }
  normalized.sort((a, b) => a.registration_date.localeCompare(b.registration_date));
  return normalized;
}

function normalizeInvoiceStatus(value: unknown): InvoiceRegistrationStatus {
  if (
    value === 'registered' ||
    value === 'cancelled' ||
    value === 'expired' ||
    value === 'not_found'
  ) {
    return value;
  }
  return 'not_found';
}

function normalizeBusinessType(value: unknown): InvoiceBusinessType {
  if (
    value === 'corporation' ||
    value === 'individual' ||
    value === 'other' ||
    value === 'unknown'
  ) {
    return value;
  }
  return 'unknown';
}

/**
 * lookup_invoice_issuer の出力から Invoice Card 表示用の ViewModel を構築する。
 * 個人事業者 (individual) や区分不明 (unknown) の場合は防衛的に corporate_name / location / country を必ず null とする。
 */
export function buildInvoiceCardViewModel(
  raw: LookupInvoiceOutput | Record<string, unknown> | null | undefined,
): InvoiceCardViewModel | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as LookupInvoiceOutput;
  const regNum = nonEmptyOrNull(rec.registration_number);
  if (regNum === null) return null;

  const status = normalizeInvoiceStatus(rec.status);
  const entityType = normalizeBusinessType(rec.business_type ?? rec.entity_type);
  const isIndividual = entityType === 'individual';
  // 厳格な許可リスト: corporation / other かつ status !== 'not_found' のみ名称・所在地・国内外区分を許可
  const canExposeIdentity =
    (entityType === 'corporation' || entityType === 'other') && status !== 'not_found';
  const country = canExposeIdentity ? normalizeInvoiceCountry(rec.country) : null;
  const countryLabel = country !== null ? COUNTRY_CATEGORY_LABELS[country] : null;

  const corporateName = canExposeIdentity ? nonEmptyOrNull(rec.corporate_name) : null;
  const location = canExposeIdentity ? nonEmptyOrNull(rec.location) : null;
  const registrationDate = nonEmptyOrNull(rec.registration_date);
  const cancellationDate = nonEmptyOrNull(rec.cancellation_date);
  const expirationDate = nonEmptyOrNull(rec.expiration_date);
  const periods = normalizeInvoicePeriods(rec.periods);

  const wasRegistered =
    typeof rec.was_registered_on_reference_date === 'boolean'
      ? rec.was_registered_on_reference_date
      : null;

  const verdict =
    wasRegistered === null
      ? null
      : wasRegistered
        ? {
            valid: true,
            label: '基準日時点で有効な登録事業者',
            glyph: '●',
            className: 'active' as const,
          }
        : {
            valid: false,
            label: '基準日時点では有効な登録事業者ではありません',
            glyph: '■',
            className: 'closed' as const,
          };

  const corpNumMatch = entityType === 'corporation' ? /^T([0-9]{13})$/.exec(regNum) : null;
  const derivedCorporateNumber = corpNumMatch?.[1] ?? null;

  return {
    registration_number: regNum,
    status,
    status_badge: invoiceStatusBadge(status),
    business_type: entityType,
    entity_type: entityType,
    business_type_label: BUSINESS_TYPE_LABELS[entityType],
    country,
    country_label: countryLabel,
    corporate_name: corporateName,
    location,
    registration_date: registrationDate,
    cancellation_date: cancellationDate,
    expiration_date: expirationDate,
    periods,
    was_registered_on_reference_date: wasRegistered,
    reference_date_verdict: verdict,
    derived_corporate_number: derivedCorporateNumber,
    lookup_corporate_args: derivedCorporateNumber
      ? buildLookupByNumberArgs(derivedCorporateNumber)
      : null,
    individual_privacy_notice: isIndividual ? INDIVIDUAL_PRIVACY_NOTICE : null,
    not_found_notice: status === 'not_found' ? INVOICE_NOT_FOUND_NOTICE : null,
    data_as_of: nonEmptyOrNull(rec.data_as_of),
    attribution: extractAttributionText(rec.attribution),
    tax_disclaimer: nonEmptyOrNull(rec.tax_disclaimer),
  };
}

/**
 * search_corporate_by_name の出力（または行クリック再取得の単一 corporation）から
 * Search Results 表示用の ViewModel を構築する。
 */
export function buildSearchResultsViewModel(
  output: SearchCorporateOutput | null | undefined,
): SearchResultsViewModel {
  const rawItems: SearchResultRecord[] =
    output?.results ?? (output?.corporation ? [output.corporation] : []);

  const rows: SearchResultRowViewModel[] = rawItems.map((item) => {
    const normalizedStatus: 'active' | 'closed' = item.status === 'closed' ? 'closed' : 'active';
    return {
      corporate_number: item.corporate_number,
      name: item.name,
      en_name: nonEmptyOrNull(item.en_name),
      legal_type: item.legal_type,
      location: item.location,
      update_date: item.update_date,
      status: normalizedStatus,
      status_badge: statusBadge(normalizedStatus),
      address_may_be_outdated: item.address_may_be_outdated === true,
      lookup_args: buildLookupByNumberArgs(item.corporate_number),
    };
  });

  const totalCount =
    typeof output?.total_count === 'number' ? output.total_count : output?.corporation ? 1 : null;
  const returnedCount = rows.length;
  const summaryText =
    totalCount !== null
      ? `全 ${totalCount} 件中 ${returnedCount} 件を表示`
      : `${returnedCount} 件を表示`;

  const hasOutdated = rows.some((r) => r.address_may_be_outdated);

  return {
    results: rows,
    total_count: totalCount,
    returned_count: returnedCount,
    summary_text: summaryText,
    next_cursor:
      typeof output?.next_cursor === 'string' && output.next_cursor.length > 0
        ? output.next_cursor
        : null,
    data_as_of:
      typeof output?.data_as_of === 'string' && output.data_as_of.length > 0
        ? output.data_as_of
        : null,
    attribution: extractAttributionText(output?.attribution),
    address_warning: hasOutdated ? ADDRESS_OUTDATED_WARNING : null,
  };
}

function extractRawErrorObject(
  container: Record<string, unknown> | undefined,
): { code?: string; message?: string } | null {
  if (!container || typeof container !== 'object') return null;
  const err = container['error'];
  if (!err || typeof err !== 'object') return null;
  const errRec = err as Record<string, unknown>;
  const code = typeof errRec['code'] === 'string' ? errRec['code'] : undefined;
  const message = typeof errRec['message'] === 'string' ? errRec['message'] : undefined;
  if (code === undefined && message === undefined) return null;
  return { code, message };
}

/**
 * ツール実行エラー応答 (`_meta.error` または旧 `structuredContent.error` + `content` フォールバック)
 * から UI 表示用のエラー ViewModel を抽出する。
 */
export function extractToolErrorViewModel(
  params: ToolErrorInput | null | undefined,
): ToolErrorViewModel | null {
  if (!params) return null;

  const metaError = extractRawErrorObject(params._meta);
  const structuredError = extractRawErrorObject(params.structuredContent);
  const explicitError = metaError ?? structuredError;

  if (params.isError !== true && explicitError === null) {
    return null;
  }

  const contentText =
    params.content?.find((c) => c.type === 'text' && typeof c.text === 'string')?.text?.trim() ??
    '';

  let code: string | null = explicitError?.code ?? null;
  let message = explicitError?.message?.trim() ?? '';

  if (contentText !== '') {
    const prefixMatch = /^\[([A-Z0-9_]+)\]\s*([\s\S]+)$/.exec(contentText);
    if (prefixMatch) {
      if (code === null && prefixMatch[1]) {
        code = prefixMatch[1];
      }
      if (message === '' && prefixMatch[2]) {
        message = prefixMatch[2].trim();
      }
    } else if (message === '') {
      message = contentText;
    }
  }

  if (code !== null && message.startsWith(`[${code}]`)) {
    message = message.slice(code.length + 2).trim();
  }

  if (message === '') {
    message = 'ツールの実行中にエラーが発生しました。時間をおいて再試行してください。';
  }

  return {
    code,
    message,
    is_data_unavailable: code === 'DATA_UNAVAILABLE',
    is_rate_limited: code === 'RATE_LIMITED',
    is_not_found: code === 'NOT_FOUND',
    is_invalid_input: code === 'INVALID_INPUT',
  };
}

// ============================================================================
// Phase 2 (v1.3.0): Counterparty Verification & Corporate Batch Enrichment UI
// ============================================================================

export type CounterpartyOverallStatus =
  'verified' | 'attention_required' | 'discrepancy_detected' | 'ambiguous' | 'not_found';

export type CounterpartyCorporateResolution =
  'resolved' | 'ambiguous' | 'not_found' | 'not_applicable';

export type CounterpartyFieldMatchStatus =
  | 'exact'
  | 'normalized_match'
  | 'partial_match'
  | 'predecessor_match'
  | 'mismatch'
  | 'not_provided'
  | 'not_applicable';

export interface VerifyCounterpartyInputEcho {
  name?: string | null;
  address?: string | null;
  corporate_number?: string | null;
  registration_number?: string | null;
  reference_date?: string | null;
}

export interface CounterpartyFieldComparison {
  status?: CounterpartyFieldMatchStatus;
  input_value?: string | null;
  official_value?: string | null;
  differences?: string[];
}

export interface CounterpartyInvoiceUiSummary {
  lookup_source?:
    'explicit' | 'derived_from_corporate_number' | 'unavailable_in_web_api' | 'not_performed';
  queried_registration_number?: string | null;
  status?: InvoiceRegistrationStatus | 'unavailable';
  business_type?: InvoiceBusinessType;
  country?: InvoiceCountryCategory | null;
  registration_date?: string | null;
  cancellation_date?: string | null;
  expiration_date?: string | null;
  periods?: InvoiceRegistrationPeriod[];
  corporate_name?: string | null;
  location?: string | null;
  was_registered_on_reference_date?: boolean | null;
}

export interface VerifyCounterpartyUiOutput {
  overall_status?: CounterpartyOverallStatus;
  corporate_resolution?: CounterpartyCorporateResolution;
  input?: VerifyCounterpartyInputEcho;
  corporation?: CorporationRecord | null;
  successor_corporation?: CorporationRecord | null;
  predecessor_corporation?: CorporationRecord | null;
  candidates?: SearchResultRecord[];
  invoice?: CounterpartyInvoiceUiSummary;
  name_match?: CounterpartyFieldComparison;
  address_match?: CounterpartyFieldComparison;
  findings?: string[];
  reference_date_after_data_as_of?: boolean;
  corporate_data_as_of?: string | null;
  invoice_data_as_of?: string | null;
  data_as_of?: string | null;
  attribution?: string;
  tax_disclaimer?: string;
}

export interface GenericPillViewModel {
  label: string;
  glyph: string;
  className: 'active' | 'closed' | 'excluded' | 'neutral';
}

export interface FieldComparisonViewModel {
  status: CounterpartyFieldMatchStatus;
  badge: GenericPillViewModel;
  input_value: string | null;
  official_value: string | null;
  differences: string[];
}

export interface CounterpartyCardViewModel {
  heading: string;
  overall_status: CounterpartyOverallStatus;
  overall_badge: GenericPillViewModel;
  corporate_resolution: CounterpartyCorporateResolution;
  input: {
    name: string | null;
    address: string | null;
    corporate_number: string | null;
    registration_number: string | null;
    reference_date: string | null;
  };
  corporation: CorporateCardViewModel | null;
  successor_corporation: CorporateCardViewModel | null;
  predecessor_corporation: CorporateCardViewModel | null;
  candidates: SearchResultRowViewModel[];
  invoice_lookup_source:
    'explicit' | 'derived_from_corporate_number' | 'unavailable_in_web_api' | 'not_performed';
  invoice_queried_number: string | null;
  invoice_vm: InvoiceCardViewModel | null;
  name_match: FieldComparisonViewModel;
  address_match: FieldComparisonViewModel;
  findings: string[];
  individual_privacy_notice: string | null;
  reference_date_after_data_as_of: boolean;
  corporate_data_as_of: string | null;
  invoice_data_as_of: string | null;
  data_as_of: string | null;
  attribution: string | null;
  tax_disclaimer: string | null;
  reverify_base_args: Record<string, unknown> | null;
}

export type BatchEnrichStatus = 'matched' | 'ambiguous' | 'not_found' | 'invalid_input';
export type BatchMatchConfidence = 'exact' | 'normalized' | 'core_or_address' | 'none';

export interface BatchEnrichItemUiInput {
  name?: string | null;
  corporate_number?: string | null;
  prefecture?: string | null;
  address_hint?: string | null;
}

export interface BatchEnrichItemUiRecord {
  index?: number;
  input?: BatchEnrichItemUiInput;
  status?: BatchEnrichStatus;
  match_confidence?: BatchMatchConfidence;
  corporation?: CorporationRecord | null;
  candidates?: SearchResultRecord[];
  notes?: string[];
}

export interface BatchEnrichUiOutput {
  items?: BatchEnrichItemUiRecord[];
  summary_counts?: {
    total?: number;
    matched?: number;
    ambiguous?: number;
    not_found?: number;
    invalid_input?: number;
  };
  data_as_of?: string | null;
  attribution?: string;
}

export interface BatchResultRowViewModel {
  index: number;
  display_number: number;
  input_label: string;
  input_address_hint: string | null;
  status: BatchEnrichStatus;
  status_badge: GenericPillViewModel;
  match_confidence: BatchMatchConfidence;
  corporation: CorporateCardViewModel | null;
  candidates: SearchResultRowViewModel[];
  notes: string[];
}

export interface BatchResultsViewModel {
  items: BatchResultRowViewModel[];
  counts: {
    total: number;
    matched: number;
    ambiguous: number;
    not_found: number;
    invalid_input: number;
  };
  summary_text: string;
  address_warning: string | null;
  data_as_of: string | null;
  attribution: string | null;
  retry_args: { items: Array<Record<string, unknown>> } | null;
}

export type BatchStatusFilter = 'all' | 'matched' | 'ambiguous' | 'unmatched';

export function isVerifyCounterpartyOutput(raw: unknown): raw is VerifyCounterpartyUiOutput {
  if (!raw || typeof raw !== 'object') return false;
  const rec = raw as Record<string, unknown>;
  return (
    typeof rec['overall_status'] === 'string' && typeof rec['corporate_resolution'] === 'string'
  );
}

export function isBatchEnrichOutput(raw: unknown): raw is BatchEnrichUiOutput {
  if (!raw || typeof raw !== 'object') return false;
  const rec = raw as Record<string, unknown>;
  return (
    Array.isArray(rec['items']) &&
    rec['summary_counts'] !== null &&
    typeof rec['summary_counts'] === 'object'
  );
}

/**
 * toolinput 引数オブジェクトから呼び出しツール名を決定論的に推定する。
 * ホストが toolInfo.tool.name を省略した場合でも verify_counterparty や enrich_corporate_batch を
 * 既存の単機能ツール（lookup_invoice_issuer / search_corporate_by_name）と誤認しない。
 */
export function inferUiToolNameFromArgs(
  args: Record<string, unknown>,
  defaultMode?: 'corporate-card' | 'search-results',
): string {
  if (Array.isArray(args['items'])) {
    return 'enrich_corporate_batch';
  }
  const hasAddress = typeof args['address'] === 'string';
  const hasName = typeof args['name'] === 'string';
  const hasCorpNum = typeof args['corporate_number'] === 'string';
  const hasRegNum = typeof args['registration_number'] === 'string';
  const hasRefDate = typeof args['reference_date'] === 'string';

  if (
    hasAddress ||
    (hasName && (hasCorpNum || hasRegNum || hasRefDate)) ||
    (hasCorpNum && (hasRegNum || hasRefDate))
  ) {
    return 'verify_counterparty';
  }
  if (hasRegNum) return 'lookup_invoice_issuer';
  if (hasCorpNum) return 'lookup_corporate_by_number';
  if (hasName) return 'search_corporate_by_name';
  return defaultMode === 'search-results'
    ? 'search_corporate_by_name'
    : 'lookup_corporate_by_number';
}

export function buildVerifyCounterpartyArgs(
  input: VerifyCounterpartyInputEcho | null | undefined,
  overrideReferenceDate?: string | null,
): Record<string, unknown> | null {
  if (!input || typeof input !== 'object') return null;
  const args: Record<string, unknown> = {};
  const name = nonEmptyOrNull(input.name);
  const address = nonEmptyOrNull(input.address);
  const corpNum = nonEmptyOrNull(input.corporate_number);
  const regNum = nonEmptyOrNull(input.registration_number);
  const refDate =
    overrideReferenceDate !== undefined
      ? nonEmptyOrNull(overrideReferenceDate)
      : nonEmptyOrNull(input.reference_date);

  if (name !== null) args['name'] = name;
  if (address !== null) args['address'] = address;
  if (corpNum !== null) args['corporate_number'] = corpNum;
  if (regNum !== null) args['registration_number'] = regNum;
  if (refDate !== null) args['reference_date'] = refDate;

  if (
    args['name'] === undefined &&
    args['corporate_number'] === undefined &&
    args['registration_number'] === undefined
  ) {
    return null;
  }
  return args;
}

export function buildBatchEnrichArgsFromOutput(
  output: BatchEnrichUiOutput | null | undefined,
): { items: Array<Record<string, unknown>> } | null {
  if (!output || !Array.isArray(output.items) || output.items.length === 0) {
    return null;
  }
  const rebuilt: Array<Record<string, unknown>> = [];
  for (const item of output.items) {
    const inp = item?.input;
    if (!inp || typeof inp !== 'object') continue;
    const entry: Record<string, unknown> = {};
    const name = nonEmptyOrNull(inp.name);
    const corpNum = nonEmptyOrNull(inp.corporate_number);
    const pref = nonEmptyOrNull(inp.prefecture);
    const addr = nonEmptyOrNull(inp.address_hint);
    if (name !== null) entry['name'] = name;
    if (corpNum !== null) entry['corporate_number'] = corpNum;
    if (pref !== null) entry['prefecture'] = pref;
    if (addr !== null) entry['address_hint'] = addr;
    if (Object.keys(entry).length > 0) {
      rebuilt.push(entry);
    }
  }
  return rebuilt.length > 0 ? { items: rebuilt } : null;
}

function overallStatusBadge(status: CounterpartyOverallStatus): GenericPillViewModel {
  switch (status) {
    case 'verified':
      return {
        label: '照合一致（公表事実確認済）',
        glyph: '●',
        className: 'active',
      };
    case 'attention_required':
      return {
        label: '要確認（表記差・留意事項あり）',
        glyph: '▲',
        className: 'excluded',
      };
    case 'discrepancy_detected':
      return {
        label: '相違あり（要確認）',
        glyph: '■',
        className: 'closed',
      };
    case 'ambiguous':
      return {
        label: '候補複数（特定不可）',
        glyph: '▲',
        className: 'excluded',
      };
    case 'not_found':
      return {
        label: '該当データなし',
        glyph: '○',
        className: 'neutral',
      };
  }
}

function fieldMatchBadge(status: CounterpartyFieldMatchStatus): GenericPillViewModel {
  switch (status) {
    case 'exact':
      return { label: '完全一致', glyph: '●', className: 'active' };
    case 'normalized_match':
      return { label: '正規化一致', glyph: '●', className: 'active' };
    case 'partial_match':
      return { label: '一部相違（要確認）', glyph: '▲', className: 'excluded' };
    case 'predecessor_match':
      return { label: '合併前商号と一致', glyph: '▲', className: 'excluded' };
    case 'mismatch':
      return { label: '不一致', glyph: '■', className: 'closed' };
    case 'not_provided':
      return { label: '未入力', glyph: '○', className: 'neutral' };
    case 'not_applicable':
      return { label: '比較対象外', glyph: '○', className: 'neutral' };
  }
}

function normalizeOverallStatus(val: unknown): CounterpartyOverallStatus {
  if (
    val === 'verified' ||
    val === 'attention_required' ||
    val === 'discrepancy_detected' ||
    val === 'ambiguous' ||
    val === 'not_found'
  ) {
    return val;
  }
  return 'not_found';
}

function normalizeCorporateResolution(val: unknown): CounterpartyCorporateResolution {
  if (
    val === 'resolved' ||
    val === 'ambiguous' ||
    val === 'not_found' ||
    val === 'not_applicable'
  ) {
    return val;
  }
  return 'not_found';
}

function normalizeFieldMatchStatus(val: unknown): CounterpartyFieldMatchStatus {
  if (
    val === 'exact' ||
    val === 'normalized_match' ||
    val === 'partial_match' ||
    val === 'predecessor_match' ||
    val === 'mismatch' ||
    val === 'not_provided' ||
    val === 'not_applicable'
  ) {
    return val;
  }
  return 'not_provided';
}

function buildFieldComparisonVm(
  raw: CounterpartyFieldComparison | undefined,
  maskInput: boolean,
): FieldComparisonViewModel {
  const status = maskInput ? 'not_applicable' : normalizeFieldMatchStatus(raw?.status);
  const diffs = Array.isArray(raw?.differences)
    ? raw.differences.filter((d): d is string => typeof d === 'string' && d.trim() !== '')
    : [];
  return {
    status,
    badge: fieldMatchBadge(status),
    input_value: maskInput ? null : nonEmptyOrNull(raw?.input_value),
    official_value: maskInput ? null : nonEmptyOrNull(raw?.official_value),
    differences: maskInput ? [] : diffs,
  };
}

export function buildCounterpartyCardViewModel(
  raw: VerifyCounterpartyUiOutput | null | undefined,
): CounterpartyCardViewModel | null {
  if (!raw || typeof raw !== 'object') return null;

  const overallStatus = normalizeOverallStatus(raw.overall_status);
  const corpResolution = normalizeCorporateResolution(raw.corporate_resolution);
  const isIndividual = raw.invoice?.business_type === 'individual';
  const shouldMaskPii =
    isIndividual ||
    (corpResolution === 'not_applicable' && raw.invoice?.business_type === 'unknown');

  const safeInput = {
    name: shouldMaskPii ? null : nonEmptyOrNull(raw.input?.name),
    address: shouldMaskPii ? null : nonEmptyOrNull(raw.input?.address),
    corporate_number: nonEmptyOrNull(raw.input?.corporate_number),
    registration_number: nonEmptyOrNull(raw.input?.registration_number),
    reference_date: nonEmptyOrNull(raw.input?.reference_date),
  };

  const corpDataAsOf = nonEmptyOrNull(raw.corporate_data_as_of);
  const invDataAsOf = nonEmptyOrNull(raw.invoice_data_as_of);
  const primaryDataAsOf = nonEmptyOrNull(raw.data_as_of) ?? corpDataAsOf ?? invDataAsOf;
  const attribution = extractAttributionText(raw.attribution);
  const taxDisclaimer = nonEmptyOrNull(raw.tax_disclaimer);

  const corpVm =
    !shouldMaskPii && raw.corporation
      ? buildCorporateCardViewModel({
          corporation: raw.corporation,
          data_as_of: corpDataAsOf ?? primaryDataAsOf ?? undefined,
          attribution: attribution ?? undefined,
        })
      : null;

  const successorVm =
    !shouldMaskPii && raw.successor_corporation
      ? buildCorporateCardViewModel({
          corporation: raw.successor_corporation,
          data_as_of: corpDataAsOf ?? primaryDataAsOf ?? undefined,
        })
      : null;

  const predecessorVm =
    !shouldMaskPii && raw.predecessor_corporation
      ? buildCorporateCardViewModel({
          corporation: raw.predecessor_corporation,
          data_as_of: corpDataAsOf ?? primaryDataAsOf ?? undefined,
        })
      : null;

  const candidatesVm = buildSearchResultsViewModel({
    results: Array.isArray(raw.candidates) ? raw.candidates : [],
  }).results;

  const invSource =
    raw.invoice?.lookup_source === 'explicit' ||
    raw.invoice?.lookup_source === 'derived_from_corporate_number' ||
    raw.invoice?.lookup_source === 'unavailable_in_web_api'
      ? raw.invoice.lookup_source
      : 'not_performed';

  const queriedRegNum = nonEmptyOrNull(raw.invoice?.queried_registration_number);
  const invVm =
    invSource === 'explicit' || invSource === 'derived_from_corporate_number'
      ? buildInvoiceCardViewModel({
          registration_number: queriedRegNum ?? undefined,
          status:
            raw.invoice?.status && raw.invoice.status !== 'unavailable'
              ? raw.invoice.status
              : 'not_found',
          business_type: raw.invoice?.business_type,
          country: raw.invoice?.country,
          registration_date: raw.invoice?.registration_date,
          cancellation_date: raw.invoice?.cancellation_date,
          expiration_date: raw.invoice?.expiration_date,
          periods: raw.invoice?.periods,
          corporate_name: raw.invoice?.corporate_name,
          location: raw.invoice?.location,
          was_registered_on_reference_date: raw.invoice?.was_registered_on_reference_date,
          data_as_of: invDataAsOf ?? primaryDataAsOf ?? undefined,
          attribution: attribution ?? undefined,
          tax_disclaimer: taxDisclaimer ?? undefined,
        })
      : null;

  const heading =
    corpVm?.name ??
    invVm?.corporate_name ??
    (isIndividual ? '取引先突合結果（個人事業者）' : null) ??
    safeInput.name ??
    safeInput.registration_number ??
    safeInput.corporate_number ??
    '取引先突合結果';

  const findings = Array.isArray(raw.findings)
    ? raw.findings.filter((f): f is string => typeof f === 'string' && f.trim() !== '')
    : [];

  return {
    heading,
    overall_status: overallStatus,
    overall_badge: overallStatusBadge(overallStatus),
    corporate_resolution: corpResolution,
    input: safeInput,
    corporation: corpVm,
    successor_corporation: successorVm,
    predecessor_corporation: predecessorVm,
    candidates: candidatesVm,
    invoice_lookup_source: invSource,
    invoice_queried_number: queriedRegNum,
    invoice_vm: invVm,
    name_match: buildFieldComparisonVm(raw.name_match, shouldMaskPii),
    address_match: buildFieldComparisonVm(raw.address_match, shouldMaskPii),
    findings,
    individual_privacy_notice: isIndividual ? INDIVIDUAL_PRIVACY_NOTICE : null,
    reference_date_after_data_as_of: raw.reference_date_after_data_as_of === true,
    corporate_data_as_of: corpDataAsOf,
    invoice_data_as_of: invDataAsOf,
    data_as_of: primaryDataAsOf,
    attribution,
    tax_disclaimer: taxDisclaimer,
    reverify_base_args: buildVerifyCounterpartyArgs(safeInput),
  };
}

function cleanTsvCell(value: string | null | undefined): string {
  if (value === null || value === undefined) return '';
  return value.replace(/[\r\n\t]+/g, ' ').trim();
}

/**
 * 稟議・購買審査・経理証跡への貼付用テキスト（タブ区切り TSV 形式）を生成する。
 * 個人事業者の場合は氏名・住所を一切含めない。
 */
export function buildVerificationAuditCopyText(vm: CounterpartyCardViewModel): string {
  const lines: string[] = [`総合判定\t${cleanTsvCell(vm.overall_badge.label)}`];

  if (vm.corporation) {
    lines.push(
      `法人番号\t${cleanTsvCell(vm.corporation.corporate_number)}`,
      `公表正式商号\t${cleanTsvCell(vm.corporation.name)}`,
      `本店所在地\t${cleanTsvCell(vm.corporation.location)}`,
      `郵便番号\t${cleanTsvCell(vm.corporation.post_code_display)}`,
      `法人状態\t${cleanTsvCell(vm.corporation.status_badge.label)}`,
    );
    if (vm.corporation.close_date) {
      lines.push(`閉鎖年月日\t${cleanTsvCell(vm.corporation.close_date)}`);
    }
    if (vm.successor_corporation) {
      lines.push(
        `承継先法人\t${cleanTsvCell(vm.successor_corporation.name)} (${cleanTsvCell(vm.successor_corporation.corporate_number)})`,
      );
    } else if (vm.corporation.successor_corporate_number) {
      lines.push(`承継先法人番号\t${cleanTsvCell(vm.corporation.successor_corporate_number)}`);
    }
    if (vm.predecessor_corporation) {
      lines.push(
        `合併承継元（旧法人）\t${cleanTsvCell(vm.predecessor_corporation.name)} (${cleanTsvCell(vm.predecessor_corporation.corporate_number)})`,
      );
    }
  }

  if (vm.name_match.status !== 'not_applicable' && vm.name_match.status !== 'not_provided') {
    const diffSuffix =
      vm.name_match.differences.length > 0 ? ` (${vm.name_match.differences.join(' / ')})` : '';
    lines.push(
      `商号照合\t${cleanTsvCell(vm.name_match.badge.label)}${cleanTsvCell(diffSuffix)} [入力: ${cleanTsvCell(vm.name_match.input_value)} → 公表: ${cleanTsvCell(vm.name_match.official_value)}]`,
    );
  }

  if (vm.address_match.status !== 'not_applicable' && vm.address_match.status !== 'not_provided') {
    const diffSuffix =
      vm.address_match.differences.length > 0
        ? ` (${vm.address_match.differences.join(' / ')})`
        : '';
    lines.push(
      `所在地照合\t${cleanTsvCell(vm.address_match.badge.label)}${cleanTsvCell(diffSuffix)} [入力: ${cleanTsvCell(vm.address_match.input_value)} → 公表: ${cleanTsvCell(vm.address_match.official_value)}]`,
    );
  }

  if (vm.invoice_vm) {
    lines.push(
      `インボイス登録番号\t${cleanTsvCell(vm.invoice_vm.registration_number)}`,
      `インボイス状態\t${cleanTsvCell(vm.invoice_vm.status_badge.label)} (${cleanTsvCell(vm.invoice_vm.business_type_label)}${vm.invoice_vm.country_label ? ` / ${cleanTsvCell(vm.invoice_vm.country_label)}` : ''})`,
    );
    if (vm.input.reference_date && vm.invoice_vm.reference_date_verdict) {
      lines.push(
        `基準日判定 (${cleanTsvCell(vm.input.reference_date)})\t${cleanTsvCell(vm.invoice_vm.reference_date_verdict.label)}`,
      );
    }
  } else if (vm.invoice_lookup_source === 'unavailable_in_web_api' && vm.invoice_queried_number) {
    lines.push(
      `インボイス登録番号\t${cleanTsvCell(vm.invoice_queried_number)} (web-apiモードのため未照会)`,
    );
  }

  if (vm.findings.length > 0) {
    lines.push(`確認事項\t${cleanTsvCell(vm.findings.join(' / '))}`);
  }

  const asOfParts: string[] = [];
  if (vm.corporate_data_as_of) asOfParts.push(`法人:${vm.corporate_data_as_of}`);
  if (vm.invoice_data_as_of) asOfParts.push(`インボイス:${vm.invoice_data_as_of}`);
  lines.push(
    `データ時点\t${cleanTsvCell(asOfParts.length > 0 ? asOfParts.join(' ') : (vm.data_as_of ?? '不明'))}`,
  );

  if (vm.attribution) {
    lines.push(`出典\t${cleanTsvCell(vm.attribution)}`);
  }
  if (vm.tax_disclaimer) {
    lines.push(`免責事項\t${cleanTsvCell(vm.tax_disclaimer)}`);
  }

  return lines.join('\n');
}

function batchStatusBadge(status: BatchEnrichStatus): GenericPillViewModel {
  switch (status) {
    case 'matched':
      return { label: '特定完了', glyph: '●', className: 'active' };
    case 'ambiguous':
      return { label: '候補複数', glyph: '▲', className: 'excluded' };
    case 'not_found':
      return { label: '該当なし', glyph: '○', className: 'neutral' };
    case 'invalid_input':
      return { label: '入力不備', glyph: '■', className: 'closed' };
  }
}

function normalizeBatchStatus(val: unknown): BatchEnrichStatus {
  if (val === 'matched' || val === 'ambiguous' || val === 'not_found' || val === 'invalid_input') {
    return val;
  }
  return 'not_found';
}

function normalizeBatchConfidence(val: unknown): BatchMatchConfidence {
  if (val === 'exact' || val === 'normalized' || val === 'core_or_address' || val === 'none') {
    return val;
  }
  return 'none';
}

export function buildBatchResultsViewModel(
  raw: BatchEnrichUiOutput | null | undefined,
): BatchResultsViewModel | null {
  if (!raw || !Array.isArray(raw.items)) return null;

  const dataAsOf = nonEmptyOrNull(raw.data_as_of);
  const attribution = extractAttributionText(raw.attribution);

  const rows: BatchResultRowViewModel[] = raw.items.map((item, idx) => {
    const status = normalizeBatchStatus(item.status);
    const indexNum = typeof item.index === 'number' ? item.index : idx;
    const inputName = nonEmptyOrNull(item.input?.name);
    const inputCorpNum = nonEmptyOrNull(item.input?.corporate_number);
    const inputPref = nonEmptyOrNull(item.input?.prefecture);
    const inputAddr = nonEmptyOrNull(item.input?.address_hint);
    const inputLabel = inputName ?? inputCorpNum ?? `#${indexNum + 1}`;
    const hintDisplay = inputAddr ?? (inputPref ? `都道府県コード: ${inputPref}` : null);

    const corpVm = item.corporation
      ? buildCorporateCardViewModel({
          corporation: item.corporation,
          data_as_of: dataAsOf ?? undefined,
          attribution: attribution ?? undefined,
        })
      : null;

    const candidatesVm = buildSearchResultsViewModel({
      results: Array.isArray(item.candidates) ? item.candidates : [],
    }).results;

    const notes = Array.isArray(item.notes)
      ? item.notes.filter((n): n is string => typeof n === 'string' && n.trim() !== '')
      : [];

    return {
      index: indexNum,
      display_number: indexNum + 1,
      input_label: inputLabel,
      input_address_hint: hintDisplay,
      status,
      status_badge: batchStatusBadge(status),
      match_confidence: normalizeBatchConfidence(item.match_confidence),
      corporation: corpVm,
      candidates: candidatesVm,
      notes,
    };
  });

  const matched = rows.filter((r) => r.status === 'matched').length;
  const ambiguous = rows.filter((r) => r.status === 'ambiguous').length;
  const notFound = rows.filter((r) => r.status === 'not_found').length;
  const invalidInput = rows.filter((r) => r.status === 'invalid_input').length;
  const total = rows.length;

  const summaryParts = [
    `全 ${total} 社`,
    `特定完了 ${matched}`,
    `候補複数 ${ambiguous}`,
    `該当なし ${notFound}`,
  ];
  if (invalidInput > 0) {
    summaryParts.push(`入力不備 ${invalidInput}`);
  }

  const hasOutdated = rows.some((r) => r.corporation?.address_may_be_outdated === true);

  return {
    items: rows,
    counts: {
      total,
      matched,
      ambiguous,
      not_found: notFound,
      invalid_input: invalidInput,
    },
    summary_text: summaryParts.join(' ／ '),
    address_warning: hasOutdated ? ADDRESS_OUTDATED_WARNING : null,
    data_as_of: dataAsOf,
    attribution,
    retry_args: buildBatchEnrichArgsFromOutput(raw),
  };
}

/**
 * 法人マスタ一括名寄せ結果を Excel / スプレッドシート / CRM 貼付用の TSV 文字列に変換する。
 */
export function buildBatchEnrichTsv(
  vm: BatchResultsViewModel,
  filter: BatchStatusFilter = 'all',
): string {
  const header = [
    'No.',
    '入力社名・番号',
    '判定',
    '法人番号',
    '公表正式商号',
    'フリガナ',
    '英語商号',
    '法人種別',
    '郵便番号',
    '本店所在地',
    '法人状態',
    '指定年月日',
    '承継先法人番号',
    '備考',
    'データ時点',
  ].join('\t');

  const filtered = vm.items.filter((row) => {
    if (filter === 'matched') return row.status === 'matched';
    if (filter === 'ambiguous') return row.status === 'ambiguous';
    if (filter === 'unmatched') {
      return row.status === 'not_found' || row.status === 'invalid_input';
    }
    return true;
  });

  const lines = [header];
  for (const row of filtered) {
    const c = row.corporation;
    lines.push(
      [
        String(row.display_number),
        cleanTsvCell(row.input_label),
        cleanTsvCell(row.status_badge.label),
        cleanTsvCell(c?.corporate_number ?? ''),
        cleanTsvCell(c?.name ?? ''),
        cleanTsvCell(c?.name_kana ?? ''),
        cleanTsvCell(c?.en_name ?? ''),
        cleanTsvCell(c?.legal_type ?? ''),
        cleanTsvCell(c ? c.post_code_display : ''),
        cleanTsvCell(c?.location ?? ''),
        cleanTsvCell(c?.status_badge.label ?? ''),
        cleanTsvCell(c?.assignment_date ?? ''),
        cleanTsvCell(c?.successor_corporate_number ?? ''),
        cleanTsvCell(row.notes.join(' / ')),
        cleanTsvCell(vm.data_as_of ?? ''),
      ].join('\t'),
    );
  }
  return lines.join('\n');
}
