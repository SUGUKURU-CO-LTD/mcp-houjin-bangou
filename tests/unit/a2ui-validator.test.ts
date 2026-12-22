import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADDRESS_OUTDATED_WARNING,
  INDIVIDUAL_PRIVACY_NOTICE,
  INVOICE_NOT_FOUND_NOTICE,
  buildNtaHistoryUrl,
  buildSearchSimilarArgs,
  extractQueryContextFromCursor,
  formatPostalCodeDisplay,
  nonEmptyOrFallback,
  nonEmptyOrNull,
} from '../../src/a2ui/shared-helpers.js';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_MIME_TYPE,
  A2UI_VERSION,
  BASIC_ICON_NAMES,
  STANDARD_BASIC_COMPONENTS,
  generateSurfaceId,
  type A2uiMessage,
} from '../../src/a2ui/types.js';
import {
  UAX31_IDENTIFIER_RE,
  buildA2uiEmbeddedResource,
  safeValidateA2uiPayload,
  validateA2uiPayload,
} from '../../src/a2ui/validator.js';
import { createSuccessResponseWithA2ui } from '../../src/lib/tool-response.js';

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

function assertMatchesBoth(messages: A2uiMessage[]): void {
  const validated = validateA2uiPayload(messages);
  expect(validated).toHaveLength(messages.length);
  const ajvValid = validateWithOfficialSchema(messages);
  if (!ajvValid) {
    throw new Error(
      `AJV validation failed: ${JSON.stringify(validateWithOfficialSchema.errors, null, 2)}`,
    );
  }
  expect(ajvValid).toBe(true);
}

function makeSimplePayload(
  components: unknown[],
  surfaceId = 'corp_card_test_1',
  dataModel: Record<string, unknown> = { title: 'テスト株式会社' },
): unknown[] {
  return [
    {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId,
        catalogId: A2UI_BASIC_CATALOG_ID,
      },
    },
    {
      version: A2UI_VERSION,
      updateComponents: {
        surfaceId,
        components,
      },
    },
    {
      version: A2UI_VERSION,
      updateDataModel: {
        surfaceId,
        path: '/',
        value: dataModel,
      },
    },
  ];
}

describe('A2UI v1.0 Official Fixtures', () => {
  it('bundles official Draft 2020-12 v1.0 JSON schemas with expected $schema and $id', () => {
    const agentToRenderer = loadFixtureJson('agent_to_renderer.json');
    const agentToRendererList = loadFixtureJson('agent_to_renderer_list.json');
    const commonTypes = loadFixtureJson('common_types.json');
    const basicCatalog = loadFixtureJson('basic_catalog.json');

    expect(agentToRenderer['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(agentToRenderer['$id']).toBe(
      'https://a2ui.org/specification/v1_0/agent_to_renderer.json',
    );
    expect(agentToRendererList['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(agentToRendererList['$id']).toBe(
      'https://a2ui.org/specification/v1_0/json/agent_to_renderer_list.json',
    );
    expect(commonTypes['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(commonTypes['$id']).toBe('https://a2ui.org/specification/v1_0/common_types.json');
    expect(basicCatalog['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(basicCatalog['$id']).toBe(A2UI_BASIC_CATALOG_ID);
    expect(basicCatalog['catalogId']).toBe(A2UI_BASIC_CATALOG_ID);
    expect(Object.keys(basicCatalog['components'] as Record<string, unknown>)).toEqual([
      ...STANDARD_BASIC_COMPONENTS,
    ]);
  });

  it('defines all 18 Basic Catalog components and 59 icon names', () => {
    expect(STANDARD_BASIC_COMPONENTS).toHaveLength(18);
    expect(BASIC_ICON_NAMES).toHaveLength(59);
  });
});

describe('generateSurfaceId', () => {
  it('generates UAX #31 compliant unique IDs with no hyphens', () => {
    const id1 = generateSurfaceId('corp_card_');
    const id2 = generateSurfaceId('corp_card_');
    expect(id1).not.toBe(id2);
    expect(id1).not.toContain('-');
    expect(id1.startsWith('corp_card_')).toBe(true);
    expect(UAX31_IDENTIFIER_RE.test(id1)).toBe(true);
  });

  it('sanitizes empty, hyphenated, or digit-leading prefixes to UAX #31', () => {
    for (const prefix of ['', '123_', 'bad-prefix-']) {
      const id = generateSurfaceId(prefix);
      expect(id).not.toContain('-');
      expect(UAX31_IDENTIFIER_RE.test(id)).toBe(true);
    }
  });
});

describe('validateA2uiPayload & safeValidateA2uiPayload', () => {
  it('accepts canonical [createSurface, updateComponents, updateDataModel] payload in both validator and AJV 2020-12', () => {
    const surfaceId = generateSurfaceId('corp_card_');
    const messages: A2uiMessage[] = [
      {
        version: '1.0',
        createSurface: {
          surfaceId,
          catalogId: A2UI_BASIC_CATALOG_ID,
        },
      },
      {
        version: '1.0',
        updateComponents: {
          surfaceId,
          components: [
            {
              id: 'root',
              component: 'Card',
              child: 'main_column',
            },
            {
              id: 'main_column',
              component: 'Column',
              children: ['header_row', 'divider_1', 'action_row', 'items_list'],
            },
            {
              id: 'header_row',
              component: 'Row',
              align: 'center',
              children: ['status_icon', 'title_text', 'badge_text'],
            },
            {
              id: 'status_icon',
              component: 'Icon',
              name: { '@path': '/corporation/status_icon' },
            },
            {
              id: 'title_text',
              component: 'Text',
              text: {
                '@call': 'formatString',
                args: { value: '## ${/corporation/name}' },
              },
              weight: 1,
            },
            {
              id: 'badge_text',
              component: 'Text',
              text: { '@path': '/corporation/status_label' },
              variant: 'caption',
            },
            {
              id: 'divider_1',
              component: 'Divider',
              axis: 'horizontal',
            },
            {
              id: 'action_row',
              component: 'Row',
              children: ['invoice_btn', 'history_btn'],
            },
            {
              id: 'invoice_btn',
              component: 'Button',
              child: 'invoice_btn_text',
              variant: 'primary',
              action: {
                event: {
                  name: 'lookup_invoice_issuer',
                  context: {
                    registration_number: { '@path': '/actions/derived_t_number' },
                  },
                },
              },
            },
            {
              id: 'invoice_btn_text',
              component: 'Text',
              text: 'インボイス登録を確認',
            },
            {
              id: 'history_btn',
              component: 'Button',
              child: 'history_btn_text',
              variant: 'borderless',
              action: {
                functionCall: {
                  '@call': 'openUrl',
                  args: {
                    url: { '@path': '/actions/nta_history_url' },
                  },
                },
              },
            },
            {
              id: 'history_btn_text',
              component: 'Text',
              text: '変更履歴を確認',
            },
            {
              id: 'items_list',
              component: 'List',
              children: {
                componentId: 'item_row',
                path: '/items',
              },
            },
            {
              id: 'item_row',
              component: 'Text',
              text: {
                '@call': 'formatString',
                args: {
                  value: {
                    '@call': 'pluralize',
                    args: {
                      value: { '@call': '@index', args: { offset: 1 } },
                      one: '#1 item',
                      other: 'item',
                    },
                  },
                },
              },
            },
          ],
        },
      },
      {
        version: '1.0',
        updateDataModel: {
          surfaceId,
          path: '/',
          value: {
            corporation: {
              name: 'スグクル株式会社',
              status_label: '登記中',
              status_icon: 'check',
            },
            actions: {
              derived_t_number: 'T1234567890123',
              nta_history_url: 'https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html',
            },
            items: [{ label: 'a' }],
          },
        },
      },
    ];

    assertMatchesBoth(messages);
    const safe = safeValidateA2uiPayload(messages);
    expect(safe.success).toBe(true);
  });

  it('accepts all 18 Basic Catalog components and catalog functions in both validator and AJV 2020-12', () => {
    const surfaceId = 'all_components_surface';
    const messages: A2uiMessage[] = [
      {
        version: '1.0',
        createSurface: {
          surfaceId,
          catalogId: A2UI_BASIC_CATALOG_ID,
          metadata: {
            extensions: {
              custom_flag: true,
            },
          },
        },
      },
      {
        version: '1.0',
        updateComponents: {
          surfaceId,
          components: [
            {
              id: 'root',
              component: 'Column',
              '@accessibility': { label: 'Root', live: 'polite', hidden: false },
              '@metadata': { extensions: { trace_tag: 'ok' } },
              children: [
                'img_1',
                'icon_svg',
                'video_1',
                'audio_1',
                'tabs_1',
                'modal_1',
                'text_field_1',
                'checkbox_1',
                'choice_1',
                'slider_1',
                'date_1',
              ],
            },
            {
              id: 'img_1',
              component: 'Image',
              url: 'https://example.com/logo.png',
              description: 'Logo',
              fit: 'contain',
              variant: 'icon',
            },
            {
              id: 'icon_svg',
              component: 'Icon',
              name: { svgPath: 'M0 0h24v24H0z' },
            },
            {
              id: 'video_1',
              component: 'Video',
              url: 'https://example.com/v.mp4',
              posterUrl: 'https://example.com/p.png',
            },
            {
              id: 'audio_1',
              component: 'AudioPlayer',
              url: 'https://example.com/a.mp3',
              description: 'Audio',
            },
            {
              id: 'tabs_1',
              component: 'Tabs',
              tabs: [{ title: 'Tab 1', child: 'tab_body' }],
            },
            {
              id: 'tab_body',
              component: 'Text',
              text: { '@call': 'formatNumber', args: { value: 1000, decimals: 0, grouping: true } },
            },
            {
              id: 'modal_1',
              component: 'Modal',
              trigger: 'modal_trigger',
              content: 'modal_content',
            },
            {
              id: 'modal_trigger',
              component: 'Button',
              child: 'modal_trigger_txt',
              action: {
                functionCall: {
                  '@call': 'openUrl',
                  args: { url: 'https://example.com/docs' },
                },
              },
            },
            {
              id: 'modal_trigger_txt',
              component: 'Text',
              text: 'Open',
            },
            {
              id: 'modal_content',
              component: 'Text',
              text: {
                '@call': 'formatCurrency',
                args: { value: 500, currency: 'JPY' },
              },
            },
            {
              id: 'text_field_1',
              component: 'TextField',
              label: 'Query',
              value: { '@path': '/form/q' },
              placeholder: 'Name',
              variant: 'shortText',
              '@checks': [
                {
                  condition: { '@call': 'required', args: { value: { '@path': '/form/q' } } },
                  message: 'Required',
                },
                {
                  condition: { '@call': 'length', args: { value: { '@path': '/form/q' }, min: 1 } },
                },
                {
                  condition: {
                    '@call': 'regex',
                    args: { value: { '@path': '/form/q' }, pattern: '^.+$' },
                  },
                },
                {
                  condition: { '@call': 'email', args: { value: 'a@b.example' } },
                },
              ],
            },
            {
              id: 'checkbox_1',
              component: 'CheckBox',
              label: 'Agree',
              value: true,
              '@checks': [
                {
                  condition: {
                    '@call': 'and',
                    args: {
                      values: [
                        true,
                        {
                          '@call': 'or',
                          args: { values: [true, { '@call': 'not', args: { value: false } }] },
                        },
                      ],
                    },
                  },
                },
              ],
            },
            {
              id: 'choice_1',
              component: 'ChoicePicker',
              label: 'Choices',
              options: [{ label: 'One', value: '1' }],
              value: ['1'],
              variant: 'mutuallyExclusive',
              displayStyle: 'chips',
              filterable: false,
            },
            {
              id: 'slider_1',
              component: 'Slider',
              label: 'Limit',
              value: 10,
              min: 1,
              max: 20,
              steps: 19,
              '@checks': [
                {
                  condition: { '@call': 'numeric', args: { value: 10, min: 1, max: 20 } },
                },
              ],
            },
            {
              id: 'date_1',
              component: 'DateTimeInput',
              label: 'Reference Date',
              value: {
                '@call': 'formatDate',
                args: { value: '2026-04-01', format: 'yyyy-MM-dd' },
              },
              enableDate: true,
              enableTime: false,
              min: '2020-01-01',
              max: '2030-12-31',
            },
          ],
        },
      },
      {
        version: '1.0',
        updateDataModel: {
          surfaceId,
          path: '/',
          value: { form: { q: 'test' } },
        },
      },
    ];

    assertMatchesBoth(messages);
  });

  it('rejects custom component types', () => {
    const payload = makeSimplePayload([
      {
        id: 'root',
        component: 'CorporateCard',
        title: 'Custom',
      },
    ]);
    expect(validateWithOfficialSchema(payload)).toBe(false);
    const res = safeValidateA2uiPayload(payload);
    expect(res.success).toBe(false);
  });

  it('rejects Surface component inside components[]', () => {
    const payload = makeSimplePayload([
      {
        id: 'root',
        component: 'Surface',
        child: 'root',
      },
    ]);
    expect(validateWithOfficialSchema(payload)).toBe(false);
    expect(() => validateA2uiPayload(payload)).toThrow();
  });

  it('rejects v0.9 path binding syntax on component properties', () => {
    const payload = makeSimplePayload([
      {
        id: 'root',
        component: 'Text',
        text: { path: '/title' },
      },
    ]);
    expect(validateWithOfficialSchema(payload)).toBe(false);
    expect(() => validateA2uiPayload(payload)).toThrow();
  });

  it('rejects v0.9 Text.variant = "h3"', () => {
    const payload = makeSimplePayload([
      {
        id: 'root',
        component: 'Text',
        text: 'Heading',
        variant: 'h3',
      },
    ]);
    expect(validateWithOfficialSchema(payload)).toBe(false);
    expect(() => validateA2uiPayload(payload)).toThrow();
  });

  it('rejects createSurface.theme', () => {
    const payload = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'surf_1',
          catalogId: A2UI_BASIC_CATALOG_ID,
          theme: { primaryColor: '#000' },
        },
      },
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'surf_1',
          components: [{ id: 'root', component: 'Text', text: 'hi' }],
        },
      },
    ];
    expect(validateWithOfficialSchema(payload)).toBe(false);
    expect(() => validateA2uiPayload(payload)).toThrow();
  });

  it('rejects non-UAX #31 component IDs such as hyphenated "main-col"', () => {
    const payload = makeSimplePayload([
      { id: 'root', component: 'Card', child: 'main-col' },
      { id: 'main-col', component: 'Text', text: 'bad' },
    ]);
    expect(() => validateA2uiPayload(payload)).toThrow(/UAX #31/);
  });

  it('rejects missing root component', () => {
    const payload = makeSimplePayload([{ id: 'main_text', component: 'Text', text: 'No root' }]);
    expect(() => validateA2uiPayload(payload)).toThrow(/root/);
  });

  it('rejects duplicate component IDs', () => {
    const payload = makeSimplePayload([
      { id: 'root', component: 'Column', children: ['dup_text'] },
      { id: 'dup_text', component: 'Text', text: 'One' },
      { id: 'dup_text', component: 'Text', text: 'Two' },
    ]);
    expect(() => validateA2uiPayload(payload)).toThrow(/Duplicate component id/);
  });

  it('rejects dangling child references', () => {
    const payload = makeSimplePayload([{ id: 'root', component: 'Card', child: 'missing_child' }]);
    expect(() => validateA2uiPayload(payload)).toThrow(/missing child/);
  });

  it('rejects cycles in component graph', () => {
    const payload = makeSimplePayload([
      { id: 'root', component: 'Column', children: ['child_a'] },
      { id: 'child_a', component: 'Column', children: ['root'] },
    ]);
    expect(() => validateA2uiPayload(payload)).toThrow(/Cycle detected/);
  });

  it('rejects orphan components not reachable from root', () => {
    const payload = makeSimplePayload([
      { id: 'root', component: 'Text', text: 'Root' },
      { id: 'orphan_text', component: 'Text', text: 'Orphan' },
    ]);
    expect(() => validateA2uiPayload(payload)).toThrow(/Orphan component/);
  });

  it('rejects weight outside Row or Column', () => {
    const payloadWithCardParent = makeSimplePayload([
      { id: 'root', component: 'Card', child: 'inner_text' },
      { id: 'inner_text', component: 'Text', text: 'Weighted inside Card', weight: 1 },
    ]);
    expect(() => validateA2uiPayload(payloadWithCardParent)).toThrow(/weight/);

    const payloadOnRoot = makeSimplePayload([
      { id: 'root', component: 'Text', text: 'Root weighted', weight: 1 },
    ]);
    expect(() => validateA2uiPayload(payloadOnRoot)).toThrow(/weight/);
  });

  it('rejects unknown properties (unevaluatedProperties: false)', () => {
    const payloadUnknownProp = makeSimplePayload([
      { id: 'root', component: 'Text', text: 'Hello', extraUnknown: true },
    ]);
    expect(validateWithOfficialSchema(payloadUnknownProp)).toBe(false);
    expect(() => validateA2uiPayload(payloadUnknownProp)).toThrow();

    const payloadChecksOnText = makeSimplePayload([
      {
        id: 'root',
        component: 'Text',
        text: 'Hello',
        '@checks': [{ condition: { '@path': '/ok' } }],
      },
    ]);
    expect(validateWithOfficialSchema(payloadChecksOnText)).toBe(false);
    expect(() => validateA2uiPayload(payloadChecksOnText)).toThrow();
  });

  it('rejects Button with raw label string or missing action', () => {
    const payloadWithLabel = makeSimplePayload([
      {
        id: 'root',
        component: 'Button',
        label: 'Click me',
        action: { event: { name: 'click' } },
      },
    ]);
    expect(validateWithOfficialSchema(payloadWithLabel)).toBe(false);
    expect(() => validateA2uiPayload(payloadWithLabel)).toThrow();

    const payloadMissingAction = makeSimplePayload([
      { id: 'root', component: 'Column', children: ['btn_1'] },
      { id: 'btn_1', component: 'Button', child: 'btn_txt' },
      { id: 'btn_txt', component: 'Text', text: 'Click' },
    ]);
    expect(validateWithOfficialSchema(payloadMissingAction)).toBe(false);
    expect(() => validateA2uiPayload(payloadMissingAction)).toThrow();
  });

  it('rejects @index used outside a ChildList template subtree', () => {
    const payload = makeSimplePayload([
      {
        id: 'root',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: { '@call': '@index', args: { offset: 1 } } },
        },
      },
    ]);
    expect(() => validateA2uiPayload(payload)).toThrow(/@index/);
  });

  it('rejects payload ordering/surface lifecycle errors and missing updateDataModel.value', () => {
    expect(() => validateA2uiPayload([])).toThrow(/non-empty/);
    expect(() =>
      validateA2uiPayload([
        {
          version: '1.0',
          updateComponents: {
            surfaceId: 'missing_surf',
            components: [{ id: 'root', component: 'Text', text: 'x' }],
          },
        },
      ]),
    ).toThrow(/unknown surfaceId/);

    expect(() =>
      validateA2uiPayload([
        {
          version: '1.0',
          updateDataModel: {
            surfaceId: 'missing_surf',
            path: '/',
            value: {},
          },
        },
      ]),
    ).toThrow(/unknown surfaceId/);

    expect(() =>
      validateA2uiPayload([
        {
          version: '1.0',
          createSurface: { surfaceId: 'surf_1', catalogId: A2UI_BASIC_CATALOG_ID },
        },
        {
          version: '1.0',
          createSurface: { surfaceId: 'surf_1', catalogId: A2UI_BASIC_CATALOG_ID },
        },
      ]),
    ).toThrow(/Duplicate createSurface/);

    const inlineSurface = validateA2uiPayload([
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'surf_inline',
          catalogId: A2UI_BASIC_CATALOG_ID,
          components: [{ id: 'root', component: 'Text', text: 'Inline' }],
          dataModel: { ok: true },
        },
      },
    ]);
    expect(inlineSurface).toHaveLength(1);
    expect(validateWithOfficialSchema(inlineSurface)).toBe(true);

    const invalidDatePayload = makeSimplePayload([
      {
        id: 'root',
        component: 'DateTimeInput',
        value: '2026-01-01',
        min: 'not-a-date',
      },
    ]);
    expect(() => validateA2uiPayload(invalidDatePayload)).toThrow(/ISO 8601/);

    const invalidUriPayload = makeSimplePayload([
      {
        id: 'root',
        component: 'Column',
        children: ['bad_btn'],
      },
      {
        id: 'bad_btn',
        component: 'Button',
        child: 'bad_btn_txt',
        action: {
          functionCall: {
            '@call': 'openUrl',
            args: { url: 'not a valid uri' },
          },
        },
      },
      {
        id: 'bad_btn_txt',
        component: 'Text',
        text: 'Bad URL',
      },
    ]);
    expect(() => validateA2uiPayload(invalidUriPayload)).toThrow(/valid URI/);

    expect(() =>
      validateA2uiPayload([
        {
          version: '1.0',
          createSurface: { surfaceId: 'surf_1', catalogId: A2UI_BASIC_CATALOG_ID },
        },
      ]),
    ).toThrow(/no components/);

    expect(() =>
      validateA2uiPayload([
        {
          version: '1.0',
          createSurface: { surfaceId: 'surf_1', catalogId: A2UI_BASIC_CATALOG_ID },
        },
        {
          version: '1.0',
          updateComponents: {
            surfaceId: 'surf_1',
            components: [{ id: 'root', component: 'Text', text: 'ok' }],
          },
        },
        {
          version: '1.0',
          updateDataModel: {
            surfaceId: 'surf_1',
            path: '/',
          },
        },
      ]),
    ).toThrow(/updateDataModel\.value/);

    const validDeleteDataModel = validateA2uiPayload([
      {
        version: '1.0',
        createSurface: { surfaceId: 'surf_1', catalogId: A2UI_BASIC_CATALOG_ID },
      },
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 'surf_1',
          components: [{ id: 'root', component: 'Text', text: 'ok' }],
        },
      },
      {
        version: '1.0',
        updateDataModel: {
          surfaceId: 'surf_1',
          path: '/obsolete',
          value: null,
        },
      },
    ]);
    expect(validDeleteDataModel).toHaveLength(3);
  });
});

describe('buildA2uiEmbeddedResource & createSuccessResponseWithA2ui', () => {
  beforeEach(() => {
    vi.stubEnv('A2UI_EMBEDDED_RESOURCE', 'true');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('wraps validated messages into an EmbeddedResource with audience ["user"] and attaches via createSuccessResponseWithA2ui', () => {
    const surfaceId = generateSurfaceId('corp_card_');
    const messages = makeSimplePayload(
      [{ id: 'root', component: 'Text', text: { '@path': '/title' } }],
      surfaceId,
    ) as A2uiMessage[];

    const resource = buildA2uiEmbeddedResource('corporate-card', surfaceId, messages);
    expect(resource).toEqual({
      type: 'resource',
      resource: {
        uri: `a2ui://houjin-bangou/corporate-card/${surfaceId}`,
        mimeType: A2UI_MIME_TYPE,
        text: JSON.stringify(messages),
      },
      annotations: {
        audience: ['user'],
      },
    });

    const response = createSuccessResponseWithA2ui('Summary text', { ok: true }, resource);
    expect(response.isError).toBeUndefined();
    expect(response.structuredContent).toEqual({ ok: true });
    expect(response.content).toHaveLength(2);
    expect(response.content[0]).toEqual({ type: 'text', text: 'Summary text' });
    expect(response.content[1]).toEqual(resource);
  });

  it('rejects mismatched or invalid surfaceId in buildA2uiEmbeddedResource', () => {
    const messages = makeSimplePayload(
      [{ id: 'root', component: 'Text', text: 'hello' }],
      'surf_actual',
    ) as A2uiMessage[];

    expect(() => buildA2uiEmbeddedResource('corporate-card', 'surf_other', messages)).toThrow(
      /matching surfaceId/,
    );
    expect(() => buildA2uiEmbeddedResource('corporate-card', 'bad/id', messages)).toThrow(
      /Invalid surfaceId/,
    );
  });
});

describe('a2ui shared-helpers', () => {
  it('exposes exact warning/notice constants', () => {
    expect(ADDRESS_OUTDATED_WARNING).toContain('登記上の所在地');
    expect(INDIVIDUAL_PRIVACY_NOTICE).toContain('個人事業者');
    expect(INVOICE_NOT_FOUND_NOTICE).toContain('公表データに該当がない');
  });

  it('normalizes empty strings and null values safely', () => {
    expect(nonEmptyOrNull('  株式会社テスト  ')).toBe('株式会社テスト');
    expect(nonEmptyOrNull('   ')).toBeNull();
    expect(nonEmptyOrNull('')).toBeNull();
    expect(nonEmptyOrNull(null)).toBeNull();
    expect(nonEmptyOrNull(undefined)).toBeNull();

    expect(nonEmptyOrFallback('  渋谷区  ', '未登録')).toBe('渋谷区');
    expect(nonEmptyOrFallback('', '未登録')).toBe('未登録');
    expect(nonEmptyOrFallback(null, '未登録')).toBe('未登録');
  });

  it('formats 7-digit postal codes and preserves non-7-digit or returns 未登録', () => {
    expect(formatPostalCodeDisplay('1000001')).toBe('100-0001');
    expect(formatPostalCodeDisplay('100-0001')).toBe('100-0001');
    expect(formatPostalCodeDisplay('')).toBe('未登録');
    expect(formatPostalCodeDisplay(null)).toBe('未登録');
    expect(formatPostalCodeDisplay(undefined)).toBe('未登録');
  });

  it('strips leading/trailing legal entity types for similar-name search', () => {
    expect(buildSearchSimilarArgs('株式会社スグクル')).toEqual({ name: 'スグクル' });
    expect(buildSearchSimilarArgs('スグクル株式会社')).toEqual({ name: 'スグクル' });
    expect(buildSearchSimilarArgs('株式会社')).toEqual({ name: '株式会社' });
  });

  it('builds NTA history URL with URL-encoded corporate number', () => {
    expect(buildNtaHistoryUrl('1234567890123')).toBe(
      'https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=1234567890123',
    );
  });

  it('extracts SearchQueryContext from base64url cursors', () => {
    const encodeCursor = (obj: unknown) =>
      Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');

    expect(extractQueryContextFromCursor(null)).toBeNull();
    expect(extractQueryContextFromCursor('not-valid-base64!!!')).toBeNull();
    expect(
      extractQueryContextFromCursor(encodeCursor({ queryKey: 'スグクル|東京都', offset: 10 }), 10),
    ).toEqual({
      name: 'スグクル',
      prefecture: '東京都',
      limit: 10,
    });
    expect(
      extractQueryContextFromCursor(encodeCursor({ queryKey: 'スグクル', offset: 5 }), 3),
    ).toEqual({
      name: 'スグクル',
    });
  });
});
