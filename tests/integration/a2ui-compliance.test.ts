/**
 * Black-box A2UI v1.0 Compliance & Acceptance Integration Tests (M5)
 *
 * - Tests all 5 interactive tools end-to-end over MCP `InMemoryTransport` + `Client`
 *   in both mocked Host DB mode and mocked Web-API mode.
 * - Independently validates emitted A2UI payloads against the bundled official
 *   A2UI v1.0 Draft 2020-12 JSON Schemas (`tests/fixtures/a2ui-v1_0/*.json`) via `Ajv2020`,
 *   without importing `src/a2ui/validator.ts`.
 * - Verifies strict Basic Catalog exclusivity (18 standard components, zero custom types),
 *   UAX #31 IDs, acyclic rooted component graph, zero orphans, PII masking invariants,
 *   backward compatibility, and non-UI / error response isolation.
 *
 * All records are synthetic test data; zero real PII.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../../src/mcp.js';
import { DbCorporateDataProvider } from '../../src/repository/corporate-repository.js';
import { DbInvoiceDataProvider } from '../../src/repository/invoice-repository.js';
import { corporateNumbers, datasetVersions, invoiceIssuers } from '../../src/db/schema.js';
import type { DbClient } from '../../src/db/client.js';
import type { NtaClient } from '../../src/api/nta-client.js';
import type { Corporation } from '../../src/domain/corporate-number.js';
import { computeCheckDigit } from '../../src/domain/check-digit.js';
import { NtaApiError } from '../../src/lib/errors.js';
import { Result } from '../../src/lib/result.js';
import {
  INVOICE_TAX_DISCLAIMER,
  NTA_CORPORATE_HOST_ATTRIBUTION,
  NTA_CORPORATE_WEB_API_ATTRIBUTION,
  NTA_INVOICE_HOST_ATTRIBUTION,
} from '../../src/lib/tool-response.js';

type WorkflowSlug =
  'corporate-card' | 'invoice-card' | 'counterparty-card' | 'search-results' | 'batch-results';

interface RawA2uiComponent {
  id: string;
  component: string;
  child?: string;
  children?: string[] | { componentId: string; path: string };
  tabs?: Array<{ title: unknown; child: string }>;
  trigger?: string;
  content?: string;
  action?: {
    event?: { name: string; userMessage?: unknown; context?: Record<string, unknown> };
    functionCall?: { '@call': string; args?: Record<string, unknown> };
  };
  [key: string]: unknown;
}

interface RawCreateSurfaceMsg {
  version: string;
  createSurface: {
    surfaceId: string;
    catalogId?: string;
    theme?: unknown;
    [key: string]: unknown;
  };
}

interface RawUpdateComponentsMsg {
  version: string;
  updateComponents: {
    surfaceId: string;
    components: RawA2uiComponent[];
  };
}

interface RawUpdateDataModelMsg {
  version: string;
  updateDataModel: {
    surfaceId: string;
    path?: string;
    value: unknown;
  };
}

interface RawEmbeddedResourceContent {
  type: string;
  text?: string;
  resource?: {
    uri?: string;
    mimeType?: string;
    text?: string;
  };
  annotations?: {
    audience?: string[];
    [key: string]: unknown;
  };
}

const OFFICIAL_BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const OFFICIAL_A2UI_MIME_TYPE = 'application/a2ui+json';
const OFFICIAL_UAX31_ID_RE = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;
const EXPECTED_18_BASIC_COMPONENTS = new Set([
  'Text',
  'Image',
  'Icon',
  'Video',
  'AudioPlayer',
  'Row',
  'Column',
  'List',
  'Card',
  'Tabs',
  'Modal',
  'Divider',
  'Button',
  'TextField',
  'CheckBox',
  'ChoicePicker',
  'Slider',
  'DateTimeInput',
]);

const FIXTURES_DIR = resolve(process.cwd(), 'tests/fixtures/a2ui-v1_0');

function loadFixtureJson(filename: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(FIXTURES_DIR, filename), 'utf8')) as Record<
    string,
    unknown
  >;
}

function createIndependentOfficialAjvValidator() {
  const agentToRenderer = loadFixtureJson('agent_to_renderer.json');
  const agentToRendererList = loadFixtureJson('agent_to_renderer_list.json');
  const commonTypes = loadFixtureJson('common_types.json');
  const basicCatalog = loadFixtureJson('basic_catalog.json');

  // Cross-check the bundled Basic Catalog fixture has the exact 18 official component types
  const catalogComponents = Object.keys(
    (basicCatalog['components'] ?? {}) as Record<string, unknown>,
  );
  expect(catalogComponents).toHaveLength(18);
  expect(new Set(catalogComponents)).toEqual(EXPECTED_18_BASIC_COMPONENTS);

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

const validateAgainstOfficialA2uiSchema = createIndependentOfficialAjvValidator();

function collectAllStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectAllStrings(item, out);
    }
  } else if (value !== null && typeof value === 'object') {
    for (const val of Object.values(value as Record<string, unknown>)) {
      collectAllStrings(val, out);
    }
  }
  return out;
}

function getChildReferences(comp: RawA2uiComponent): string[] {
  const refs: string[] = [];
  if (typeof comp.child === 'string') {
    refs.push(comp.child);
  }
  if (Array.isArray(comp.children)) {
    for (const c of comp.children) {
      if (typeof c === 'string') refs.push(c);
    }
  } else if (comp.children && typeof comp.children === 'object') {
    if (typeof comp.children.componentId === 'string') {
      refs.push(comp.children.componentId);
    }
  }
  if (Array.isArray(comp.tabs)) {
    for (const tab of comp.tabs) {
      if (typeof tab.child === 'string') refs.push(tab.child);
    }
  }
  if (typeof comp.trigger === 'string') {
    refs.push(comp.trigger);
  }
  if (typeof comp.content === 'string') {
    refs.push(comp.content);
  }
  return refs;
}

function assertValidA2uiCallToolResult(
  result: Awaited<ReturnType<Client['callTool']>>,
  expectedWorkflow: WorkflowSlug,
  forbiddenUriAndSurfaceTokens: string[] = [],
): {
  summaryText: string;
  structuredContent: Record<string, unknown>;
  surfaceId: string;
  uri: string;
  components: RawA2uiComponent[];
  byId: Map<string, RawA2uiComponent>;
  dataModel: Record<string, unknown>;
} {
  expect(result.isError).toBeFalsy();
  // Backward compatibility: CallToolResult._meta MUST be omitted on success so ui:// resourceUri is never overridden
  expect(result._meta).toBeUndefined();

  const content = result.content as RawEmbeddedResourceContent[];
  expect(Array.isArray(content)).toBe(true);
  expect(content).toHaveLength(2);

  const textBlock = content[0];
  expect(textBlock?.type).toBe('text');
  expect(typeof textBlock?.text).toBe('string');
  expect((textBlock?.text ?? '').length).toBeGreaterThan(0);

  const structuredContent = result.structuredContent as Record<string, unknown> | undefined;
  expect(structuredContent).toBeDefined();
  expect(typeof structuredContent).toBe('object');

  const resourceBlock = content[1];
  expect(resourceBlock?.type).toBe('resource');
  expect(resourceBlock?.annotations?.audience).toContain('user');

  const resource = resourceBlock?.resource;
  expect(resource).toBeDefined();
  expect(resource?.mimeType).toBe(OFFICIAL_A2UI_MIME_TYPE);

  const uri = resource?.uri ?? '';
  expect(uri).toMatch(
    /^a2ui:\/\/houjin-bangou\/(corporate-card|invoice-card|counterparty-card|search-results|batch-results)\//,
  );
  expect(uri.startsWith(`a2ui://houjin-bangou/${expectedWorkflow}/`)).toBe(true);

  const rawJsonText = resource?.text ?? '';
  const parsed = JSON.parse(rawJsonText) as unknown;

  // 1. Official Draft 2020-12 JSON Schema validation via Ajv2020 (independent of src/a2ui/validator.ts)
  const schemaOk = validateAgainstOfficialA2uiSchema(parsed);
  if (!schemaOk) {
    throw new Error(
      `Official A2UI v1.0 AJV validation failed: ${JSON.stringify(validateAgainstOfficialA2uiSchema.errors, null, 2)}`,
    );
  }
  expect(schemaOk).toBe(true);

  // 2. Canonical [createSurface, updateComponents, updateDataModel] envelope checks
  expect(Array.isArray(parsed)).toBe(true);
  const messages = parsed as unknown[];
  expect(messages).toHaveLength(3);

  const createMsg = messages[0] as RawCreateSurfaceMsg;
  const updateCompMsg = messages[1] as RawUpdateComponentsMsg;
  const updateDataMsg = messages[2] as RawUpdateDataModelMsg;

  expect(createMsg.version).toBe('1.0');
  expect(updateCompMsg.version).toBe('1.0');
  expect(updateDataMsg.version).toBe('1.0');

  expect(createMsg.createSurface).toBeDefined();
  expect(createMsg.createSurface.catalogId).toBe(OFFICIAL_BASIC_CATALOG_ID);
  expect(createMsg.createSurface.theme).toBeUndefined();

  const surfaceId = createMsg.createSurface.surfaceId;
  expect(OFFICIAL_UAX31_ID_RE.test(surfaceId)).toBe(true);
  expect(surfaceId).not.toContain('-');
  expect(uri).toBe(`a2ui://houjin-bangou/${expectedWorkflow}/${surfaceId}`);

  for (const token of forbiddenUriAndSurfaceTokens) {
    expect(uri).not.toContain(token);
    expect(surfaceId).not.toContain(token);
  }

  expect(updateCompMsg.updateComponents).toBeDefined();
  expect(updateCompMsg.updateComponents.surfaceId).toBe(surfaceId);

  expect(updateDataMsg.updateDataModel).toBeDefined();
  expect(updateDataMsg.updateDataModel.surfaceId).toBe(surfaceId);
  expect(updateDataMsg.updateDataModel.path).toBe('/');
  expect(updateDataMsg.updateDataModel.value).toBeTypeOf('object');
  expect(updateDataMsg.updateDataModel.value).not.toBeNull();
  expect(Array.isArray(updateDataMsg.updateDataModel.value)).toBe(false);

  const components = updateCompMsg.updateComponents.components;
  expect(components.length).toBeGreaterThan(0);

  // 3. Exclusive Basic Catalog component types, UAX #31 IDs, and unique IDs
  const byId = new Map<string, RawA2uiComponent>();
  for (const comp of components) {
    expect(EXPECTED_18_BASIC_COMPONENTS.has(comp.component)).toBe(true);
    expect(comp.component).not.toBe('Surface');
    expect(comp['@catalogId']).toBeUndefined();
    expect(OFFICIAL_UAX31_ID_RE.test(comp.id)).toBe(true);
    expect(comp.id).not.toContain('-');
    expect(byId.has(comp.id)).toBe(false);
    byId.set(comp.id, comp);
  }

  // Root component must exist
  expect(byId.has('root')).toBe(true);

  // Every Button.child must reference a valid Text/Icon component
  for (const comp of components) {
    if (comp.component === 'Button') {
      expect(typeof comp.child).toBe('string');
      const childComp = comp.child ? byId.get(comp.child) : undefined;
      expect(childComp).toBeDefined();
      expect(childComp?.component === 'Text' || childComp?.component === 'Icon').toBe(true);
    }
  }

  // 4. Independent graph checks: zero dangling refs, zero cycles, zero orphans
  const visited = new Set<string>();
  const activeStack = new Set<string>();
  function visit(nodeId: string): void {
    if (activeStack.has(nodeId)) {
      throw new Error(`Cycle detected in A2UI component graph at "${nodeId}"`);
    }
    const comp = byId.get(nodeId);
    if (!comp) {
      throw new Error(`Dangling component reference "${nodeId}"`);
    }
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    activeStack.add(nodeId);
    for (const childId of getChildReferences(comp)) {
      visit(childId);
    }
    activeStack.delete(nodeId);
  }
  visit('root');
  expect(visited.size).toBe(components.length);

  // 5. No literal "null"/"undefined" strings or trace/request IDs leaked
  const dataModel = updateDataMsg.updateDataModel.value as Record<string, unknown>;
  for (const s of collectAllStrings([components, dataModel])) {
    expect(s).not.toMatch(/\bnull\b/);
    expect(s).not.toMatch(/\bundefined\b/);
  }
  expect(JSON.stringify(result)).not.toMatch(
    /requestId|traceId|trace_id|request_id|internal_timestamp/i,
  );

  return {
    summaryText: textBlock?.text ?? '',
    structuredContent: structuredContent ?? {},
    surfaceId,
    uri,
    components,
    byId,
    dataModel,
  };
}

function collectSubtreeIds(
  startId: string,
  byId: Map<string, RawA2uiComponent>,
  acc = new Set<string>(),
): Set<string> {
  if (acc.has(startId)) return acc;
  acc.add(startId);
  const comp = byId.get(startId);
  if (!comp) return acc;
  for (const ref of getChildReferences(comp)) {
    collectSubtreeIds(ref, byId, acc);
  }
  return acc;
}

const dialect = new PgDialect();
const CORP_DATA_AS_OF = '2026-10-15';
const INVOICE_DATA_AS_OF = '2026-10-01';

const syntheticDbCorporations = [
  {
    corporateNumber: '9340001026142',
    datasetVersionId: 1,
    process: '11',
    name: 'スグクル株式会社',
    kind: '301',
    prefectureCode: '46',
    cityCode: '218',
    prefectureName: '鹿児島県',
    cityName: '霧島市',
    streetNumber: '国分中央一丁目２−３２',
    addressOutside: null,
    postCode: '8994332',
    assignmentDate: '2023-12-01',
    updateDate: '2026-07-15',
    changeDate: '2026-07-15',
    closeDate: null,
    closeCause: null,
    successorCorporateNumber: null,
    enName: 'Sugukuru Co., Ltd.',
    enPrefectureName: 'Kagoshima',
    enCityName: '1-2-32 Kokubuchuo, Kirishima-shi',
    enAddressOutside: null,
    furigana: 'スグクルカブシキガイシャ',
    hihyoji: '0',
  },
  {
    corporateNumber: '7000000000002',
    datasetVersionId: 1,
    process: '01',
    name: 'テスト物流有限会社',
    kind: '302',
    prefectureCode: '46',
    cityCode: '218',
    prefectureName: '鹿児島県',
    cityName: '霧島市',
    streetNumber: '国分中央一丁目',
    addressOutside: null,
    postCode: '8994332',
    assignmentDate: '2020-04-01',
    updateDate: '2026-05-01',
    changeDate: '2026-05-01',
    closeDate: null,
    closeCause: null,
    successorCorporateNumber: null,
    enName: null,
    enPrefectureName: null,
    enCityName: null,
    enAddressOutside: null,
    furigana: 'テストブツリュウユウゲンガイシャ',
    hihyoji: '1',
  },
  {
    corporateNumber: '6000000000003',
    datasetVersionId: 1,
    process: '21',
    name: '閉鎖承継テスト株式会社',
    kind: '301',
    prefectureCode: '46',
    cityCode: '218',
    prefectureName: '鹿児島県',
    cityName: '霧島市',
    streetNumber: '国分中央二丁目',
    addressOutside: null,
    postCode: '8994332',
    assignmentDate: '2018-04-01',
    updateDate: '2026-04-01',
    changeDate: '2026-04-01',
    closeDate: '2026-03-31',
    closeCause: '01',
    successorCorporateNumber: '9340001026142',
    enName: null,
    enPrefectureName: null,
    enCityName: null,
    enAddressOutside: null,
    furigana: 'ヘイサショウケイテストカブシキガイシャ',
    hihyoji: '0',
  },
  {
    corporateNumber: '2000000000002',
    datasetVersionId: 1,
    process: '01',
    name: '同名テスト株式会社',
    kind: '301',
    prefectureCode: '13',
    cityCode: '101',
    prefectureName: '東京都',
    cityName: '千代田区',
    streetNumber: '丸の内一丁目１−１',
    addressOutside: null,
    postCode: '1000005',
    assignmentDate: '2019-01-01',
    updateDate: '2026-06-01',
    changeDate: '2026-06-01',
    closeDate: null,
    closeCause: null,
    successorCorporateNumber: null,
    enName: null,
    enPrefectureName: null,
    enCityName: null,
    enAddressOutside: null,
    furigana: 'ドウメイテストカブシキガイシャ',
    hihyoji: '0',
  },
  {
    corporateNumber: '3000000000001',
    datasetVersionId: 1,
    process: '01',
    name: '同名テスト株式会社',
    kind: '301',
    prefectureCode: '27',
    cityCode: '100',
    prefectureName: '大阪府',
    cityName: '大阪市北区',
    streetNumber: '梅田一丁目１−１',
    addressOutside: null,
    postCode: '5300001',
    assignmentDate: '2019-02-01',
    updateDate: '2026-06-02',
    changeDate: '2026-06-02',
    closeDate: null,
    closeCause: null,
    successorCorporateNumber: null,
    enName: null,
    enPrefectureName: null,
    enCityName: null,
    enAddressOutside: null,
    furigana: 'ドウメイテストカブシキガイシャ',
    hihyoji: '0',
  },
  {
    corporateNumber: '4000000000000',
    datasetVersionId: 1,
    process: '01',
    name: '同名テスト商事株式会社',
    kind: '301',
    prefectureCode: '13',
    cityCode: '103',
    prefectureName: '東京都',
    cityName: '港区',
    streetNumber: '芝浦一丁目１−１',
    addressOutside: null,
    postCode: '1050023',
    assignmentDate: '2021-01-01',
    updateDate: '2026-06-03',
    changeDate: '2026-06-03',
    closeDate: null,
    closeCause: null,
    successorCorporateNumber: null,
    enName: null,
    enPrefectureName: null,
    enCityName: null,
    enAddressOutside: null,
    furigana: 'ドウメイテストショウジカブシキガイシャ',
    hihyoji: '0',
  },
];

const syntheticDbInvoices = [
  {
    registrationNumber: 'T9340001026142',
    sequenceNumber: 1,
    datasetVersionId: 2,
    process: '01',
    correct: '0',
    kind: '2',
    country: '1',
    latest: '1',
    registrationDate: '2023-10-01',
    updateDate: '2023-10-01',
    disposeDate: null,
    expireDate: null,
    cancelDate: null,
    legalName: 'スグクル株式会社',
    tradeName: null,
    kana: 'スグクルカブシキガイシャ',
    addressPrefecture: '鹿児島県',
    addressCity: '霧島市',
    addressDetail: '国分中央１丁目２−３２',
    headOfficeAddress: '鹿児島県霧島市国分中央１丁目２−３２',
    declaredAddress: null,
    domesticOfficeAddress: null,
  },
  // Sole proprietor (`kind === '1'`) with synthetic personal PII that MUST NEVER leak
  {
    registrationNumber: 'T1000000000001',
    sequenceNumber: 1,
    datasetVersionId: 2,
    process: '01',
    correct: '0',
    kind: '1',
    country: '1',
    latest: '1',
    registrationDate: '2023-10-01',
    updateDate: '2023-10-01',
    disposeDate: null,
    expireDate: null,
    cancelDate: null,
    legalName: '山田秘密太郎',
    tradeName: '秘密屋号ショップ',
    kana: 'ヤマダヒミツタロウ',
    addressPrefecture: '東京都',
    addressCity: '世田谷区',
    addressDetail: '秘密町９−９−９',
    headOfficeAddress: '東京都世田谷区秘密町９−９−９',
    declaredAddress: null,
    domesticOfficeAddress: null,
  },
  // Foreign corporation without a Japanese corporate number (5700150001234 fails corporate check digit)
  {
    registrationNumber: 'T5700150001234',
    sequenceNumber: 1,
    datasetVersionId: 2,
    process: '01',
    correct: '0',
    kind: '2',
    country: '2',
    latest: '1',
    registrationDate: '2024-01-01',
    updateDate: '2024-01-01',
    disposeDate: null,
    expireDate: null,
    cancelDate: null,
    legalName: 'Global Foreign Corp',
    tradeName: null,
    kana: 'グローバルフォーリン',
    addressPrefecture: null,
    addressCity: null,
    addressDetail: null,
    headOfficeAddress: '100 Market Street, San Francisco, CA',
    declaredAddress: null,
    domesticOfficeAddress: null,
  },
];

function createComplianceMockDb(): DbClient {
  return {
    select: (fields?: unknown) => ({
      from: (table?: unknown) => ({
        where: (cond?: unknown) => {
          const compiled = cond ? dialect.sqlToQuery(sql`${cond as SQL}`) : { sql: '', params: [] };

          if (
            table === datasetVersions ||
            (fields && typeof fields === 'object' && 'dataAsOf' in (fields as object))
          ) {
            const isInvoiceDataset = compiled.params.includes('nta_invoice_download');
            return {
              orderBy: () => ({
                limit: () =>
                  Promise.resolve([
                    {
                      id: isInvoiceDataset ? 2 : 1,
                      dataAsOf: isInvoiceDataset ? INVOICE_DATA_AS_OF : CORP_DATA_AS_OF,
                    },
                  ]),
              }),
            };
          }

          if (table === invoiceIssuers) {
            const regNum = compiled.params.find(
              (p): p is string => typeof p === 'string' && /^T\d{13}$/.test(p),
            );
            const matched = regNum
              ? syntheticDbInvoices.filter((r) => r.registrationNumber === regNum)
              : [];
            return Promise.resolve(matched);
          }

          if (table === corporateNumbers) {
            let rows = [...syntheticDbCorporations];

            if (
              compiled.sql.includes('"corporate_numbers"."corporate_number" = $') &&
              !compiled.sql.includes('"corporate_numbers"."corporate_number" in (')
            ) {
              const targetNum = compiled.params.find(
                (p): p is string => typeof p === 'string' && /^\d{13}$/.test(p),
              );
              if (targetNum) {
                rows = rows.filter((r) => r.corporateNumber === targetNum);
              }
            } else if (compiled.sql.includes('"corporate_numbers"."corporate_number" in (')) {
              const nums = new Set(
                compiled.params.filter(
                  (p): p is string => typeof p === 'string' && /^\d{13}$/.test(p),
                ),
              );
              rows = rows.filter((r) => nums.has(r.corporateNumber));
            } else {
              // Exclude stage1 corporate numbers when `corporate_number not in (...)` is present
              if (compiled.sql.includes('"corporate_numbers"."corporate_number" not in (')) {
                const excludedNums = new Set(
                  compiled.params.filter(
                    (p): p is string => typeof p === 'string' && /^\d{13}$/.test(p),
                  ),
                );
                rows = rows.filter((r) => !excludedNums.has(r.corporateNumber));
              }

              // Filter by prefecture if specified
              const prefMatch = compiled.params.find(
                (p): p is string => typeof p === 'string' && /^(0[1-9]|[1-3][0-9]|4[0-7])$/.test(p),
              );
              if (prefMatch && compiled.sql.includes('"corporate_numbers"."prefecture_code" = $')) {
                rows = rows.filter((r) => r.prefectureCode === prefMatch);
              }

              // Filter by name / pattern parameters
              const likePatterns = compiled.params.filter(
                (p): p is string => typeof p === 'string' && (p.startsWith('%') || p.endsWith('%')),
              );
              const exactNames = compiled.params.filter(
                (p): p is string =>
                  typeof p === 'string' &&
                  p.length > 0 &&
                  !p.startsWith('%') &&
                  !p.endsWith('%') &&
                  !/^\d+$/.test(p) &&
                  p !== '99',
              );

              if (likePatterns.length > 0) {
                const cores = likePatterns.map((p) => p.replace(/%/g, ''));
                rows = rows.filter((r) =>
                  cores.some((c) => r.name.includes(c) || (r.furigana ?? '').includes(c)),
                );
              } else if (exactNames.length > 0) {
                rows = rows.filter((r) => exactNames.some((n) => r.name === n || r.furigana === n));
              }
            }

            return {
              limit: (n: number) => Promise.resolve(rows.slice(0, n)),
              orderBy: () => ({
                limit: (n: number) => ({
                  offset: (o: number) => Promise.resolve(rows.slice(o, o + n)),
                }),
              }),
            };
          }

          return Promise.resolve([]);
        },
      }),
    }),
  } as unknown as DbClient;
}

function makeRawNtaCorp(overrides: Partial<Corporation> = {}): Corporation {
  return {
    sequence_number: 1,
    corporate_number: '9340001026142',
    process: '11',
    correct: '0',
    update_date: '2026-07-15',
    change_date: '2026-07-15',
    name: 'スグクル株式会社',
    name_image_id: '',
    kind: '301',
    prefecture_name: '鹿児島県',
    city_name: '霧島市',
    street_number: '国分中央一丁目２−３２',
    address_image_id: '',
    prefecture_code: '46',
    city_code: '218',
    post_code: '8994332',
    address_outside: '',
    address_outside_image_id: '',
    close_date: '',
    close_cause: '',
    successor_corporate_number: '',
    change_cause: '',
    assignment_date: '2023-12-01',
    latest: '1',
    en_name: 'Sugukuru Co., Ltd.',
    en_prefecture_name: 'Kagoshima',
    en_city_name: '1-2-32 Kokubuchuo, Kirishima-shi',
    en_address_outside: '',
    furigana: 'スグクルカブシキガイシャ',
    hihyoji: '0',
    ...overrides,
  };
}

function createComplianceMockNtaClient(): NtaClient {
  return {
    lookupByNumber: vi.fn(async ({ numbers }) => {
      const corps: Corporation[] = [];
      for (const num of numbers) {
        if (num === '9340001026142') {
          corps.push(makeRawNtaCorp());
        } else if (num === '6000000000003') {
          corps.push(
            makeRawNtaCorp({
              corporate_number: '6000000000003',
              process: '21',
              name: '閉鎖承継テスト株式会社',
              close_date: '2026-03-31',
              close_cause: '01',
              successor_corporate_number: '9340001026142',
              en_name: '',
              en_prefecture_name: '',
              en_city_name: '',
            }),
          );
        } else if (num === '7000000000002') {
          corps.push(
            makeRawNtaCorp({
              corporate_number: '7000000000002',
              process: '01',
              name: 'テスト物流有限会社',
              kind: '302',
              hihyoji: '1',
              en_name: '',
              en_prefecture_name: '',
              en_city_name: '',
            }),
          );
        }
      }
      if (corps.length === 0) {
        return Result.err(NtaApiError.fromHttpStatus(404));
      }
      return Result.ok({
        header: {
          lastUpdateDate: CORP_DATA_AS_OF,
          count: corps.length,
          divideNumber: 1,
          divideSize: 1,
        },
        corporations: corps,
      });
    }),
    searchByName: vi.fn(async ({ name, address }) => {
      if (name.includes('存在しない')) {
        return Result.ok({
          header: { lastUpdateDate: CORP_DATA_AS_OF, count: 0, divideNumber: 1, divideSize: 1 },
          corporations: [],
        });
      }
      if (name.includes('同名テスト')) {
        return Result.ok({
          header: { lastUpdateDate: CORP_DATA_AS_OF, count: 2, divideNumber: 1, divideSize: 1 },
          corporations: [
            makeRawNtaCorp({
              corporate_number: '2000000000002',
              name: '同名テスト株式会社',
              prefecture_name: '東京都',
              city_name: '千代田区',
              street_number: '丸の内一丁目１−１',
              prefecture_code: '13',
              post_code: '1000005',
              en_name: '',
              en_prefecture_name: '',
              en_city_name: '',
            }),
            makeRawNtaCorp({
              corporate_number: '3000000000001',
              name: '同名テスト株式会社',
              prefecture_name: '大阪府',
              city_name: '大阪市北区',
              street_number: '梅田一丁目１−１',
              prefecture_code: '27',
              post_code: '5300001',
              en_name: '',
              en_prefecture_name: '',
              en_city_name: '',
            }),
          ],
        });
      }
      if (name.includes('多数件')) {
        const list = Array.from({ length: 5 }, (_, i) => {
          const body12 = String(100000000001 + i).padStart(12, '0');
          return makeRawNtaCorp({
            corporate_number: `${computeCheckDigit(body12)}${body12}`,
            name: `多数件テスト株式会社${i + 1}`,
            prefecture_code: address ?? '13',
            prefecture_name: address === '46' ? '鹿児島県' : '東京都',
          });
        });
        return Result.ok({
          header: { lastUpdateDate: CORP_DATA_AS_OF, count: 5, divideNumber: 1, divideSize: 1 },
          corporations: list,
        });
      }
      if (name.includes('スグクル')) {
        return Result.ok({
          header: { lastUpdateDate: CORP_DATA_AS_OF, count: 1, divideNumber: 1, divideSize: 1 },
          corporations: [makeRawNtaCorp()],
        });
      }
      return Result.err(NtaApiError.fromHttpStatus(404));
    }),
    ping: vi.fn(async () => Result.ok(true as const)),
  };
}

async function createConnectedDbClient(): Promise<Client> {
  const db = createComplianceMockDb();
  const server = createServer({
    dbProvider: new DbCorporateDataProvider(db),
    invoiceDbProvider: new DbInvoiceDataProvider(db),
    dataSource: 'db',
  });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'a2ui-compliance-db-client', version: '1.0.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  await client.listTools();
  return client;
}

async function createConnectedWebApiClient(): Promise<Client> {
  const server = createServer({
    ntaClient: createComplianceMockNtaClient(),
    dataSource: 'web-api',
  });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'a2ui-compliance-web-client', version: '1.0.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  await client.listTools();
  return client;
}

describe('A2UI embedded resource is opt-in (ChatGPT file-approval prompt regression)', () => {
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [
    { name: 'lookup_corporate_by_number', arguments: { corporate_number: '9340001026142' } },
    { name: 'search_corporate_by_name', arguments: { name: 'スグクル' } },
    { name: 'lookup_invoice_issuer', arguments: { registration_number: 'T9340001026142' } },
    {
      name: 'verify_counterparty',
      arguments: { name: 'スグクル株式会社', corporate_number: '9340001026142' },
    },
    { name: 'enrich_corporate_batch', arguments: { items: [{ name: 'スグクル株式会社' }] } },
  ];

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(calls)('$name returns only text content by default', async (call) => {
    vi.stubEnv('A2UI_EMBEDDED_RESOURCE', undefined);
    const client = await createConnectedDbClient();
    const res = await client.callTool(call);

    expect(res.isError).not.toBe(true);
    expect((res.content as Array<{ type: string }>).map((c) => c.type)).toEqual(['text']);
    expect(res.structuredContent).toBeDefined();
  });
});

describe('A2UI v1.0 Black-Box MCP Compliance & Acceptance Suite', () => {
  beforeEach(() => {
    vi.stubEnv('A2UI_EMBEDDED_RESOURCE', 'true');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('1. lookup_corporate_by_number (DB & Web-API modes)', () => {
    it('emits valid A2UI for active, closed+successor, and outdated-address corporations in DB mode', async () => {
      const client = await createConnectedDbClient();

      // Active corporation
      const activeRes = await client.callTool({
        name: 'lookup_corporate_by_number',
        arguments: { corporate_number: '9340001026142' },
      });
      const activeA2ui = assertValidA2uiCallToolResult(activeRes, 'corporate-card', [
        '9340001026142',
        'スグクル',
      ]);
      expect(activeA2ui.summaryText).toContain(NTA_CORPORATE_HOST_ATTRIBUTION);
      expect(activeA2ui.byId.has('action_invoice_btn')).toBe(true);
      expect(activeA2ui.byId.has('action_similar_btn')).toBe(true);
      expect(activeA2ui.byId.has('action_history_btn')).toBe(true);
      expect(activeA2ui.byId.has('closure_column')).toBe(false);
      expect(activeA2ui.byId.has('address_outdated_row')).toBe(false);

      // Closed corporation with successor
      const closedRes = await client.callTool({
        name: 'lookup_corporate_by_number',
        arguments: { corporate_number: '6000000000003' },
      });
      const closedA2ui = assertValidA2uiCallToolResult(closedRes, 'corporate-card');
      const succBtn = closedA2ui.byId.get('inspect_successor_btn');
      expect(succBtn?.component).toBe('Button');
      expect(succBtn?.action?.event?.name).toBe('lookup_corporate_by_number');
      expect(
        (closedA2ui.dataModel['corporation'] as Record<string, unknown>)[
          'successor_corporate_number'
        ],
      ).toBe('9340001026142');

      // Outdated address warning (hihyoji=1)
      const outdatedRes = await client.callTool({
        name: 'lookup_corporate_by_number',
        arguments: { corporate_number: '7000000000002' },
      });
      const outdatedA2ui = assertValidA2uiCallToolResult(outdatedRes, 'corporate-card');
      expect(outdatedA2ui.byId.has('address_outdated_row')).toBe(true);
    });

    it('emits valid A2UI for active, closed+successor, and outdated-address corporations in Web-API mode', async () => {
      const client = await createConnectedWebApiClient();

      for (const corporate_number of ['9340001026142', '6000000000003', '7000000000002']) {
        const res = await client.callTool({
          name: 'lookup_corporate_by_number',
          arguments: { corporate_number },
        });
        const a2ui = assertValidA2uiCallToolResult(res, 'corporate-card', [corporate_number]);
        expect(a2ui.summaryText).toContain(NTA_CORPORATE_WEB_API_ATTRIBUTION);
      }
    });
  });

  describe('2. lookup_invoice_issuer (DB mode + Web-API error isolation)', () => {
    it('emits valid A2UI for corporation (with drill-down), not_found, and future reference_date', async () => {
      const client = await createConnectedDbClient();

      // Corporation with drill-down button
      const corpRes = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T9340001026142', reference_date: '2026-09-01' },
      });
      const corpA2ui = assertValidA2uiCallToolResult(corpRes, 'invoice-card', [
        'T9340001026142',
        '9340001026142',
        'スグクル',
      ]);
      expect(corpA2ui.summaryText).toContain(NTA_INVOICE_HOST_ATTRIBUTION);
      expect(corpA2ui.summaryText).toContain(INVOICE_TAX_DISCLAIMER);
      const drillBtn = corpA2ui.byId.get('drill_corp_btn');
      expect(drillBtn?.component).toBe('Button');
      expect(drillBtn?.action?.event?.name).toBe('lookup_corporate_by_number');
      expect(corpA2ui.byId.has('future_warning_row')).toBe(false);

      // Future reference_date > invoice data_as_of (2026-10-01)
      const futureRes = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T9340001026142', reference_date: '2026-12-01' },
      });
      const futureA2ui = assertValidA2uiCallToolResult(futureRes, 'invoice-card');
      expect(futureA2ui.byId.has('future_warning_row')).toBe(true);
      const futureInv = futureA2ui.dataModel['invoice'] as Record<string, unknown>;
      expect(String(futureInv['reference_date_future_notice'])).toContain('2026-12-01');

      // Not found (domain success response, NOT isError)
      const nfRes = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T9999999999999' },
      });
      const nfA2ui = assertValidA2uiCallToolResult(nfRes, 'invoice-card', ['T9999999999999']);
      expect(nfA2ui.byId.has('not_found_row')).toBe(true);
      expect(nfA2ui.byId.has('drill_corp_btn')).toBe(false);
    });

    it('enforces strict PII masking for individual issuers across updateDataModel, updateComponents, uri, and surfaceId', async () => {
      const client = await createConnectedDbClient();

      const res = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T1000000000001' },
      });
      const a2ui = assertValidA2uiCallToolResult(res, 'invoice-card', [
        'T1000000000001',
        '山田',
        '秘密',
        '世田谷区',
      ]);

      const inv = a2ui.dataModel['invoice'] as Record<string, unknown>;
      expect(inv['business_type']).toBe('individual');
      expect(inv['corporate_name']).toBeNull();
      expect(inv['location_display']).toBeNull();
      expect(inv['country_label']).toBeNull();

      expect(a2ui.byId.has('privacy_notice_row')).toBe(true);
      expect(a2ui.byId.has('fact_corporate_name')).toBe(false);
      expect(a2ui.byId.has('fact_location')).toBe(false);
      expect(a2ui.byId.has('fact_country')).toBe(false);
      expect(a2ui.byId.has('drill_corp_btn')).toBe(false);

      const serializedAll = JSON.stringify(res);
      expect(serializedAll).not.toContain('山田秘密太郎');
      expect(serializedAll).not.toContain('秘密屋号ショップ');
      expect(serializedAll).not.toContain('世田谷区');
      expect(serializedAll).not.toContain('秘密町');
    });
  });

  describe('3. verify_counterparty (DB & Web-API modes)', () => {
    it('emits valid A2UI for verified, discrepancy_detected, ambiguous, individual PII masking, and foreign non-corp-num corporation in DB mode', async () => {
      const client = await createConnectedDbClient();

      // 1. verified
      const verifiedRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: 'スグクル(株)',
          address: '鹿児島県霧島市国分中央1-2-32',
          corporate_number: '9340001026142',
          registration_number: 'T9340001026142',
          reference_date: '2026-09-01',
        },
      });
      const verifiedA2ui = assertValidA2uiCallToolResult(verifiedRes, 'counterparty-card', [
        '9340001026142',
        'T9340001026142',
        'スグクル',
      ]);
      expect((verifiedA2ui.structuredContent as Record<string, unknown>)['overall_status']).toBe(
        'verified',
      );
      expect(verifiedA2ui.byId.has('field_match_column')).toBe(true);
      expect(verifiedA2ui.byId.has('corp_info_column')).toBe(true);
      expect(verifiedA2ui.byId.has('invoice_column')).toBe(true);

      // 2. discrepancy_detected (closed corporation with successor + mismatched address)
      const discRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '閉鎖承継テスト株式会社',
          address: '東京都渋谷区1-1-1',
          corporate_number: '6000000000003',
        },
      });
      const discA2ui = assertValidA2uiCallToolResult(discRes, 'counterparty-card');
      expect((discA2ui.structuredContent as Record<string, unknown>)['overall_status']).toBe(
        'discrepancy_detected',
      );
      expect(discA2ui.byId.has('findings_list')).toBe(true);
      expect(discA2ui.byId.has('lineage_column')).toBe(true);
      expect(discA2ui.byId.has('inspect_successor_btn')).toBe(true);

      // 3. ambiguous candidates
      const ambRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: { name: '同名テスト株式会社' },
      });
      const ambA2ui = assertValidA2uiCallToolResult(ambRes, 'counterparty-card');
      expect((ambA2ui.structuredContent as Record<string, unknown>)['overall_status']).toBe(
        'ambiguous',
      );
      expect(ambA2ui.byId.has('candidates_list')).toBe(true);
      expect(ambA2ui.byId.has('candidate_drill_btn')).toBe(true);
      expect((ambA2ui.dataModel['candidates'] as unknown[]).length).toBeGreaterThanOrEqual(2);

      // 4. individual PII masking (even when paired with input name/address)
      const indRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '山田秘密太郎',
          address: '東京都世田谷区秘密町9-9-9',
          registration_number: 'T1000000000001',
          reference_date: '2026-09-01',
        },
      });
      const indA2ui = assertValidA2uiCallToolResult(indRes, 'counterparty-card', [
        'T1000000000001',
        '山田',
        '秘密',
        '世田谷区',
      ]);
      const indInput = indA2ui.dataModel['input'] as Record<string, unknown>;
      expect(indInput['name']).toBeNull();
      expect(indInput['address']).toBeNull();
      const indInv = indA2ui.dataModel['invoice'] as Record<string, unknown>;
      expect(indInv['corporate_name']).toBeNull();
      expect(indInv['location_display']).toBeNull();
      expect(indInv['country_label']).toBeNull();
      expect(indA2ui.byId.has('privacy_notice_row')).toBe(true);
      expect(indA2ui.byId.has('field_match_column')).toBe(false);
      expect(indA2ui.byId.has('corp_info_column')).toBe(false);
      const indJson = JSON.stringify(indRes);
      expect(indJson).not.toContain('山田秘密太郎');
      expect(indJson).not.toContain('秘密屋号ショップ');
      expect(indJson).not.toContain('秘密町');
      expect(indJson).not.toContain('世田谷区');

      // 5. non-corporate-number foreign corporation (`business_type: 'corporation'`, `corporate_resolution: 'not_applicable'`)
      const foreignRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: 'Global Foreign Corp',
          address: '100 Market Street, San Francisco, CA',
          registration_number: 'T5700150001234',
          reference_date: '2026-09-01',
        },
      });
      const foreignA2ui = assertValidA2uiCallToolResult(foreignRes, 'counterparty-card');
      expect(foreignA2ui.structuredContent['corporate_resolution']).toBe('not_applicable');
      expect(
        (foreignA2ui.structuredContent['invoice'] as Record<string, unknown>)['business_type'],
      ).toBe('corporation');
      const foreignInv = foreignA2ui.dataModel['invoice'] as Record<string, unknown>;
      expect(foreignInv['corporate_name']).toBe('Global Foreign Corp');
      expect(foreignInv['country_label']).toBe('特定国外事業者');
      expect(foreignA2ui.byId.has('field_match_column')).toBe(true);
      expect(foreignA2ui.byId.has('invoice_column')).toBe(true);
    });

    it('emits valid A2UI in Web-API mode (verified + unavailable_in_web_api + ambiguous)', async () => {
      const client = await createConnectedWebApiClient();

      const verifiedRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: 'スグクル株式会社',
          corporate_number: '9340001026142',
          registration_number: 'T9340001026142',
        },
      });
      const verifiedA2ui = assertValidA2uiCallToolResult(verifiedRes, 'counterparty-card');
      expect(verifiedA2ui.byId.has('invoice_unavailable_text')).toBe(true);

      const ambRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: { name: '同名テスト株式会社' },
      });
      const ambA2ui = assertValidA2uiCallToolResult(ambRes, 'counterparty-card');
      expect(ambA2ui.byId.has('candidates_list')).toBe(true);
    });
  });

  describe('4. search_corporate_by_name (DB & Web-API modes)', () => {
    it('emits valid A2UI with pagination next_page_btn, total_count: null, and empty results in DB mode', async () => {
      const client = await createConnectedDbClient();

      // Populated results with pagination (3 matching rows in 46/13/27 when querying 同名テスト, limit: 2 -> hasNext=true -> total_count: null)
      const pagedRes = await client.callTool({
        name: 'search_corporate_by_name',
        arguments: { name: '同名テスト', prefecture: '13', limit: 1 },
      });
      const pagedA2ui = assertValidA2uiCallToolResult(pagedRes, 'search-results', ['同名テスト']);
      expect(pagedA2ui.structuredContent['total_count']).toBeNull();
      expect(pagedA2ui.structuredContent['next_cursor']).toEqual(expect.any(String));

      const nextBtn = pagedA2ui.byId.get('next_page_btn');
      expect(nextBtn?.component).toBe('Button');
      expect(nextBtn?.action?.event?.name).toBe('search_corporate_by_name_next');
      expect(nextBtn?.action?.event?.context).toEqual({
        name: { '@path': '/summary/next_name' },
        prefecture: { '@path': '/summary/next_prefecture' },
        limit: { '@path': '/summary/next_limit' },
        cursor: { '@path': '/summary/next_cursor' },
      });
      const summary = pagedA2ui.dataModel['summary'] as Record<string, unknown>;
      expect(summary['next_name']).toBe('同名テスト');
      expect(summary['next_prefecture']).toBe('13');
      expect(summary['next_limit']).toBe(1);
      expect(summary['next_cursor']).toBe(pagedA2ui.structuredContent['next_cursor']);

      // Empty results
      const emptyRes = await client.callTool({
        name: 'search_corporate_by_name',
        arguments: { name: '存在しない架空会社XYZ' },
      });
      const emptyA2ui = assertValidA2uiCallToolResult(emptyRes, 'search-results');
      expect(emptyA2ui.structuredContent['results']).toEqual([]);
      expect(emptyA2ui.byId.has('empty_notice_row')).toBe(true);
      expect(emptyA2ui.byId.has('results_list')).toBe(false);
      expect(emptyA2ui.byId.has('next_page_btn')).toBe(false);
    });

    it('emits valid A2UI with pagination and empty results in Web-API mode', async () => {
      const client = await createConnectedWebApiClient();

      const pagedRes = await client.callTool({
        name: 'search_corporate_by_name',
        arguments: { name: '多数件', prefecture: '46', limit: 2 },
      });
      const pagedA2ui = assertValidA2uiCallToolResult(pagedRes, 'search-results', ['多数件']);
      expect(pagedA2ui.byId.has('results_list')).toBe(true);
      const nextBtn = pagedA2ui.byId.get('next_page_btn');
      expect(nextBtn?.component).toBe('Button');
      expect(nextBtn?.action?.event?.context).toEqual({
        name: { '@path': '/summary/next_name' },
        prefecture: { '@path': '/summary/next_prefecture' },
        limit: { '@path': '/summary/next_limit' },
        cursor: { '@path': '/summary/next_cursor' },
      });

      const emptyRes = await client.callTool({
        name: 'search_corporate_by_name',
        arguments: { name: '存在しない架空法人' },
      });
      const emptyA2ui = assertValidA2uiCallToolResult(emptyRes, 'search-results');
      expect(emptyA2ui.byId.has('empty_notice_row')).toBe(true);
    });
  });

  describe('5. enrich_corporate_batch (DB & Web-API modes)', () => {
    it('emits valid A2UI for mixed batch (matched, ambiguous with candidate drill-downs, not_found, invalid_input with zero dead buttons) in DB mode', async () => {
      const client = await createConnectedDbClient();

      const res = await client.callTool({
        name: 'enrich_corporate_batch',
        arguments: {
          items: [
            { name: 'スグクル株式会社' },
            { name: '同名テスト株式会社' },
            { name: '存在しない架空商事株式会社' },
            { corporate_number: 'T9340001026142' },
          ],
        },
      });
      const a2ui = assertValidA2uiCallToolResult(res, 'batch-results', [
        'スグクル',
        '9340001026142',
      ]);

      const sc = a2ui.structuredContent as {
        summary_counts: {
          matched: number;
          ambiguous: number;
          not_found: number;
          invalid_input: number;
        };
      };
      expect(sc.summary_counts).toEqual({
        total: 4,
        matched: 1,
        ambiguous: 1,
        not_found: 1,
        invalid_input: 1,
      });

      // Item 0 (matched): drill button present
      const item0Buttons = [...collectSubtreeIds('batch_item_0_card', a2ui.byId)].filter(
        (id) => a2ui.byId.get(id)?.component === 'Button',
      );
      expect(item0Buttons).toEqual(['batch_item_0_drill_btn']);

      // Item 1 (ambiguous): candidate drill-down buttons present
      const item1Buttons = [...collectSubtreeIds('batch_item_1_card', a2ui.byId)].filter(
        (id) => a2ui.byId.get(id)?.component === 'Button',
      );
      expect(item1Buttons.length).toBeGreaterThanOrEqual(2);
      for (const btnId of item1Buttons) {
        expect(a2ui.byId.get(btnId)?.action?.event?.name).toBe('lookup_corporate_by_number');
      }

      // Item 2 (not_found) & Item 3 (invalid_input): zero dead buttons
      const item2Buttons = [...collectSubtreeIds('batch_item_2_card', a2ui.byId)].filter(
        (id) => a2ui.byId.get(id)?.component === 'Button',
      );
      const item3Buttons = [...collectSubtreeIds('batch_item_3_card', a2ui.byId)].filter(
        (id) => a2ui.byId.get(id)?.component === 'Button',
      );
      expect(item2Buttons).toEqual([]);
      expect(item3Buttons).toEqual([]);
    });

    it('emits valid A2UI for mixed batch in Web-API mode', async () => {
      const client = await createConnectedWebApiClient();

      const res = await client.callTool({
        name: 'enrich_corporate_batch',
        arguments: {
          items: [
            { corporate_number: '9340001026142' },
            { name: '同名テスト株式会社' },
            { name: '存在しない架空商事株式会社' },
            { corporate_number: '1111111111111' },
          ],
        },
      });
      const a2ui = assertValidA2uiCallToolResult(res, 'batch-results');
      const item2Buttons = [...collectSubtreeIds('batch_item_2_card', a2ui.byId)].filter(
        (id) => a2ui.byId.get(id)?.component === 'Button',
      );
      const item3Buttons = [...collectSubtreeIds('batch_item_3_card', a2ui.byId)].filter(
        (id) => a2ui.byId.get(id)?.component === 'Button',
      );
      expect(item2Buttons).toEqual([]);
      expect(item3Buttons).toEqual([]);
    });
  });

  describe('6. Backward Compatibility, Non-UI Isolation, Error Responses & Unique surfaceId', () => {
    it('keeps resources/list to 2 ui:// HTML resources and retains _meta.ui.resourceUri on tools/list', async () => {
      const client = await createConnectedDbClient();

      const resourcesRes = await client.listResources();
      expect(resourcesRes.resources).toHaveLength(2);
      expect(resourcesRes.resources.map((r) => r.uri).sort()).toEqual([
        'ui://corporate-card/mcp-app.html',
        'ui://search-results/mcp-app.html',
      ]);

      const toolsRes = await client.listTools();
      for (const toolName of [
        'lookup_corporate_by_number',
        'lookup_invoice_issuer',
        'verify_counterparty',
      ]) {
        const tool = toolsRes.tools.find((t) => t.name === toolName);
        expect((tool?._meta?.['ui'] as { resourceUri?: string } | undefined)?.resourceUri).toBe(
          'ui://corporate-card/mcp-app.html',
        );
      }
      for (const toolName of ['search_corporate_by_name', 'enrich_corporate_batch']) {
        const tool = toolsRes.tools.find((t) => t.name === toolName);
        expect((tool?._meta?.['ui'] as { resourceUri?: string } | undefined)?.resourceUri).toBe(
          'ui://search-results/mcp-app.html',
        );
      }
    });

    it('does NOT emit A2UI resources on non-UI tools (validate_corporate_number, normalize_company_name)', async () => {
      const client = await createConnectedDbClient();

      const valRes = await client.callTool({
        name: 'validate_corporate_number',
        arguments: { corporate_number: '9340001026142' },
      });
      expect(valRes.isError).toBeFalsy();
      expect(valRes.content as unknown[]).toHaveLength(1);
      expect((valRes.content as Array<{ type: string }>)[0]?.type).toBe('text');

      const normRes = await client.callTool({
        name: 'normalize_company_name',
        arguments: { raw_name: '（株）スグクル' },
      });
      expect(normRes.isError).toBeFalsy();
      expect(normRes.content as unknown[]).toHaveLength(1);
      expect((normRes.content as Array<{ type: string }>)[0]?.type).toBe('text');
    });

    it('does NOT emit A2UI resources on error responses (isError: true)', async () => {
      const dbClient = await createConnectedDbClient();
      const webClient = await createConnectedWebApiClient();

      const invalidCorpRes = await dbClient.callTool({
        name: 'lookup_corporate_by_number',
        arguments: { corporate_number: '1111111111111' },
      });
      expect(invalidCorpRes.isError).toBe(true);
      expect(invalidCorpRes.structuredContent).toBeUndefined();
      expect(invalidCorpRes.content as unknown[]).toHaveLength(1);

      const invalidInvRes = await dbClient.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T123' },
      });
      expect(invalidInvRes.isError).toBe(true);
      expect(invalidInvRes.structuredContent).toBeUndefined();
      expect(invalidInvRes.content as unknown[]).toHaveLength(1);

      const webInvRes = await webClient.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T9340001026142' },
      });
      expect(webInvRes.isError).toBe(true);
      expect(webInvRes.structuredContent).toBeUndefined();
      expect(webInvRes.content as unknown[]).toHaveLength(1);
    });

    it('generates unique surfaceIds across consecutive calls to the same tool', async () => {
      const client = await createConnectedDbClient();

      const res1 = await client.callTool({
        name: 'lookup_corporate_by_number',
        arguments: { corporate_number: '9340001026142' },
      });
      const res2 = await client.callTool({
        name: 'lookup_corporate_by_number',
        arguments: { corporate_number: '9340001026142' },
      });

      const a2ui1 = assertValidA2uiCallToolResult(res1, 'corporate-card');
      const a2ui2 = assertValidA2uiCallToolResult(res2, 'corporate-card');
      expect(a2ui1.surfaceId).not.toBe(a2ui2.surfaceId);
      expect(a2ui1.uri).not.toBe(a2ui2.uri);
    });
  });
});
