import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { buildCorporateCardA2ui } from '../../src/a2ui/corporate-card.js';
import { buildCounterpartyCardA2ui } from '../../src/a2ui/counterparty-card.js';
import { buildInvoiceCardA2ui } from '../../src/a2ui/invoice-card.js';
import {
  ADDRESS_OUTDATED_WARNING,
  INDIVIDUAL_PRIVACY_NOTICE,
} from '../../src/a2ui/shared-helpers.js';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_MIME_TYPE,
  A2UI_VERSION,
  STANDARD_BASIC_COMPONENTS,
  type A2uiComponent,
  type A2uiEmbeddedResource,
  type A2uiMessage,
  type UpdateComponentsMessage,
  type UpdateDataModelMessage,
} from '../../src/a2ui/types.js';
import { UAX31_IDENTIFIER_RE, validateA2uiPayload } from '../../src/a2ui/validator.js';
import type { LookupByNumberOutput } from '../../src/tools/lookup-by-number.js';
import type { LookupInvoiceIssuerOutput } from '../../src/tools/lookup-invoice-issuer.js';
import type { VerifyCounterpartyOutput } from '../../src/tools/verify-counterparty.js';

const FIXTURES_DIR = resolve(process.cwd(), 'tests/fixtures/a2ui-v1_0');

function loadFixtureJson(filename: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(FIXTURES_DIR, filename), 'utf8')) as Record<
    string,
    unknown
  >;
}

function createOfficialA2uiAjvValidator() {
  const agentToRenderer = loadFixtureJson('agent_to_renderer.json');
  const agentToRendererList = loadFixtureJson('agent_to_renderer_list.json');
  const commonTypes = loadFixtureJson('common_types.json');
  const basicCatalog = loadFixtureJson('basic_catalog.json');

  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);

  ajv.addSchema(commonTypes);
  ajv.addSchema({
    $id: 'https://a2ui.org/specification/v1_0/catalogs/basic/common_types.json',
    $ref: 'https://a2ui.org/specification/v1_0/common_types.json',
  });
  ajv.addSchema(basicCatalog);
  ajv.addSchema({
    ...basicCatalog,
    $id: 'https://a2ui.org/specification/v1_0/catalog.json',
  });
  ajv.addSchema(agentToRenderer);

  return ajv.compile(agentToRendererList);
}

const validateWithOfficialSchema = createOfficialA2uiAjvValidator();

const ALLOWED_COMPONENT_SET = new Set<string>(STANDARD_BASIC_COMPONENTS);

function assertNoNullOrUndefinedStrings(value: unknown, path = ''): void {
  if (typeof value === 'string') {
    expect(value, `Unexpected literal "null"/"undefined" at ${path}`).not.toBe('null');
    expect(value, `Unexpected literal "undefined" at ${path}`).not.toBe('undefined');
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoNullOrUndefinedStrings(item, `${path}[${idx}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      assertNoNullOrUndefinedStrings(v, `${path}.${k}`);
    }
  }
}

function parseAndValidateResource(
  resource: A2uiEmbeddedResource,
  expectedWorkflow: 'corporate-card' | 'invoice-card' | 'counterparty-card',
  forbiddenSubstringsInUri: string[] = [],
): {
  messages: A2uiMessage[];
  surfaceId: string;
  components: A2uiComponent[];
  dataModel: Record<string, unknown>;
} {
  expect(resource.type).toBe('resource');
  expect(resource.resource.mimeType).toBe(A2UI_MIME_TYPE);
  expect(resource.annotations).toEqual({ audience: ['user'] });
  expect(resource.resource.uri.startsWith(`a2ui://houjin-bangou/${expectedWorkflow}/`)).toBe(true);
  for (const forbidden of forbiddenSubstringsInUri) {
    expect(resource.resource.uri).not.toContain(forbidden);
  }

  const parsed = JSON.parse(resource.resource.text) as unknown;
  const validated = validateA2uiPayload(parsed);
  expect(validated).toHaveLength(3);

  const ajvValid = validateWithOfficialSchema(validated);
  if (!ajvValid) {
    throw new Error(
      `AJV validation failed: ${JSON.stringify(validateWithOfficialSchema.errors, null, 2)}`,
    );
  }
  expect(ajvValid).toBe(true);

  const createMsg = validated[0];
  const updateCompMsg = validated[1] as UpdateComponentsMessage;
  const updateDataMsg = validated[2] as UpdateDataModelMessage;

  if (!createMsg || !('createSurface' in createMsg)) {
    throw new Error('Expected createSurface first');
  }
  expect('updateComponents' in updateCompMsg).toBe(true);
  expect('updateDataModel' in updateDataMsg).toBe(true);
  expect(createMsg.version).toBe(A2UI_VERSION);
  expect(createMsg.createSurface.catalogId).toBe(A2UI_BASIC_CATALOG_ID);

  const surfaceId = createMsg.createSurface.surfaceId;
  expect(resource.resource.uri).toBe(`a2ui://houjin-bangou/${expectedWorkflow}/${surfaceId}`);
  expect(surfaceId).not.toContain('-');
  expect(UAX31_IDENTIFIER_RE.test(surfaceId)).toBe(true);
  for (const forbidden of forbiddenSubstringsInUri) {
    expect(surfaceId).not.toContain(forbidden);
  }

  const components = updateCompMsg.updateComponents.components;
  const byId = new Map<string, A2uiComponent>();
  for (const comp of components) {
    expect(ALLOWED_COMPONENT_SET.has(comp.component)).toBe(true);
    expect(UAX31_IDENTIFIER_RE.test(comp.id)).toBe(true);
    expect(comp.id).not.toContain('-');
    byId.set(comp.id, comp);
  }
  for (const comp of components) {
    if (comp.component === 'Button') {
      const childComp = byId.get(comp.child);
      expect(childComp?.component).toBe('Text');
    }
  }

  const dataModel = updateDataMsg.updateDataModel.value as Record<string, unknown>;
  assertNoNullOrUndefinedStrings(dataModel, 'dataModel');
  assertNoNullOrUndefinedStrings(components, 'components');

  return { messages: validated, surfaceId, components, dataModel };
}

function makeBaseCorp(
  overrides: Partial<LookupByNumberOutput['corporation']> = {},
): LookupByNumberOutput['corporation'] {
  return {
    corporate_number: '9340001026142',
    name: 'スグクル株式会社',
    name_kana: 'スグクル',
    en_name: 'SUGUKURU Inc.',
    en_address: '1-2-32 Kokubuchuo, Kirishima-shi, Kagoshima',
    legal_type: '株式会社',
    location: '鹿児島県霧島市国分中央1-2-32',
    post_code: '8994332',
    assignment_date: '2015-10-05',
    update_date: '2025-12-01',
    change_date: '2025-11-15',
    process_code: '12',
    process_label: '国内所在地の変更',
    status: 'active',
    close_date: null,
    close_cause: null,
    successor_corporate_number: null,
    address_may_be_outdated: false,
    ...overrides,
  };
}

describe('buildCorporateCardA2ui', () => {
  it('builds valid A2UI for an active corporation with all optional fields and action buttons', () => {
    const output: LookupByNumberOutput = {
      corporation: makeBaseCorp(),
      data_as_of: '2026-03-31',
      attribution: '国税庁法人番号システムWeb-API',
    };

    const res = buildCorporateCardA2ui(output);
    const { components, dataModel } = parseAndValidateResource(res, 'corporate-card', [
      '9340001026142',
      'スグクル',
    ]);

    const corp = dataModel['corporation'] as Record<string, unknown>;
    expect(corp['status_icon']).toBe('check');
    expect(corp['status_label']).toBe('登記中 (active)');
    expect(corp['post_code_display']).toBe('899-4332');

    const actions = dataModel['actions'] as Record<string, unknown>;
    expect(actions['derived_t_number']).toBe('T9340001026142');
    expect(actions['similar_search_name']).toBe('スグクル');
    expect(String(actions['nta_history_url'])).toContain('selHouzinNo=9340001026142');

    const ids = new Set(components.map((c) => c.id));
    expect(ids.has('en_name_text')).toBe(true);
    expect(ids.has('fact_en_address')).toBe(true);
    expect(ids.has('action_invoice_btn')).toBe(true);
    expect(ids.has('action_similar_btn')).toBe(true);
    expect(ids.has('action_history_btn')).toBe(true);
    expect(ids.has('closure_column')).toBe(false);
    expect(ids.has('address_outdated_row')).toBe(false);
  });

  it('includes closure banner and successor drill-down button for closed corporation with successor', () => {
    const output: LookupByNumberOutput = {
      corporation: makeBaseCorp({
        status: 'closed',
        close_date: '2024-04-01',
        close_cause: '合併による解散',
        successor_corporate_number: '1010001008844',
      }),
      data_as_of: '2026-03-31',
      attribution: '国税庁法人番号システムWeb-API',
    };

    const res = buildCorporateCardA2ui(output, { surfaceId: 'corp_card_closed_test' });
    const { components, dataModel, surfaceId } = parseAndValidateResource(res, 'corporate-card');
    expect(surfaceId).toBe('corp_card_closed_test');

    const corp = dataModel['corporation'] as Record<string, unknown>;
    expect(corp['status_icon']).toBe('warning');
    expect(corp['close_date_display']).toBe('2024-04-01');
    expect(corp['close_cause_display']).toBe('合併による解散');

    const succBtn = components.find((c) => c.id === 'inspect_successor_btn');
    expect(succBtn).toBeDefined();
    expect(succBtn?.component).toBe('Button');
  });

  it('includes address_may_be_outdated banner and tolerates nullable and empty-string fields', () => {
    const output: LookupByNumberOutput = {
      corporation: makeBaseCorp({
        name_kana: '',
        en_name: '',
        en_address: null,
        location: '',
        post_code: '',
        assignment_date: null,
        change_date: null,
        process_label: '',
        status: 'closed',
        close_date: null,
        close_cause: '',
        successor_corporate_number: '',
        address_may_be_outdated: true,
      }),
      data_as_of: '2026-03-31',
      attribution: '国税庁法人番号公表サイト',
    };

    const res = buildCorporateCardA2ui(output);
    const { components, dataModel } = parseAndValidateResource(res, 'corporate-card');

    const corp = dataModel['corporation'] as Record<string, unknown>;
    expect(corp['name_kana_display']).toBe('未登録');
    expect(corp['location_display']).toBe('未登録');
    expect(corp['post_code_display']).toBe('未登録');
    expect(corp['assignment_date_display']).toBe('未登録');
    expect(corp['change_date_display']).toBe('未登録');
    expect(corp['process_label_display']).toBe('未登録');
    expect(corp['en_name']).toBeNull();
    expect(corp['en_address']).toBeNull();
    expect(corp['successor_corporate_number']).toBeNull();
    expect(corp['address_warning']).toBe(ADDRESS_OUTDATED_WARNING);

    const ids = new Set(components.map((c) => c.id));
    expect(ids.has('address_outdated_row')).toBe(true);
    expect(ids.has('en_name_text')).toBe(false);
    expect(ids.has('fact_en_address')).toBe(false);
    expect(ids.has('inspect_successor_btn')).toBe(false);
  });

  it('generates distinct surfaceIds across successive calls', () => {
    const output: LookupByNumberOutput = {
      corporation: makeBaseCorp(),
      data_as_of: '2026-03-31',
      attribution: '国税庁',
    };
    const r1 = buildCorporateCardA2ui(output);
    const r2 = buildCorporateCardA2ui(output);
    expect(r1.resource.uri).not.toBe(r2.resource.uri);
  });
});

describe('buildInvoiceCardA2ui', () => {
  it('builds valid A2UI for a registered domestic corporation with corporate drill-down', () => {
    const output: LookupInvoiceIssuerOutput = {
      registration_number: 'T9340001026142',
      status: 'registered',
      business_type: 'corporation',
      country: 'domestic',
      registration_date: '2023-10-01',
      cancellation_date: null,
      expiration_date: null,
      periods: [
        {
          registration_date: '2023-10-01',
          cancellation_date: null,
          expiration_date: null,
        },
      ],
      corporate_name: 'スグクル株式会社',
      location: '鹿児島県霧島市国分中央1-2-32',
      was_registered_on_reference_date: true,
      data_as_of: '2026-03-31',
      attribution: '国税庁インボイス制度適格請求書発行事業者公表サイト',
      tax_disclaimer: '本ツールは公表事実のみを提供します。',
    };

    const res = buildInvoiceCardA2ui(output, { referenceDate: '2026-03-01' });
    const { components, dataModel } = parseAndValidateResource(res, 'invoice-card', [
      'T9340001026142',
      '9340001026142',
      'スグクル',
    ]);

    const inv = dataModel['invoice'] as Record<string, unknown>;
    expect(inv['status_icon']).toBe('check');
    expect(inv['country_label']).toBe('国内事業者');
    expect(inv['derived_corporate_number']).toBe('9340001026142');
    expect(inv['reference_date_future_notice']).toBeNull();

    const ids = new Set(components.map((c) => c.id));
    expect(ids.has('verdict_row')).toBe(true);
    expect(ids.has('future_warning_row')).toBe(false);
    expect(ids.has('drill_corp_btn')).toBe(true);
    expect(ids.has('fact_registration_date')).toBe(true);
    expect(ids.has('fact_cancellation_date')).toBe(false);
    expect(ids.has('fact_expiration_date')).toBe(false);
  });

  it('handles cancelled, expired, and multi-period re-registration with future referenceDate warning', () => {
    const cancelledOutput: LookupInvoiceIssuerOutput = {
      registration_number: 'T1010001008844',
      status: 'cancelled',
      business_type: 'corporation',
      country: 'domestic',
      registration_date: '2023-10-01',
      cancellation_date: '2025-03-31',
      expiration_date: null,
      periods: [
        {
          registration_date: '2023-10-01',
          cancellation_date: '2024-06-30',
          expiration_date: null,
        },
        {
          registration_date: '2024-09-01',
          cancellation_date: '2025-03-31',
          expiration_date: null,
        },
      ],
      corporate_name: 'サンプル商事株式会社',
      location: '東京都千代田区1-1',
      was_registered_on_reference_date: false,
      data_as_of: '2026-03-31',
      attribution: '国税庁',
      tax_disclaimer: '免責',
    };

    const cancelledRes = buildInvoiceCardA2ui(cancelledOutput, { referenceDate: '2026-05-01' });
    const cancelledParsed = parseAndValidateResource(cancelledRes, 'invoice-card');
    const cInv = cancelledParsed.dataModel['invoice'] as Record<string, unknown>;
    expect(cInv['status_icon']).toBe('error');
    expect(cInv['verdict_icon']).toBe('error');
    expect(String(cInv['reference_date_future_notice'])).toContain('2026-05-01');
    expect(cancelledParsed.dataModel['periods']).toEqual([
      { range_label: '2023-10-01 〜 2024-06-30（取消）' },
      { range_label: '2024-09-01 〜 2025-03-31（取消）' },
    ]);
    const cIds = new Set(cancelledParsed.components.map((c) => c.id));
    expect(cIds.has('future_warning_row')).toBe(true);
    expect(cIds.has('fact_cancellation_date')).toBe(true);
    expect(cIds.has('periods_list')).toBe(true);

    const expiredOutput: LookupInvoiceIssuerOutput = {
      ...cancelledOutput,
      status: 'expired',
      cancellation_date: null,
      expiration_date: '2025-12-31',
      periods: [
        {
          registration_date: '2023-10-01',
          cancellation_date: null,
          expiration_date: '2025-12-31',
        },
      ],
    };
    const expiredRes = buildInvoiceCardA2ui(expiredOutput);
    const expiredParsed = parseAndValidateResource(expiredRes, 'invoice-card');
    expect((expiredParsed.dataModel['invoice'] as Record<string, unknown>)['status_icon']).toBe(
      'warning',
    );
    expect(expiredParsed.components.some((c) => c.id === 'fact_expiration_date')).toBe(true);
  });

  it('strictly enforces privacy gate for individual and unknown non-not_found records', () => {
    const individualOutput: LookupInvoiceIssuerOutput = {
      registration_number: 'T3810123456789',
      status: 'registered',
      business_type: 'individual',
      country: null,
      registration_date: '2023-10-01',
      cancellation_date: null,
      expiration_date: null,
      periods: [
        {
          registration_date: '2023-10-01',
          cancellation_date: null,
          expiration_date: null,
        },
      ],
      // Even if someone passes leaked PII into builder input, the gate must scrub it
      corporate_name: '山田 太郎（秘密屋号）',
      location: '東京都新宿区秘密町1-2-3',
      was_registered_on_reference_date: null,
      data_as_of: '2026-03-31',
      attribution: '国税庁',
      tax_disclaimer: '免責',
    };

    const res = buildInvoiceCardA2ui(individualOutput);
    expect(res.resource.text).not.toContain('山田 太郎');
    expect(res.resource.text).not.toContain('秘密町');
    const { components, dataModel } = parseAndValidateResource(res, 'invoice-card', [
      'T3810123456789',
      '山田',
    ]);
    const inv = dataModel['invoice'] as Record<string, unknown>;
    expect(inv['corporate_name']).toBeNull();
    expect(inv['location_display']).toBeNull();
    expect(inv['country_label']).toBeNull();
    expect(inv['privacy_notice']).toBe(INDIVIDUAL_PRIVACY_NOTICE);
    expect(inv['derived_corporate_number']).toBeNull();

    const ids = new Set(components.map((c) => c.id));
    expect(ids.has('privacy_notice_row')).toBe(true);
    expect(ids.has('fact_corporate_name')).toBe(false);
    expect(ids.has('fact_location')).toBe(false);
    expect(ids.has('fact_country')).toBe(false);
    expect(ids.has('drill_corp_btn')).toBe(false);

    const unknownOutput: LookupInvoiceIssuerOutput = {
      ...individualOutput,
      business_type: 'unknown',
      country: 'domestic',
    };
    const unknownRes = buildInvoiceCardA2ui(unknownOutput);
    expect(unknownRes.resource.text).not.toContain('山田 太郎');
    expect(unknownRes.resource.text).not.toContain('秘密町');
    const unknownParsed = parseAndValidateResource(unknownRes, 'invoice-card');
    const uInv = unknownParsed.dataModel['invoice'] as Record<string, unknown>;
    expect(uInv['corporate_name']).toBeNull();
    expect(uInv['location_display']).toBeNull();
    expect(uInv['country_label']).toBeNull();
  });

  it('handles not_found, other entity without location, and specified_foreign', () => {
    const notFoundOutput: LookupInvoiceIssuerOutput = {
      registration_number: 'T9999999999999',
      status: 'not_found',
      business_type: 'unknown',
      country: null,
      registration_date: null,
      cancellation_date: null,
      expiration_date: null,
      periods: [],
      corporate_name: null,
      location: null,
      was_registered_on_reference_date: null,
      data_as_of: '2026-03-31',
      attribution: '国税庁',
      tax_disclaimer: '免責',
    };
    const nfRes = buildInvoiceCardA2ui(notFoundOutput);
    const nfParsed = parseAndValidateResource(nfRes, 'invoice-card');
    const nfIds = new Set(nfParsed.components.map((c) => c.id));
    expect(nfIds.has('not_found_row')).toBe(true);
    expect(nfIds.has('periods_list')).toBe(false);
    expect(nfIds.has('drill_corp_btn')).toBe(false);

    const otherForeignOutput: LookupInvoiceIssuerOutput = {
      registration_number: 'T5700150001234',
      status: 'registered',
      business_type: 'other',
      country: 'specified_foreign',
      registration_date: '2023-10-01',
      cancellation_date: null,
      expiration_date: null,
      periods: [
        { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
      ],
      corporate_name: 'Global Association',
      location: null,
      was_registered_on_reference_date: null,
      data_as_of: '2026-03-31',
      attribution: '国税庁',
      tax_disclaimer: '免責',
    };
    const ofRes = buildInvoiceCardA2ui(otherForeignOutput);
    const ofParsed = parseAndValidateResource(ofRes, 'invoice-card');
    const ofInv = ofParsed.dataModel['invoice'] as Record<string, unknown>;
    expect(ofInv['location_display']).toBe('公表なし');
    expect(ofInv['country_label']).toBe('特定国外事業者');
    expect(ofParsed.components.some((c) => c.id === 'drill_corp_btn')).toBe(false);
  });
});

function makeBaseCounterparty(
  overrides: Partial<VerifyCounterpartyOutput> = {},
): VerifyCounterpartyOutput {
  return {
    overall_status: 'verified',
    corporate_resolution: 'resolved',
    input: {
      name: 'スグクル株式会社',
      address: '鹿児島県霧島市国分中央1-2-32',
      corporate_number: '9340001026142',
      registration_number: 'T9340001026142',
      reference_date: '2026-03-01',
    },
    corporation: makeBaseCorp(),
    successor_corporation: null,
    predecessor_corporation: null,
    candidates: [],
    invoice: {
      lookup_source: 'explicit',
      queried_registration_number: 'T9340001026142',
      status: 'registered',
      business_type: 'corporation',
      country: 'domestic',
      registration_date: '2023-10-01',
      cancellation_date: null,
      expiration_date: null,
      periods: [
        { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
      ],
      corporate_name: 'スグクル株式会社',
      location: '鹿児島県霧島市国分中央1-2-32',
      was_registered_on_reference_date: true,
    },
    name_match: {
      status: 'exact',
      input_value: 'スグクル株式会社',
      official_value: 'スグクル株式会社',
      differences: [],
    },
    address_match: {
      status: 'exact',
      input_value: '鹿児島県霧島市国分中央1-2-32',
      official_value: '鹿児島県霧島市国分中央1-2-32',
      differences: [],
    },
    findings: [],
    reference_date_after_data_as_of: false,
    corporate_data_as_of: '2026-03-31',
    invoice_data_as_of: '2026-03-31',
    data_as_of: '2026-03-31',
    attribution: '国税庁公表データ',
    tax_disclaimer: '免責事項',
    ...overrides,
  };
}

describe('buildCounterpartyCardA2ui', () => {
  it('builds valid A2UI for verified counterparty with full corporate, match, and invoice sections', () => {
    const output = makeBaseCounterparty();
    const res = buildCounterpartyCardA2ui(output);
    const { components, dataModel } = parseAndValidateResource(res, 'counterparty-card', [
      '9340001026142',
      'T9340001026142',
      'スグクル',
    ]);

    const summary = dataModel['summary'] as Record<string, unknown>;
    expect(summary['overall_icon']).toBe('check');
    expect(summary['heading']).toBe('スグクル株式会社');

    const ids = new Set(components.map((c) => c.id));
    expect(ids.has('field_match_column')).toBe(true);
    expect(ids.has('corp_info_column')).toBe(true);
    expect(ids.has('invoice_column')).toBe(true);
    expect(ids.has('corp_history_btn')).toBe(true);
    expect(ids.has('privacy_notice_row')).toBe(false);
    expect(ids.has('future_notice_row')).toBe(false);
    expect(ids.has('lineage_column')).toBe(false);
    expect(ids.has('candidates_list')).toBe(false);
  });

  it('handles discrepancy_detected with closed corporation, successor_corporation, outdated address, and future reference date', () => {
    const output = makeBaseCounterparty({
      overall_status: 'discrepancy_detected',
      corporation: makeBaseCorp({
        status: 'closed',
        close_date: '2025-01-31',
        close_cause: '合併による解散',
        successor_corporate_number: '1010001008844',
        address_may_be_outdated: true,
      }),
      successor_corporation: makeBaseCorp({
        corporate_number: '1010001008844',
        name: '承継株式会社',
        status: 'active',
      }),
      findings: ['法人は閉鎖されています', '基準日はデータ時点より後です'],
      reference_date_after_data_as_of: true,
    });

    const res = buildCounterpartyCardA2ui(output);
    const { components, dataModel } = parseAndValidateResource(res, 'counterparty-card');

    const summary = dataModel['summary'] as Record<string, unknown>;
    expect(summary['overall_icon']).toBe('error');
    expect(summary['reference_date_after_data_as_of']).toBe(true);

    const ids = new Set(components.map((c) => c.id));
    expect(ids.has('future_notice_row')).toBe(true);
    expect(ids.has('findings_list')).toBe(true);
    expect(ids.has('corp_address_warning_row')).toBe(true);
    expect(ids.has('corp_closure_text')).toBe(true);
    expect(ids.has('lineage_column')).toBe(true);
    expect(ids.has('inspect_successor_btn')).toBe(true);
  });

  it('handles fallback successor_corporate_number when successor_corporation is null, plus predecessor_corporation', () => {
    const output = makeBaseCounterparty({
      overall_status: 'attention_required',
      corporation: makeBaseCorp({
        status: 'closed',
        close_date: '2025-01-31',
        close_cause: '合併による解散',
        successor_corporate_number: '1010001008844',
      }),
      successor_corporation: null,
      predecessor_corporation: makeBaseCorp({
        corporate_number: '2010001009999',
        name: '旧法人株式会社',
        status: 'closed',
        close_date: '2024-03-31',
      }),
      name_match: {
        status: 'predecessor_match',
        input_value: '旧法人株式会社',
        official_value: 'スグクル株式会社',
        differences: ['旧法人商号と一致'],
      },
      invoice: {
        lookup_source: 'unavailable_in_web_api',
        queried_registration_number: 'T9340001026142',
        status: 'unavailable',
        business_type: 'unknown',
        country: null,
        registration_date: null,
        cancellation_date: null,
        expiration_date: null,
        periods: [],
        corporate_name: null,
        location: null,
        was_registered_on_reference_date: null,
      },
    });

    const res = buildCounterpartyCardA2ui(output);
    const { components } = parseAndValidateResource(res, 'counterparty-card');
    const ids = new Set(components.map((c) => c.id));
    expect(ids.has('inspect_successor_num_btn')).toBe(true);
    expect(ids.has('inspect_successor_btn')).toBe(false);
    expect(ids.has('inspect_predecessor_btn')).toBe(true);
    expect(ids.has('invoice_unavailable_text')).toBe(true);
  });

  it('handles ambiguous candidates list with candidate_drill_btn', () => {
    const output = makeBaseCounterparty({
      overall_status: 'ambiguous',
      corporate_resolution: 'ambiguous',
      corporation: null,
      candidates: [
        {
          corporate_number: '1111111111111',
          name: '候補A株式会社',
          en_name: null,
          legal_type: '株式会社',
          location: '東京都港区1-1-1',
          update_date: '2026-01-01',
          status: 'active',
        },
        {
          corporate_number: '2222222222222',
          name: '候補B株式会社',
          en_name: null,
          legal_type: '株式会社',
          location: '大阪府大阪市2-2-2',
          update_date: '2026-01-01',
          status: 'closed',
        },
      ],
      name_match: {
        status: 'not_applicable',
        input_value: null,
        official_value: null,
        differences: [],
      },
      address_match: {
        status: 'not_applicable',
        input_value: null,
        official_value: null,
        differences: [],
      },
      invoice: {
        lookup_source: 'not_performed',
        queried_registration_number: null,
        status: 'unavailable',
        business_type: 'unknown',
        country: null,
        registration_date: null,
        cancellation_date: null,
        expiration_date: null,
        periods: [],
        corporate_name: null,
        location: null,
        was_registered_on_reference_date: null,
      },
    });

    const res = buildCounterpartyCardA2ui(output);
    const { components, dataModel } = parseAndValidateResource(res, 'counterparty-card');
    expect((dataModel['candidates'] as unknown[]).length).toBe(2);
    const ids = new Set(components.map((c) => c.id));
    expect(ids.has('candidates_list')).toBe(true);
    expect(ids.has('candidate_drill_btn')).toBe(true);
    expect(ids.has('field_match_column')).toBe(false);
    expect(ids.has('invoice_column')).toBe(false);
  });

  it('omits field_match_column when not_found and both matches are not_provided with corporation === null', () => {
    const output = makeBaseCounterparty({
      overall_status: 'not_found',
      corporate_resolution: 'not_found',
      corporation: null,
      name_match: {
        status: 'not_provided',
        input_value: null,
        official_value: null,
        differences: [],
      },
      address_match: {
        status: 'not_provided',
        input_value: null,
        official_value: null,
        differences: [],
      },
      invoice: {
        lookup_source: 'explicit',
        queried_registration_number: 'T9999999999999',
        status: 'not_found',
        business_type: 'unknown',
        country: null,
        registration_date: null,
        cancellation_date: null,
        expiration_date: null,
        periods: [],
        corporate_name: null,
        location: null,
        was_registered_on_reference_date: null,
      },
    });

    const res = buildCounterpartyCardA2ui(output);
    const { components, dataModel } = parseAndValidateResource(res, 'counterparty-card');
    expect((dataModel['summary'] as Record<string, unknown>)['overall_icon']).toBe('info');
    expect(components.some((c) => c.id === 'field_match_column')).toBe(false);
  });

  it('strictly masks all PII for individual and unknown+not_applicable counterparties', () => {
    const individualOutput = makeBaseCounterparty({
      overall_status: 'verified',
      corporate_resolution: 'not_applicable',
      input: {
        name: '佐藤 花子',
        address: '東京都世田谷区秘密1-1-1',
        corporate_number: null,
        registration_number: 'T3810123456789',
        reference_date: null,
      },
      corporation: makeBaseCorp({ name: '漏洩防止法人', location: '秘密住所' }),
      invoice: {
        lookup_source: 'explicit',
        queried_registration_number: 'T3810123456789',
        status: 'registered',
        business_type: 'individual',
        country: 'domestic',
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
        ],
        corporate_name: '佐藤 花子商店',
        location: '東京都世田谷区秘密1-1-1',
        was_registered_on_reference_date: null,
      },
      name_match: {
        status: 'exact',
        input_value: '佐藤 花子',
        official_value: '佐藤 花子商店',
        differences: [],
      },
      address_match: {
        status: 'exact',
        input_value: '東京都世田谷区秘密1-1-1',
        official_value: '東京都世田谷区秘密1-1-1',
        differences: [],
      },
      findings: ['個人事業者のため、氏名・住所は表示しません'],
    });

    const res = buildCounterpartyCardA2ui(individualOutput);
    for (const secret of ['佐藤 花子', '秘密1-1-1', '漏洩防止法人', '秘密住所']) {
      expect(res.resource.text).not.toContain(secret);
    }
    const { components, dataModel } = parseAndValidateResource(res, 'counterparty-card', [
      'T3810123456789',
      '佐藤',
    ]);
    const inp = dataModel['input'] as Record<string, unknown>;
    expect(inp['name']).toBeNull();
    expect(inp['address']).toBeNull();
    expect(dataModel['corporation']).toBeNull();
    const inv = dataModel['invoice'] as Record<string, unknown>;
    expect(inv['corporate_name']).toBeNull();
    expect(inv['location_display']).toBeNull();
    expect(inv['country_label']).toBeNull();

    const ids = new Set(components.map((c) => c.id));
    expect(ids.has('privacy_notice_row')).toBe(true);
    expect(ids.has('field_match_column')).toBe(false);
    expect(ids.has('corp_info_column')).toBe(false);
    expect(ids.has('invoice_corp_name_text')).toBe(false);
    expect(ids.has('invoice_location_text')).toBe(false);
    expect(ids.has('invoice_country_text')).toBe(false);
  });

  it('handles foreign non-corporate-number entity resolved via invoice only', () => {
    const foreignOutput = makeBaseCounterparty({
      overall_status: 'verified',
      corporate_resolution: 'not_applicable',
      input: {
        name: 'Global Cloud Corp.',
        address: 'Singapore',
        corporate_number: null,
        registration_number: 'T5700150009999',
        reference_date: null,
      },
      corporation: null,
      invoice: {
        lookup_source: 'explicit',
        queried_registration_number: 'T5700150009999',
        status: 'registered',
        business_type: 'corporation',
        country: 'specified_foreign',
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
        ],
        corporate_name: 'Global Cloud Corp.',
        location: 'Singapore',
        was_registered_on_reference_date: null,
      },
      name_match: {
        status: 'exact',
        input_value: 'Global Cloud Corp.',
        official_value: 'Global Cloud Corp.',
        differences: [],
      },
      address_match: {
        status: 'exact',
        input_value: 'Singapore',
        official_value: 'Singapore',
        differences: [],
      },
    });

    const res = buildCounterpartyCardA2ui(foreignOutput);
    const { components, dataModel } = parseAndValidateResource(res, 'counterparty-card', [
      'Global',
      'T5700150009999',
    ]);
    const inv = dataModel['invoice'] as Record<string, unknown>;
    expect(inv['corporate_name']).toBe('Global Cloud Corp.');
    expect(inv['location_display']).toBe('Singapore');
    expect(inv['country_label']).toBe('特定国外事業者');

    const ids = new Set(components.map((c) => c.id));
    expect(ids.has('field_match_column')).toBe(true);
    expect(ids.has('corp_info_column')).toBe(false);
    expect(ids.has('invoice_corp_name_text')).toBe(true);
    expect(ids.has('invoice_location_text')).toBe(true);
    expect(ids.has('invoice_country_text')).toBe(true);
  });
});
