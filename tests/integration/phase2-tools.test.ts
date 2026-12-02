/**
 * Phase 2 (`v1.3.0`) MCP Tools Integration Tests:
 *   - `verify_counterparty` (Host DB mode & Local Web-API mode)
 *   - `enrich_corporate_batch` (Host DB mode & Local Web-API mode)
 *
 * All synthetic test records; zero real PII.
 * Always calls `await client.listTools()` before `callTool` so the MCP SDK's AJV
 * `outputSchema` validator verifies every `structuredContent` payload.
 */

import { describe, it, expect, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { registerAllTools } from '../../src/tools/index.js';
import { DbCorporateDataProvider } from '../../src/repository/corporate-repository.js';
import { DbInvoiceDataProvider } from '../../src/repository/invoice-repository.js';
import { computeCheckDigit } from '../../src/domain/check-digit.js';
import { NtaApiError, RateLimitError } from '../../src/lib/errors.js';
import { Result } from '../../src/lib/result.js';
import type { NtaClient } from '../../src/api/nta-client.js';
import type { McpLogger } from '../../src/lib/mcp-logger.js';
import type { DbClient } from '../../src/db/client.js';
import { corporateNumbers, datasetVersions, invoiceIssuers } from '../../src/db/schema.js';

const dialect = new PgDialect();

describe('Phase 2 Tools Integration (`verify_counterparty` & `enrich_corporate_batch`)', () => {
  const corporateAsOf = '2026-10-15';
  const invoiceAsOf = '2026-10-01';

  const syntheticCorporations = [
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
      furigana: 'スグクル',
      hihyoji: '0',
    },
    {
      corporateNumber: '7000000000002',
      datasetVersionId: 1,
      process: '01',
      name: '免税テスト有限会社',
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
      furigana: 'メンゼイテスト',
      hihyoji: '1',
    },
    {
      corporateNumber: '6000000000003',
      datasetVersionId: 1,
      process: '21',
      name: '旧テスト合併消滅株式会社',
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
      furigana: 'キュウテストガッペイショウメツ',
      hihyoji: '0',
    },
  ];

  const syntheticInvoices = [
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
    // Sole proprietor (`kind === '1'`, non-corporate T-number)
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
      legalName: 'テスト個人氏名',
      tradeName: 'テスト個人屋号',
      kana: 'テストコジンシメイ',
      addressPrefecture: '東京都',
      addressCity: '世田谷区',
      addressDetail: 'テスト町１−１',
      headOfficeAddress: '東京都世田谷区テスト町１−１',
      declaredAddress: null,
      domesticOfficeAddress: null,
    },
    // Unincorporated association (`kind === '2'`, `declaredAddress` set -> `business_type === 'other'`)
    {
      registrationNumber: 'T2000000000009',
      sequenceNumber: 1,
      datasetVersionId: 2,
      process: '01',
      correct: '0',
      kind: '2',
      country: '1',
      latest: '1',
      registrationDate: '2024-04-01',
      updateDate: '2024-04-01',
      disposeDate: null,
      expireDate: null,
      cancelDate: null,
      legalName: 'テスト任意団体協議会',
      tradeName: null,
      kana: 'テストニンイダンタイキョウギカイ',
      addressPrefecture: '東京都',
      addressCity: '千代田区',
      addressDetail: '霞が関１丁目２−３',
      headOfficeAddress: null,
      declaredAddress: '東京都千代田区霞が関一丁目２−３',
      domesticOfficeAddress: null,
    },
  ];

  function createSpyLogger(): {
    logger: McpLogger;
    entries: Array<{ level: string; event: string; data?: Record<string, unknown> }>;
  } {
    const entries: Array<{ level: string; event: string; data?: Record<string, unknown> }> = [];
    let currentLevel: Parameters<McpLogger['setLevel']>[0] = 'info';
    const record =
      (level: string) =>
      (event: string, data?: Record<string, unknown>): void => {
        entries.push({ level, event, data });
      };
    return {
      entries,
      logger: {
        setLevel: (lvl) => {
          currentLevel = lvl;
        },
        getLevel: () => currentLevel,
        log: (lvl, event, data) => {
          entries.push({ level: lvl, event, data });
        },
        debug: record('debug'),
        info: record('info'),
        warn: record('warn'),
        warning: record('warning'),
        error: record('error'),
      },
    };
  }

  function createPhase2MockDb(corporateQueryCounter?: { count: number }): DbClient {
    return {
      select: (fields?: unknown) => ({
        from: (table?: unknown) => ({
          where: (cond?: unknown) => {
            const compiled = cond
              ? dialect.sqlToQuery(sql`${cond as SQL}`)
              : { sql: '', params: [] };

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
                        dataAsOf: isInvoiceDataset ? invoiceAsOf : corporateAsOf,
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
                ? syntheticInvoices.filter((r) => r.registrationNumber === regNum)
                : [];
              return Promise.resolve(matched);
            }

            if (table === corporateNumbers) {
              if (corporateQueryCounter) corporateQueryCounter.count++;
              let rows = syntheticCorporations;
              // Handle lookupByNumber (`"corporate_numbers"."corporate_number" = $...`)
              if (
                compiled.sql.includes('"corporate_numbers"."corporate_number" = $') &&
                !compiled.sql.includes('"corporate_numbers"."corporate_number" in (')
              ) {
                const targetNum = compiled.params.find(
                  (p): p is string => typeof p === 'string' && /^\d{13}$/.test(p),
                );
                if (targetNum) {
                  rows = syntheticCorporations.filter((r) => r.corporateNumber === targetNum);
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

  async function setupDbClient(corporateQueryCounter?: { count: number }) {
    const db = createPhase2MockDb(corporateQueryCounter);
    const spy = createSpyLogger();
    const server = new McpServer({ name: 'test-phase2-db', version: '1.3.0' });
    registerAllTools(server, {
      dbProvider: new DbCorporateDataProvider(db),
      invoiceDbProvider: new DbInvoiceDataProvider(db),
      dataSource: 'db',
      logger: spy.logger,
    });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    await client.listTools();
    return { client, logEntries: spy.entries };
  }

  async function setupWebApiClient(ntaClient: NtaClient) {
    const spy = createSpyLogger();
    const server = new McpServer({ name: 'test-phase2-web', version: '1.3.0' });
    registerAllTools(server, {
      ntaClient,
      dataSource: 'web-api',
      logger: spy.logger,
    });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    await client.listTools();
    return { client, logEntries: spy.entries };
  }

  describe('verify_counterparty (Host DB mode)', () => {
    it('verifies active corporation + normalized address + active JCT registration on reference_date with zero query logging', async () => {
      const { client, logEntries } = await setupDbClient();
      const res = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: 'スグクル(株)',
          address: '〒899-4332 鹿児島県霧島市国分中央1-2-32 スグクルビル3F',
          corporate_number: '9340001026142',
          registration_number: 'T9340001026142',
          reference_date: '2026-09-15',
        },
      });

      expect(res.isError).toBeUndefined();
      const sc = res.structuredContent as Record<string, unknown>;
      expect(sc['overall_status']).toBe('verified');
      expect(sc['corporate_resolution']).toBe('resolved');
      expect((sc['name_match'] as Record<string, unknown>)['status']).toBe('normalized_match');
      expect((sc['address_match'] as Record<string, unknown>)['status']).toBe('normalized_match');
      expect((sc['invoice'] as Record<string, unknown>)['was_registered_on_reference_date']).toBe(
        true,
      );
      expect(sc['reference_date_after_data_as_of']).toBe(false);
      expect(sc['corporate_data_as_of']).toBe(corporateAsOf);
      expect(sc['invoice_data_as_of']).toBe(invoiceAsOf);

      // Verify zero query inputs in application logs
      const serializedLogs = JSON.stringify(logEntries);
      expect(serializedLogs).not.toContain('スグクル');
      expect(serializedLogs).not.toContain('9340001026142');
      expect(serializedLogs).not.toContain('霧島市');
    });

    it('protects sole-proprietor PII (`individual`): skips corporate DB search, masks input echo, and omits name/address/country', async () => {
      const corpCounter = { count: 0 };
      const { client, logEntries } = await setupDbClient(corpCounter);

      const res = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: 'テスト個人氏名',
          address: '東京都世田谷区テスト町1-1',
          registration_number: 'T1000000000001',
          reference_date: '2026-09-01',
        },
      });

      expect(res.isError).toBeUndefined();
      // Zero queries to `corporate_numbers` table!
      expect(corpCounter.count).toBe(0);

      const sc = res.structuredContent as Record<string, unknown>;
      expect(sc['overall_status']).toBe('verified');
      expect(sc['corporate_resolution']).toBe('not_applicable');
      expect(sc['corporation']).toBeNull();

      const inputEcho = sc['input'] as Record<string, unknown>;
      expect(inputEcho['name']).toBeNull();
      expect(inputEcho['address']).toBeNull();
      expect(inputEcho['registration_number']).toBe('T1000000000001');

      const inv = sc['invoice'] as Record<string, unknown>;
      expect(inv['business_type']).toBe('individual');
      expect(inv['country']).toBeNull();
      expect(inv['corporate_name']).toBeNull();
      expect(inv['location']).toBeNull();

      const fullPayload = JSON.stringify(res);
      expect(fullPayload).not.toContain('テスト個人氏名');
      expect(fullPayload).not.toContain('テスト個人屋号');
      expect(fullPayload).not.toContain('世田谷区');
      expect(JSON.stringify(logEntries)).not.toContain('テスト個人');
    });

    it('compares unincorporated association (`other`, `kind === "2"`) against invoice published name & location when corporate_number is omitted', async () => {
      const { client } = await setupDbClient();
      const res = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: 'テスト任意団体協議会',
          address: '東京都千代田区霞ケ関1-2-3',
          registration_number: 'T2000000000009',
          reference_date: '2026-09-01',
        },
      });

      expect(res.isError).toBeUndefined();
      const sc = res.structuredContent as Record<string, unknown>;
      expect(sc['overall_status']).toBe('verified');
      expect(sc['corporate_resolution']).toBe('not_applicable');
      expect((sc['invoice'] as Record<string, unknown>)['business_type']).toBe('other');
      expect((sc['name_match'] as Record<string, unknown>)['status']).toBe('exact');
      expect((sc['address_match'] as Record<string, unknown>)['status']).toBe('normalized_match');
    });

    it('suppresses partial corporate search and masks input when non-corporate T-number is `not_found` without corporate keyword', async () => {
      const corpCounter = { count: 0 };
      const { client } = await setupDbClient(corpCounter);

      const res = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '山田 太郎',
          address: '東京都杉並区1-1-1',
          registration_number: 'T3000000000007',
        },
      });

      expect(res.isError).toBeUndefined();
      expect(corpCounter.count).toBe(0);
      const sc = res.structuredContent as Record<string, unknown>;
      expect(sc['overall_status']).toBe('not_found');
      expect(sc['corporate_resolution']).toBe('not_applicable');
      expect((sc['input'] as Record<string, unknown>)['name']).toBeNull();
      expect((sc['input'] as Record<string, unknown>)['address']).toBeNull();
      expect(JSON.stringify(res)).not.toContain('山田 太郎');
    });

    it('does NOT drop `overall_status` to `attention_required` when auto-derived T-number is `not_found` and `reference_date` is omitted, vs explicit `registration_number`', async () => {
      const { client } = await setupDbClient();

      // 1. Omitted registration_number & omitted reference_date -> verified (tax-exempt / non-JCT corp is normal)
      const autoRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '免税テスト有限会社',
          corporate_number: '7000000000002',
        },
      });
      const autoSc = autoRes.structuredContent as Record<string, unknown>;
      expect((autoSc['invoice'] as Record<string, unknown>)['lookup_source']).toBe(
        'derived_from_corporate_number',
      );
      expect((autoSc['invoice'] as Record<string, unknown>)['status']).toBe('not_found');
      expect(autoSc['overall_status']).toBe('verified');

      // 2. Explicit registration_number='T7000000000002' returning not_found -> attention_required
      const explicitRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '免税テスト有限会社',
          corporate_number: '7000000000002',
          registration_number: 'T7000000000002',
        },
      });
      const explicitSc = explicitRes.structuredContent as Record<string, unknown>;
      expect(explicitSc['overall_status']).toBe('attention_required');
    });

    it('traces `successor_corporation` on closed entity and `predecessor_corporation` on former merged name, and compares `reference_date_after_data_as_of` against `invoice_data_as_of`', async () => {
      const { client } = await setupDbClient();

      // A. Closed corporation -> traces surviving successor `9340001026142`
      const closedRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          corporate_number: '6000000000003',
        },
      });
      const closedSc = closedRes.structuredContent as Record<string, unknown>;
      expect(closedSc['overall_status']).toBe('discrepancy_detected');
      expect(
        (closedSc['successor_corporation'] as Record<string, unknown>)['corporate_number'],
      ).toBe('9340001026142');

      // B. Surviving corporate_number + former merged company name -> predecessor_match + reference_date (2026-10-10) > invoice_data_as_of (2026-10-01)
      const predRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '旧テスト合併消滅株式会社',
          corporate_number: '9340001026142',
          reference_date: '2026-10-10',
        },
      });
      const predSc = predRes.structuredContent as Record<string, unknown>;
      expect(predSc['overall_status']).toBe('attention_required');
      expect((predSc['name_match'] as Record<string, unknown>)['status']).toBe('predecessor_match');
      expect(
        (predSc['predecessor_corporation'] as Record<string, unknown>)['corporate_number'],
      ).toBe('6000000000003');
      // 2026-10-10 is BEFORE corporate_data_as_of (2026-10-15) but AFTER invoice_data_as_of (2026-10-01)!
      expect(predSc['reference_date_after_data_as_of']).toBe(true);
    });

    it('returns INVALID_INPUT on impossible calendar date, check-digit error, or empty input', async () => {
      const { client } = await setupDbClient();

      const badDate = await client.callTool({
        name: 'verify_counterparty',
        arguments: { corporate_number: '9340001026142', reference_date: '2026-02-30' },
      });
      expect(badDate.isError).toBe(true);

      const badCheck = await client.callTool({
        name: 'verify_counterparty',
        arguments: { corporate_number: '9340001026149' },
      });
      expect(badCheck.isError).toBe(true);

      const onlyAddress = await client.callTool({
        name: 'verify_counterparty',
        arguments: { address: '鹿児島県霧島市' },
      });
      expect(onlyAddress.isError).toBe(true);
    });
  });

  describe('verify_counterparty (Local Web-API mode)', () => {
    it('blocks external `/4/name` call and returns DATA_UNAVAILABLE for non-corporate T-number without corporate keyword, and returns `data_as_of: null` on `http_404`', async () => {
      const searchSpy = vi.fn(async () => Result.err(NtaApiError.fromHttpStatus(404)));
      const lookupSpy = vi.fn(async () => Result.err(NtaApiError.fromHttpStatus(404)));
      const ntaClient: NtaClient = {
        lookupByNumber: lookupSpy,
        searchByName: searchSpy,
        ping: vi.fn(async () => Result.ok(true as const)),
      };
      const { client } = await setupWebApiClient(ntaClient);

      // 1. Non-corporate T-number + personal name -> DATA_UNAVAILABLE, zero external API calls!
      const blocked = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '佐藤 花子',
          registration_number: 'T1000000000001',
        },
      });
      expect(blocked.isError).toBe(true);
      expect(JSON.stringify(blocked)).toContain('DATA_UNAVAILABLE');
      expect(searchSpy).not.toHaveBeenCalled();
      expect(lookupSpy).not.toHaveBeenCalled();

      // 2. Corporate lookup returning http_404 -> data_as_of: null passes AJV schema!
      const notFound = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          corporate_number: '9340001026142',
        },
      });
      expect(notFound.isError).toBeUndefined();
      const sc = notFound.structuredContent as Record<string, unknown>;
      expect(sc['overall_status']).toBe('not_found');
      expect(sc['data_as_of']).toBeNull();
    });
  });

  describe('enrich_corporate_batch (Host DB & Local Web-API modes)', () => {
    it('processes up to 20 items in DB mode, rejects >20 items, and rejects T-numbers & check-digit errors per item', async () => {
      const { client, logEntries } = await setupDbClient();

      // 21 items -> Zod validation error
      const tooMany = await client.callTool({
        name: 'enrich_corporate_batch',
        arguments: {
          items: Array.from({ length: 21 }, (_, i) => ({ name: `テスト企業${i}株式会社` })),
        },
      });
      expect(tooMany.isError).toBe(true);

      // 20 items batch including exact, Zengin, English, check-digit error, T-number in name, and T-number in corporate_number
      const items = [
        { name: 'スグクル株式会社' },
        { name: 'ｶ)ｽｸﾞｸﾙ' },
        { name: 'Sugukuru Co., Ltd.' },
        { corporate_number: '9340001026142', name: '（株）スグクル' },
        { corporate_number: '9340001026149' }, // check-digit mismatch -> invalid_input
        { name: 'T9340001026142' }, // T-number in name -> invalid_input
        { corporate_number: 'T9340001026142' }, // T-number in corporate_number -> invalid_input
        { name: '存在しない架空商事株式会社' }, // not_found
        ...Array.from({ length: 12 }, () => ({ name: 'スグクル株式会社' })),
      ];
      expect(items).toHaveLength(20);

      const res = await client.callTool({
        name: 'enrich_corporate_batch',
        arguments: { items },
      });
      expect(res.isError).toBeUndefined();

      const sc = res.structuredContent as {
        items: Array<{ index: number; status: string; notes: string[] }>;
        summary_counts: {
          total: number;
          matched: number;
          ambiguous: number;
          not_found: number;
          invalid_input: number;
        };
      };
      expect(sc.summary_counts).toEqual({
        total: 20,
        matched: 16,
        ambiguous: 0,
        not_found: 1,
        invalid_input: 3,
      });
      expect(sc.items[4]?.status).toBe('invalid_input');
      expect(sc.items[5]?.status).toBe('invalid_input');
      expect(sc.items[5]?.notes[0]).toContain('T番号');
      expect(sc.items[6]?.status).toBe('invalid_input');
      expect(sc.items[7]?.status).toBe('not_found');

      expect(JSON.stringify(logEntries)).not.toContain('スグクル');
    });

    it('chunks `/4/num` by 10, deduplicates `/4/name` (`mode: "2"`), and honors AbortSignal & RateLimitError in Web-API mode', async () => {
      // Generate 12 valid 13-digit corporate numbers using computeCheckDigit
      const validNums = Array.from({ length: 12 }, (_, idx) => {
        const body12 = String(100000000001 + idx).padStart(12, '0');
        return `${computeCheckDigit(body12)}${body12}`;
      });
      const lookupChunks: string[][] = [];
      const searchCalls: string[] = [];

      const ntaClient: NtaClient = {
        lookupByNumber: vi.fn(async ({ numbers }) => {
          lookupChunks.push(numbers);
          return Result.ok({
            header: {
              lastUpdateDate: '2026-10-15',
              count: 1,
              divideNumber: 1,
              divideSize: 1,
            },
            corporations: numbers.slice(0, 1).map((num: string) => ({
              sequence_number: 1,
              corporate_number: num,
              process: '01',
              correct: '0' as const,
              update_date: '2026-07-15',
              change_date: '2026-07-15',
              name: `テスト法人${num}`,
              name_image_id: '',
              kind: '301',
              prefecture_name: '東京都',
              city_name: '千代田区',
              street_number: '丸の内１−１',
              address_image_id: '',
              prefecture_code: '13',
              city_code: '101',
              post_code: '1000005',
              address_outside: '',
              address_outside_image_id: '',
              close_date: '',
              close_cause: '',
              successor_corporate_number: '',
              change_cause: '',
              assignment_date: '2020-01-01',
              latest: '1' as const,
              en_name: '',
              en_prefecture_name: '',
              en_city_name: '',
              en_address_outside: '',
              furigana: 'テストホウジン',
              hihyoji: '0' as const,
            })),
          });
        }),
        searchByName: vi.fn(async ({ name, mode }) => {
          expect(mode).toBe('2');
          searchCalls.push(name);
          return Result.err(NtaApiError.fromHttpStatus(404));
        }),
        ping: vi.fn(async () => Result.ok(true as const)),
      };

      const { client } = await setupWebApiClient(ntaClient);
      const res = await client.callTool({
        name: 'enrich_corporate_batch',
        arguments: {
          items: [
            ...validNums.map((corporate_number) => ({ corporate_number })),
            { name: '株式会社重複クエリ' },
            { name: '（株）重複クエリ' }, // same core -> deduplicated in searchCache!
          ],
        },
      });

      expect(res.isError).toBeUndefined();
      expect(lookupChunks).toHaveLength(2);
      expect(lookupChunks[0]).toHaveLength(10);
      expect(lookupChunks[1]).toHaveLength(2);
      expect(searchCalls).toEqual(['重複クエリ']);

      // RateLimitError -> RATE_LIMITED
      const rateLimitedClient: NtaClient = {
        lookupByNumber: vi.fn(async () => {
          throw new RateLimitError('Too many requests', 1000);
        }),
        searchByName: vi.fn(async () => {
          throw new RateLimitError('Too many requests', 1000);
        }),
        ping: vi.fn(async () => Result.ok(true as const)),
      };
      const { client: rlClient } = await setupWebApiClient(rateLimitedClient);
      const rlRes = await rlClient.callTool({
        name: 'enrich_corporate_batch',
        arguments: { items: [{ name: 'スグクル株式会社' }] },
      });
      expect(rlRes.isError).toBe(true);
      expect(JSON.stringify(rlRes)).toContain('RATE_LIMITED');

      // AbortSignal cancellation stops remaining NTA search calls mid-batch
      const abortCtrl = new AbortController();
      let searchCountBeforeAbort = 0;
      const abortingNtaClient: NtaClient = {
        lookupByNumber: vi.fn(async () => Result.err(NtaApiError.fromHttpStatus(404))),
        searchByName: vi.fn(async () => {
          searchCountBeforeAbort++;
          abortCtrl.abort();
          return Result.err(NtaApiError.fromHttpStatus(404));
        }),
        ping: vi.fn(async () => Result.ok(true as const)),
      };
      const { client: abortClient } = await setupWebApiClient(abortingNtaClient);
      await expect(
        abortClient.callTool(
          {
            name: 'enrich_corporate_batch',
            arguments: {
              items: [
                { name: '一社目テスト株式会社' },
                { name: '二社目テスト株式会社' },
                { name: '三社目テスト株式会社' },
              ],
            },
          },
          undefined,
          { signal: abortCtrl.signal },
        ),
      ).rejects.toThrow();
      expect(searchCountBeforeAbort).toBe(1);
    });
  });
});
