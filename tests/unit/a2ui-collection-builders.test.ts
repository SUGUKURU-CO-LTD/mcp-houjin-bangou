import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { buildBatchResultsA2ui } from '../../src/a2ui/batch-results.js';
import { buildSearchResultsA2ui } from '../../src/a2ui/search-results.js';
import { ADDRESS_OUTDATED_WARNING } from '../../src/a2ui/shared-helpers.js';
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
import { encodeNameSearchCursor } from '../../src/lib/pagination.js';
import { NTA_CORPORATE_WEB_API_ATTRIBUTION } from '../../src/lib/tool-response.js';
import type { EnrichCorporateBatchOutput } from '../../src/tools/enrich-corporate-batch.js';
import type { SearchByNameOutput } from '../../src/tools/search-by-name.js';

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

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value !== null && typeof value === 'object') {
    for (const val of Object.values(value as Record<string, unknown>)) {
      collectStrings(val, out);
    }
  }
  return out;
}

function parseAndValidateResource(
  res: A2uiEmbeddedResource,
  expectedWorkflow: 'search-results' | 'batch-results',
): {
  messages: A2uiMessage[];
  components: A2uiComponent[];
  byId: Map<string, A2uiComponent>;
  dataModel: Record<string, unknown>;
  surfaceId: string;
} {
  expect(res.type).toBe('resource');
  expect(res.resource.mimeType).toBe(A2UI_MIME_TYPE);
  expect(res.annotations).toEqual({ audience: ['user'] });
  expect(res.resource.uri).toMatch(
    new RegExp(`^a2ui://houjin-bangou/${expectedWorkflow}/[^/?#\\s]+$`),
  );

  const messages = JSON.parse(res.resource.text) as A2uiMessage[];
  const validated = validateA2uiPayload(messages);
  expect(validated).toHaveLength(3);

  const ajvOk = validateWithOfficialSchema(messages);
  if (!ajvOk) {
    throw new Error(
      `AJV validation failed: ${JSON.stringify(validateWithOfficialSchema.errors, null, 2)}`,
    );
  }
  expect(ajvOk).toBe(true);

  const createMsg = messages[0];
  const updateCompMsg = messages[1] as UpdateComponentsMessage;
  const updateDataMsg = messages[2] as UpdateDataModelMessage;

  if (!createMsg || !('createSurface' in createMsg)) {
    throw new Error('Expected createSurface message');
  }
  expect(createMsg.version).toBe(A2UI_VERSION);
  expect(createMsg.createSurface.catalogId).toBe(A2UI_BASIC_CATALOG_ID);

  const surfaceId = createMsg.createSurface.surfaceId;
  expect(res.resource.uri).toBe(`a2ui://houjin-bangou/${expectedWorkflow}/${surfaceId}`);

  const components = updateCompMsg.updateComponents.components;
  const byId = new Map<string, A2uiComponent>();
  const basicSet = new Set<string>(STANDARD_BASIC_COMPONENTS);

  for (const comp of components) {
    expect(basicSet.has(comp.component)).toBe(true);
    expect(UAX31_IDENTIFIER_RE.test(comp.id)).toBe(true);
    expect(comp.id).not.toContain('-');
    expect(comp['@catalogId']).toBeUndefined();
    byId.set(comp.id, comp);

    if (comp.component === 'Button') {
      expect(UAX31_IDENTIFIER_RE.test(comp.child)).toBe(true);
      const childComp = components.find((c) => c.id === comp.child);
      expect(childComp?.component).toBe('Text');
    }
  }

  const dataModel = updateDataMsg.updateDataModel.value as Record<string, unknown>;
  for (const str of collectStrings([components, dataModel])) {
    expect(str).not.toMatch(/\bnull\b/);
    expect(str).not.toMatch(/\bundefined\b/);
  }

  return { messages, components, byId, dataModel, surfaceId };
}

function collectSubtreeIds(
  rootId: string,
  byId: Map<string, A2uiComponent>,
  visited = new Set<string>(),
): Set<string> {
  if (visited.has(rootId)) return visited;
  visited.add(rootId);
  const comp = byId.get(rootId);
  if (!comp) return visited;
  if (comp.component === 'Row' || comp.component === 'Column' || comp.component === 'List') {
    if (Array.isArray(comp.children)) {
      for (const cid of comp.children) collectSubtreeIds(cid, byId, visited);
    } else {
      collectSubtreeIds(comp.children.componentId, byId, visited);
    }
  } else if (comp.component === 'Card' || comp.component === 'Button') {
    collectSubtreeIds(comp.child, byId, visited);
  }
  return visited;
}

describe('buildSearchResultsA2ui', () => {
  it('renders populated results with List template (@index offset 1), full pagination context, and outdated warning', () => {
    const cursor = encodeNameSearchCursor({
      offset: 2,
      data_as_of: '2026-10-30',
      queryKey: 'スグクル|46',
    });

    const output: SearchByNameOutput = {
      results: [
        {
          corporate_number: '9340001026142',
          name: 'スグクル株式会社',
          en_name: 'SUGUKURU Inc.',
          legal_type: '株式会社',
          location: '鹿児島県霧島市国分中央三丁目',
          update_date: '2026-10-01',
          status: 'active',
          address_may_be_outdated: true,
        },
        {
          corporate_number: '1234567890123',
          name: '旧スグクル有限会社',
          en_name: null,
          legal_type: '特例有限会社',
          location: '',
          update_date: '2025-05-01',
          status: 'closed',
          address_may_be_outdated: false,
        },
      ],
      total_count: 15,
      next_cursor: cursor,
      data_as_of: '2026-10-30',
      attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
    };

    const res = buildSearchResultsA2ui(output, {
      surfaceId: 'search_results_fixed_1',
      queryContext: { name: 'スグクル', prefecture: '46', limit: 2 },
    });

    const { byId, dataModel, surfaceId } = parseAndValidateResource(res, 'search-results');
    expect(surfaceId).toBe('search_results_fixed_1');

    const summary = dataModel['summary'] as Record<string, unknown>;
    expect(summary['count_text']).toBe('全 15 件中 2 件を表示');
    expect(summary['address_warning']).toBe(ADDRESS_OUTDATED_WARNING);
    expect(summary['has_next_page']).toBe(true);
    expect(summary['next_cursor']).toBe(cursor);
    expect(summary['next_name']).toBe('スグクル');
    expect(summary['next_prefecture']).toBe('46');
    expect(summary['next_limit']).toBe(2);

    const rows = dataModel['results'] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]?.['en_name_display']).toBe('英語表記: SUGUKURU Inc.');
    expect(rows[0]?.['status_label']).toBe('登記中 (active)');
    expect(rows[1]?.['en_name_display']).toBe('英語表記: なし');
    expect(rows[1]?.['location_display']).toBe('所在地未登録');
    expect(rows[1]?.['status_label']).toBe('閉鎖 (closed)');

    expect(byId.get('address_warning_row')).toBeDefined();
    expect(byId.get('empty_notice_row')).toBeUndefined();

    const listComp = byId.get('results_list');
    expect(listComp?.component).toBe('List');
    if (listComp?.component === 'List') {
      expect(listComp.children).toEqual({ componentId: 'result_card', path: '/results' });
    }

    const titleComp = byId.get('result_title_text');
    expect(titleComp?.component).toBe('Text');
    if (titleComp?.component === 'Text') {
      expect(titleComp.text).toEqual({
        '@call': 'formatString',
        args: { value: '#${@index(offset: 1)} ${name}' },
      });
    }

    const detailBtn = byId.get('result_detail_btn');
    expect(detailBtn?.component).toBe('Button');
    if (detailBtn?.component === 'Button') {
      expect(detailBtn.child).toBe('result_detail_btn_text');
      expect(detailBtn.action).toEqual({
        event: {
          name: 'lookup_corporate_by_number',
          context: { corporate_number: { '@path': 'corporate_number' } },
        },
      });
    }

    const nextBtn = byId.get('next_page_btn');
    expect(nextBtn?.component).toBe('Button');
    if (nextBtn?.component === 'Button') {
      expect(nextBtn.child).toBe('next_page_btn_text');
      expect(nextBtn.action).toEqual({
        event: {
          name: 'search_corporate_by_name_next',
          context: {
            name: { '@path': '/summary/next_name' },
            prefecture: { '@path': '/summary/next_prefecture' },
            limit: { '@path': '/summary/next_limit' },
            cursor: { '@path': '/summary/next_cursor' },
          },
        },
      });
    }
  });

  it('handles total_count: null and recovers queryContext from cursor when omitted', () => {
    const cursor = encodeNameSearchCursor({
      offset: 1,
      data_as_of: '2026-10-30',
      queryKey: 'テスト商事|13',
    });

    const output: SearchByNameOutput = {
      results: [
        {
          corporate_number: '9340001026142',
          name: 'テスト商事株式会社',
          en_name: '',
          legal_type: '株式会社',
          location: '東京都千代田区',
          update_date: '2026-10-01',
          status: 'active',
        },
      ],
      total_count: null,
      next_cursor: cursor,
      data_as_of: '2026-10-30',
      attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
    };

    const res = buildSearchResultsA2ui(output);
    const { byId, dataModel, surfaceId } = parseAndValidateResource(res, 'search-results');

    expect(surfaceId).not.toContain('テスト商事');
    expect(res.resource.uri).not.toContain('テスト商事');

    const summary = dataModel['summary'] as Record<string, unknown>;
    expect(summary['count_text']).toBe('1 件を表示');
    expect(summary['address_warning']).toBeNull();
    expect(summary['next_name']).toBe('テスト商事');
    expect(summary['next_prefecture']).toBe('13');
    expect(summary['next_limit']).toBe(1);

    expect(byId.get('address_warning_row')).toBeUndefined();
    const rows = dataModel['results'] as Array<Record<string, unknown>>;
    expect(rows[0]?.['en_name_display']).toBe('英語表記: なし');
  });

  it('omits optional prefecture/limit from next_page_btn context when absent and omits pagination when next_cursor is null', () => {
    const cursor = encodeNameSearchCursor({
      offset: 5,
      data_as_of: '2026-10-30',
      queryKey: 'スグクル|',
    });

    const withCursorNoOptional: SearchByNameOutput = {
      results: [
        {
          corporate_number: '9340001026142',
          name: 'スグクル株式会社',
          legal_type: '株式会社',
          location: '鹿児島県霧島市',
          update_date: '2026-10-01',
          status: 'active',
        },
      ],
      total_count: 5,
      next_cursor: cursor,
      data_as_of: '2026-10-30',
      attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
    };

    const res1 = buildSearchResultsA2ui(withCursorNoOptional, {
      queryContext: { name: 'スグクル' },
    });
    const parsed1 = parseAndValidateResource(res1, 'search-results');
    const nextBtn = parsed1.byId.get('next_page_btn');
    expect(nextBtn?.component).toBe('Button');
    if (nextBtn?.component === 'Button') {
      expect(nextBtn.action).toEqual({
        event: {
          name: 'search_corporate_by_name_next',
          context: {
            name: { '@path': '/summary/next_name' },
            cursor: { '@path': '/summary/next_cursor' },
          },
        },
      });
    }

    const withoutCursor: SearchByNameOutput = {
      ...withCursorNoOptional,
      next_cursor: null,
    };
    const res2 = buildSearchResultsA2ui(withoutCursor);
    const parsed2 = parseAndValidateResource(res2, 'search-results');
    expect(parsed2.byId.get('pagination_row')).toBeUndefined();
    expect(parsed2.byId.get('next_page_btn')).toBeUndefined();
  });

  it('renders empty results notice when results is empty', () => {
    const output: SearchByNameOutput = {
      results: [],
      total_count: 0,
      next_cursor: null,
      data_as_of: '2026-10-30',
      attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
    };

    const res = buildSearchResultsA2ui(output);
    const { byId, dataModel } = parseAndValidateResource(res, 'search-results');

    const summary = dataModel['summary'] as Record<string, unknown>;
    expect(summary['count_text']).toBe('全 0 件中 0 件を表示');
    expect(byId.get('results_list')).toBeUndefined();
    expect(byId.get('empty_notice_row')).toBeDefined();
    expect(byId.get('pagination_row')).toBeUndefined();
  });

  it('handles opaque cursor without embedded queryContext defensively', () => {
    const output: SearchByNameOutput = {
      results: [
        {
          corporate_number: '9340001026142',
          name: 'スグクル株式会社',
          legal_type: '株式会社',
          location: '鹿児島県霧島市',
          update_date: '2026-10-01',
          status: 'active',
        },
      ],
      total_count: null,
      next_cursor: 'opaque-non-base64-cursor',
      data_as_of: '2026-10-30',
      attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
    };

    const res = buildSearchResultsA2ui(output);
    const { byId, dataModel } = parseAndValidateResource(res, 'search-results');
    const summary = dataModel['summary'] as Record<string, unknown>;
    expect(summary['next_name']).toBeNull();
    expect(summary['next_cursor']).toBe('opaque-non-base64-cursor');

    const nextBtn = byId.get('next_page_btn');
    expect(nextBtn?.component).toBe('Button');
    if (nextBtn?.component === 'Button') {
      expect(nextBtn.action).toEqual({
        event: {
          name: 'search_corporate_by_name_next',
          context: {
            cursor: { '@path': '/summary/next_cursor' },
          },
        },
      });
    }
  });
});

describe('buildBatchResultsA2ui', () => {
  it('renders mixed batch (matched, ambiguous capped at 5, not_found, invalid_input) with zero dead buttons and data_as_of: null', () => {
    const candidates = Array.from({ length: 6 }, (_, j) => ({
      corporate_number: `100000000000${j + 1}`,
      name: `同名株式会社 ${j + 1}`,
      en_name: null,
      legal_type: '株式会社',
      location: `東京都港区${j + 1}丁目`,
      update_date: '2026-10-01',
      status: (j === 4 ? 'closed' : 'active') as 'active' | 'closed',
      address_may_be_outdated: false,
    }));

    const output: EnrichCorporateBatchOutput = {
      items: [
        {
          index: 0,
          input: {
            name: 'スグクル株式会社',
            corporate_number: null,
            prefecture: '46',
            address_hint: '鹿児島県霧島市',
          },
          status: 'matched',
          match_confidence: 'exact',
          corporation: {
            corporate_number: '9340001026142',
            name: 'スグクル株式会社',
            name_kana: 'スグクル',
            en_name: null,
            en_address: null,
            legal_type: '株式会社',
            location: '鹿児島県霧島市国分中央三丁目',
            post_code: '8994332',
            assignment_date: '2020-01-01',
            update_date: '2026-10-01',
            change_date: null,
            process_code: '01',
            process_label: '新規',
            status: 'active',
            close_date: null,
            close_cause: null,
            successor_corporate_number: null,
            address_may_be_outdated: true,
          },
          candidates: [],
          notes: [],
        },
        {
          index: 1,
          input: {
            name: '同名株式会社',
            corporate_number: null,
            prefecture: '13',
            address_hint: null,
          },
          status: 'ambiguous',
          match_confidence: 'core_or_address',
          corporation: null,
          candidates,
          notes: ['候補が複数存在します'],
        },
        {
          index: 2,
          input: {
            name: '存在しない株式会社',
            corporate_number: null,
            prefecture: null,
            address_hint: '大阪府大阪市',
          },
          status: 'not_found',
          match_confidence: 'none',
          corporation: null,
          candidates: [],
          notes: [],
        },
        {
          index: 3,
          input: {
            name: null,
            corporate_number: 'T9340001026142',
            prefecture: null,
            address_hint: null,
          },
          status: 'invalid_input',
          match_confidence: 'none',
          corporation: null,
          candidates: [],
          notes: [
            '適格請求書発行事業者登録番号（T番号）の一括照会は提供していません。Tを除いた13桁の法人番号を指定してください',
          ],
        },
      ],
      summary_counts: {
        total: 4,
        matched: 1,
        ambiguous: 1,
        not_found: 1,
        invalid_input: 1,
      },
      data_as_of: null,
      attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
    };

    const res = buildBatchResultsA2ui(output);
    const { byId, dataModel, surfaceId } = parseAndValidateResource(res, 'batch-results');

    // Zero PII in surfaceId / uri
    expect(surfaceId).not.toContain('スグクル');
    expect(surfaceId).not.toContain('9340001026142');
    expect(res.resource.uri).not.toContain('スグクル');

    const summary = dataModel['summary'] as Record<string, unknown>;
    expect(summary['counts_text']).toBe(
      '全 4 社 ／ 特定完了 1 ／ 候補複数 1 ／ 該当なし 1 ／ 入力不備 1',
    );
    expect(summary['address_warning']).toBe(ADDRESS_OUTDATED_WARNING);
    expect(byId.get('address_warning_row')).toBeDefined();

    const meta = dataModel['meta'] as Record<string, unknown>;
    expect(meta['data_as_of_display']).toBe('不明');

    const items = dataModel['items'] as Array<Record<string, unknown>>;
    expect(items).toHaveLength(4);
    expect(items[0]?.['matched_summary']).toContain('〒899-4332');
    expect(items[0]?.['input_hint_display']).toBe('鹿児島県霧島市（都道府県コード: 46）');
    expect(items[1]?.['input_hint_display']).toBe('都道府県コード: 13');
    expect(items[2]?.['input_hint_display']).toBe('所在地ヒント: 大阪府大阪市');
    expect(items[3]?.['input_hint_display']).toBeNull();

    // Item 0 (matched): has drill button, no candidate buttons
    const item0Ids = collectSubtreeIds('batch_item_0_card', byId);
    const item0Buttons = [...item0Ids].filter((id) => byId.get(id)?.component === 'Button');
    expect(item0Buttons).toEqual(['batch_item_0_drill_btn']);
    const drillBtn = byId.get('batch_item_0_drill_btn');
    if (drillBtn?.component === 'Button') {
      expect(drillBtn.action).toEqual({
        event: {
          name: 'lookup_corporate_by_number',
          context: { corporate_number: { '@path': '/items/0/drill_corporate_number' } },
        },
      });
    }

    // Item 1 (ambiguous with 6 input candidates): capped at 5 candidate buttons
    expect((items[1]?.['candidates'] as unknown[]).length).toBe(5);
    const item1Ids = collectSubtreeIds('batch_item_1_card', byId);
    const item1Buttons = [...item1Ids].filter((id) => byId.get(id)?.component === 'Button');
    expect(item1Buttons).toEqual([
      'batch_item_1_cand_0_btn',
      'batch_item_1_cand_1_btn',
      'batch_item_1_cand_2_btn',
      'batch_item_1_cand_3_btn',
      'batch_item_1_cand_4_btn',
    ]);
    expect(byId.get('batch_item_1_cand_5_btn')).toBeUndefined();

    // Item 2 (not_found): zero dead buttons
    const item2Ids = collectSubtreeIds('batch_item_2_card', byId);
    const item2Buttons = [...item2Ids].filter((id) => byId.get(id)?.component === 'Button');
    expect(item2Buttons).toEqual([]);

    // Item 3 (invalid_input): zero dead buttons
    const item3Ids = collectSubtreeIds('batch_item_3_card', byId);
    const item3Buttons = [...item3Ids].filter((id) => byId.get(id)?.component === 'Button');
    expect(item3Buttons).toEqual([]);
  });

  it('handles ambiguous with 0 candidates (too many hits), closed matched corporation, and candidate address_may_be_outdated', () => {
    const output: EnrichCorporateBatchOutput = {
      items: [
        {
          index: 0,
          input: {
            name: '株式会社',
            corporate_number: null,
            prefecture: null,
            address_hint: null,
          },
          status: 'ambiguous',
          match_confidence: 'none',
          corporation: null,
          candidates: [],
          notes: ['該当件数が多すぎるため都道府県や正式法人格を指定して絞り込んでください'],
        },
        {
          index: 1,
          input: {
            name: null,
            corporate_number: '1234567890123',
            prefecture: null,
            address_hint: null,
          },
          status: 'matched',
          match_confidence: 'normalized',
          corporation: {
            corporate_number: '1234567890123',
            name: '閉鎖済商事株式会社',
            name_kana: null,
            en_name: null,
            en_address: null,
            legal_type: '株式会社',
            location: '',
            post_code: null,
            assignment_date: null,
            update_date: '2024-01-01',
            change_date: null,
            process_code: '21',
            process_label: '登記記録の閉鎖',
            status: 'closed',
            close_date: '2024-01-01',
            close_cause: '清算の結了',
            successor_corporate_number: null,
            address_may_be_outdated: false,
          },
          candidates: [],
          notes: ['閉鎖法人'],
        },
        {
          index: 2,
          input: {
            name: '曖昧商事',
            corporate_number: null,
            prefecture: null,
            address_hint: null,
          },
          status: 'ambiguous',
          match_confidence: 'normalized',
          corporation: null,
          candidates: [
            {
              corporate_number: '2222222222222',
              name: '曖昧商事株式会社',
              en_name: null,
              legal_type: '株式会社',
              location: '東京都新宿区',
              update_date: '2026-01-01',
              status: 'active',
              address_may_be_outdated: true,
            },
          ],
          notes: [],
        },
      ],
      summary_counts: {
        total: 3,
        matched: 1,
        ambiguous: 2,
        not_found: 0,
        invalid_input: 0,
      },
      data_as_of: '2026-10-30',
      attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
    };

    const res = buildBatchResultsA2ui(output, { surfaceId: 'batch_results_custom_1' });
    const { byId, dataModel, surfaceId } = parseAndValidateResource(res, 'batch-results');
    expect(surfaceId).toBe('batch_results_custom_1');

    const summary = dataModel['summary'] as Record<string, unknown>;
    expect(summary['address_warning']).toBe(ADDRESS_OUTDATED_WARNING);
    expect(summary['counts_text']).toBe('全 3 社 ／ 特定完了 1 ／ 候補複数 2 ／ 該当なし 0');

    // Item 0 (ambiguous with 0 candidates) has zero dead buttons
    const item0Ids = collectSubtreeIds('batch_item_0_card', byId);
    expect([...item0Ids].filter((id) => byId.get(id)?.component === 'Button')).toEqual([]);

    const items = dataModel['items'] as Array<Record<string, unknown>>;
    expect(items[1]?.['matched_summary']).toContain('〒未登録');
    expect(items[1]?.['matched_summary']).toContain('所在地未登録');
    expect(items[1]?.['matched_summary']).toContain('閉鎖 (closed)');
  });

  it('handles maximum 20-item batch and empty items defensively without address_warning when clean', () => {
    const twentyItems: EnrichCorporateBatchOutput = {
      items: Array.from({ length: 20 }, (_, i) => ({
        index: i,
        input: {
          name: `企業${i + 1}株式会社`,
          corporate_number: null,
          prefecture: null,
          address_hint: null,
        },
        status: 'not_found' as const,
        match_confidence: 'none' as const,
        corporation: null,
        candidates: [],
        notes: [],
      })),
      summary_counts: {
        total: 20,
        matched: 0,
        ambiguous: 0,
        not_found: 20,
        invalid_input: 0,
      },
      data_as_of: '2026-10-30',
      attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
    };

    const res20 = buildBatchResultsA2ui(twentyItems);
    const parsed20 = parseAndValidateResource(res20, 'batch-results');
    expect(
      (parsed20.dataModel['summary'] as Record<string, unknown>)['address_warning'],
    ).toBeNull();
    expect(parsed20.byId.get('address_warning_row')).toBeUndefined();
    expect(parsed20.byId.get('batch_item_19_card')).toBeDefined();

    const emptyOutput: EnrichCorporateBatchOutput = {
      items: [],
      summary_counts: {
        total: 0,
        matched: 0,
        ambiguous: 0,
        not_found: 0,
        invalid_input: 0,
      },
      data_as_of: '2026-10-30',
      attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
    };
    const resEmpty = buildBatchResultsA2ui(emptyOutput);
    const parsedEmpty = parseAndValidateResource(resEmpty, 'batch-results');
    expect(parsedEmpty.byId.get('empty_items_row')).toBeDefined();

    // Fallback counting when summary_counts is omitted and empty input_label fallback
    const fallbackOutput = {
      items: [
        {
          index: 0,
          input: { name: null, corporate_number: null, prefecture: null, address_hint: null },
          status: 'invalid_input',
          match_confidence: 'none',
          corporation: null,
          candidates: [],
          notes: ['企業名（name）または法人番号（corporate_number）を指定してください'],
        },
      ],
      data_as_of: '2026-10-30',
      attribution: NTA_CORPORATE_WEB_API_ATTRIBUTION,
    } as unknown as EnrichCorporateBatchOutput;
    const parsedFallback = parseAndValidateResource(
      buildBatchResultsA2ui(fallbackOutput),
      'batch-results',
    );
    expect((parsedFallback.dataModel['summary'] as Record<string, unknown>)['counts_text']).toBe(
      '全 1 社 ／ 特定完了 0 ／ 候補複数 0 ／ 該当なし 0 ／ 入力不備 1',
    );
    const fallbackItems = parsedFallback.dataModel['items'] as Array<Record<string, unknown>>;
    expect(fallbackItems[0]?.['input_label']).toBe('#1');
  });
});
