/**
 * Phase 2 (`v1.3.0`) MCP Tools Integration Tests:
 *   - `verify_counterparty` (Host DB mode & Local Web-API mode)
 *   - `enrich_corporate_batch` (Host DB mode & Local Web-API mode)
 *
 * All synthetic test records; zero real PII.
 * Always calls `await client.listTools()` before `callTool` so the MCP SDK's AJV
 * `outputSchema` validator verifies every `structuredContent` payload.
 */

import { PassThrough } from 'node:stream';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../../src/db/schema.js';
import { runMigrateCli } from '../../src/db/migrate.js';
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
    // Synthetic future registration date (`registrationDate > invoiceAsOf '2026-10-01'`)
    {
      registrationNumber: 'T9990000000031',
      sequenceNumber: 1,
      datasetVersionId: 2,
      process: '01',
      correct: '0',
      kind: '2',
      country: '1',
      latest: '1',
      registrationDate: '2026-10-15',
      updateDate: '2026-09-25',
      disposeDate: null,
      expireDate: null,
      cancelDate: null,
      legalName: '合成新規予定団体',
      tradeName: null,
      kana: 'ゴウセイシンキヨテイダンタイ',
      addressPrefecture: '東京都',
      addressCity: '千代田区',
      addressDetail: '丸の内１丁目１−１',
      headOfficeAddress: null,
      declaredAddress: '東京都千代田区丸の内一丁目１−１',
      domesticOfficeAddress: null,
    },
    // Synthetic future expiration date (`expireDate > invoiceAsOf '2026-10-01'`)
    {
      registrationNumber: 'T9990000000032',
      sequenceNumber: 1,
      datasetVersionId: 2,
      process: '03',
      correct: '0',
      kind: '2',
      country: '1',
      latest: '1',
      registrationDate: '2023-10-01',
      updateDate: '2026-09-25',
      disposeDate: null,
      expireDate: '2026-11-01',
      cancelDate: null,
      legalName: '合成失効予定団体',
      tradeName: null,
      kana: 'ゴウセイシッコウヨテイダンタイ',
      addressPrefecture: '東京都',
      addressCity: '千代田区',
      addressDetail: '丸の内１丁目１−１',
      headOfficeAddress: null,
      declaredAddress: '東京都千代田区丸の内一丁目１−１',
      domesticOfficeAddress: null,
    },
    // Synthetic future cancellation date (`cancelDate > invoiceAsOf '2026-10-01'`)
    {
      registrationNumber: 'T9990000000033',
      sequenceNumber: 1,
      datasetVersionId: 2,
      process: '04',
      correct: '0',
      kind: '2',
      country: '1',
      latest: '1',
      registrationDate: '2023-10-01',
      updateDate: '2026-09-25',
      disposeDate: null,
      expireDate: null,
      cancelDate: '2026-10-20',
      legalName: '合成取消予定団体',
      tradeName: null,
      kana: 'ゴウセイトリケシヨテイダンタイ',
      addressPrefecture: '東京都',
      addressCity: '千代田区',
      addressDetail: '丸の内１丁目１−１',
      headOfficeAddress: null,
      declaredAddress: '東京都千代田区丸の内一丁目１−１',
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

    it('detects discrepancy when a corporate_number or corporate legal-entity name is paired with a sole-proprietor T-number, while still masking PII', async () => {
      const corpCounter = { count: 0 };
      const { client } = await setupDbClient(corpCounter);

      // 1. Corporate number + sole-proprietor T-number -> discrepancy_detected (NOT verified!)
      const resCorpNum = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: 'テスト個人氏名',
          address: '東京都世田谷区テスト町1-1',
          corporate_number: '9340001026142',
          registration_number: 'T1000000000001',
        },
      });
      expect(resCorpNum.isError).toBeUndefined();
      expect(corpCounter.count).toBe(0);
      const sc1 = resCorpNum.structuredContent as Record<string, unknown>;
      expect(sc1['overall_status']).toBe('discrepancy_detected');
      expect((sc1['input'] as Record<string, unknown>)['name']).toBeNull();
      expect((sc1['input'] as Record<string, unknown>)['address']).toBeNull();
      expect(JSON.stringify(resCorpNum)).not.toContain('テスト個人氏名');

      // 2. Corporate legal-entity name (`株式会社...`) + sole-proprietor T-number -> discrepancy_detected without echoing input name
      const resCorpName = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '株式会社なりすましテスト',
          registration_number: 'T1000000000001',
        },
      });
      expect(resCorpName.isError).toBeUndefined();
      const sc2 = resCorpName.structuredContent as Record<string, unknown>;
      expect(sc2['overall_status']).toBe('discrepancy_detected');
      expect((sc2['input'] as Record<string, unknown>)['name']).toBeNull();
      expect(JSON.stringify(resCorpName)).not.toContain('株式会社なりすましテスト');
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

    it('emits non-breaking findings notices for future registration, expiration, and cancellation dates without changing status enums', async () => {
      const { client } = await setupDbClient();

      const regRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '合成新規予定団体',
          registration_number: 'T9990000000031',
          reference_date: '2026-10-01',
        },
      });
      expect(regRes.isError).toBeUndefined();
      const regSc = regRes.structuredContent as {
        invoice: { status: string };
        findings: string[];
      };
      expect(regSc.invoice.status).toBe('registered');
      expect(regSc.findings.join('\n')).toContain('登録予定日');

      const expRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '合成失効予定団体',
          registration_number: 'T9990000000032',
          reference_date: '2026-10-01',
        },
      });
      expect(expRes.isError).toBeUndefined();
      const expSc = expRes.structuredContent as {
        invoice: { status: string };
        findings: string[];
      };
      expect(expSc.invoice.status).toBe('registered');
      expect(expSc.findings.join('\n')).toContain('失効予定日（2026-11-01）');

      const canRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '合成取消予定団体',
          registration_number: 'T9990000000033',
          reference_date: '2026-10-01',
        },
      });
      expect(canRes.isError).toBeUndefined();
      const canSc = canRes.structuredContent as {
        invoice: { status: string };
        findings: string[];
      };
      expect(canSc.invoice.status).toBe('registered');
      expect(canSc.findings.join('\n')).toContain('取消予定日（2026-10-20）');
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

      // 3. Pure-Latin company name (`SUBARU`) where target='3' returns http_404 falls back to target='1' and resolves `株式会社ＳＵＢＡＲＵ`
      const latinTargets: Array<{ name: string; target: string }> = [];
      const latinNtaClient: NtaClient = {
        lookupByNumber: vi.fn(async () => Result.err(NtaApiError.fromHttpStatus(404))),
        searchByName: vi.fn(async ({ name, target }) => {
          latinTargets.push({ name, target });
          if (target === '3') {
            return Result.err(NtaApiError.fromHttpStatus(404));
          }
          return Result.ok({
            header: { lastUpdateDate: '2026-10-15', count: 1, divideNumber: 1, divideSize: 1 },
            corporations: [
              {
                sequence_number: 1,
                corporate_number: '9340001026142',
                process: '01',
                correct: '0' as const,
                update_date: '2026-07-15',
                change_date: '2026-07-15',
                name: '株式会社ＳＵＢＡＲＵ',
                name_image_id: '',
                kind: '301',
                prefecture_name: '東京都',
                city_name: '渋谷区',
                street_number: '恵比寿一丁目２０番８号',
                address_image_id: '',
                prefecture_code: '13',
                city_code: '113',
                post_code: '1508554',
                address_outside: '',
                address_outside_image_id: '',
                close_date: '',
                close_cause: '',
                successor_corporate_number: '',
                change_cause: '',
                assignment_date: '2015-10-05',
                latest: '1' as const,
                en_name: '',
                en_prefecture_name: '',
                en_city_name: '',
                en_address_outside: '',
                furigana: 'スバル',
                hihyoji: '0' as const,
              },
            ],
          });
        }),
        ping: vi.fn(async () => Result.ok(true as const)),
      };
      const { client: latinClient } = await setupWebApiClient(latinNtaClient);

      const verifyLatin = await latinClient.callTool({
        name: 'verify_counterparty',
        arguments: { name: 'SUBARU' },
      });
      expect(verifyLatin.isError).toBeUndefined();
      expect(
        (verifyLatin.structuredContent as Record<string, unknown>)['corporate_resolution'],
      ).toBe('resolved');
      expect(latinTargets.map((t) => t.target)).toEqual(['3', '1']);

      latinTargets.length = 0;
      const batchLatin = await latinClient.callTool({
        name: 'enrich_corporate_batch',
        arguments: { items: [{ name: 'SUBARU' }] },
      });
      expect(batchLatin.isError).toBeUndefined();
      const batchSc = batchLatin.structuredContent as {
        summary_counts: { matched: number };
      };
      expect(batchSc.summary_counts.matched).toBe(1);
      expect(latinTargets.map((t) => t.target)).toEqual(['3', '1']);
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

// ============================================================================
// Real PostgreSQL 16 Integration & Query Planner Verification (CI / Local DB)
// ============================================================================

const HAS_REAL_DB = Boolean(process.env['TEST_DATABASE_URL'] || process.env['DATABASE_URL']);
const BASE_DB_URL =
  process.env['TEST_DATABASE_URL'] ||
  process.env['DATABASE_URL'] ||
  'postgres://test:test@localhost:55069/test';
const PHASE2_TEST_DB_NAME = 'test_phase2_tools';

function buildIsolatedDbUrl(baseUrl: string, dbName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

describe.skipIf(!HAS_REAL_DB)(
  'Phase 2 Live PostgreSQL 16 Integration & Index Plan Verification',
  () => {
    const { Pool } = pg;
    const isolatedUrl = buildIsolatedDbUrl(BASE_DB_URL, PHASE2_TEST_DB_NAME);
    let adminPool: pg.Pool;
    let pool: pg.Pool;
    let db: DbClient;

    beforeAll(async () => {
      adminPool = new Pool({ connectionString: BASE_DB_URL, max: 2 });
      await adminPool.query(`DROP DATABASE IF EXISTS ${PHASE2_TEST_DB_NAME} WITH (FORCE);`);
      await adminPool.query(`CREATE DATABASE ${PHASE2_TEST_DB_NAME};`);

      const sink = new PassThrough();
      sink.resume();
      const migrateExit = await runMigrateCli({ connectionString: isolatedUrl }, sink);
      expect(migrateExit).toBe(0);

      pool = new Pool({ connectionString: isolatedUrl, max: 4 });
      db = drizzle(pool, { schema }) as DbClient;

      await db.insert(datasetVersions).values([
        {
          id: 1,
          sourceType: 'nta_corporate_download',
          dataAsOf: '2026-10-15',
          status: 'active',
          recordCount: 3,
        },
        {
          id: 2,
          sourceType: 'nta_invoice_download',
          dataAsOf: '2026-10-01',
          status: 'active',
          recordCount: 2,
        },
      ]);

      await db.insert(corporateNumbers).values([
        {
          corporateNumber: '9340001026142',
          datasetVersionId: 1,
          process: '11',
          correct: '0',
          updateDate: '2026-07-15',
          changeDate: '2026-07-15',
          name: 'スグクル株式会社',
          kind: '301',
          prefectureName: '鹿児島県',
          cityName: '霧島市',
          streetNumber: '国分中央一丁目２−３２',
          prefectureCode: '46',
          cityCode: '218',
          postCode: '8994332',
          assignmentDate: '2023-12-01',
          latest: '1',
          enName: 'Sugukuru Co., Ltd.',
          enPrefectureName: 'Kagoshima',
          enCityName: '1-2-32 Kokubuchuo, Kirishima-shi',
          furigana: 'スグクル',
          hihyoji: '0',
        },
        {
          corporateNumber: '6000000000003',
          datasetVersionId: 1,
          process: '21',
          correct: '0',
          updateDate: '2026-04-01',
          changeDate: '2026-04-01',
          name: '旧テスト合併消滅株式会社',
          kind: '301',
          prefectureName: '鹿児島県',
          cityName: '霧島市',
          streetNumber: '国分中央二丁目',
          prefectureCode: '46',
          cityCode: '218',
          postCode: '8994332',
          closeDate: '2026-03-31',
          closeCause: '01',
          successorCorporateNumber: '9340001026142',
          assignmentDate: '2018-04-01',
          latest: '1',
          furigana: 'キュウテストガッペイショウメツ',
          hihyoji: '0',
        },
        {
          corporateNumber: '5000000000004',
          datasetVersionId: 1,
          process: '01',
          correct: '0',
          updateDate: '2026-06-01',
          changeDate: '2026-06-01',
          name: '京都テスト株式会社',
          kind: '301',
          prefectureName: '京都府',
          cityName: '京都市中京区',
          streetNumber: '二条殿町５５１',
          prefectureCode: '26',
          cityCode: '104',
          postCode: '6040845',
          assignmentDate: '2021-05-01',
          latest: '1',
          furigana: 'キョウトテスト',
          hihyoji: '0',
        },
      ]);

      await db.insert(invoiceIssuers).values([
        {
          sequenceNumber: '1',
          registrationNumber: 'T9340001026142',
          datasetVersionId: 2,
          process: '01',
          correct: '0',
          kind: '2',
          country: '1',
          latest: '1',
          registrationDate: '2023-10-01',
          updateDate: '2023-10-01',
          headOfficeAddress: '鹿児島県霧島市国分中央１丁目２−３２',
          kana: 'スグクル',
          legalName: 'スグクル株式会社',
        },
        {
          sequenceNumber: '2',
          registrationNumber: 'T1000000000001',
          datasetVersionId: 2,
          process: '01',
          correct: '0',
          kind: '1',
          country: null,
          latest: '1',
          registrationDate: '2023-10-01',
          updateDate: '2023-10-01',
          headOfficeAddress: null,
          kana: null,
          legalName: null,
        },
      ]);
    });

    afterAll(async () => {
      if (pool) await pool.end();
      if (adminPool) {
        await adminPool.query(`DROP DATABASE IF EXISTS ${PHASE2_TEST_DB_NAME} WITH (FORCE);`);
        await adminPool.end();
      }
    });

    it('executes verify_counterparty (predecessor lineage, Kyoto Tori-na, floor suffix, sole-proprietor gate) and enrich_corporate_batch against real PostgreSQL with index-backed Stage 1 plans', async () => {
      const nopLogger: McpLogger = {
        setLevel: () => {},
        getLevel: () => 'info',
        log: () => {},
        debug: () => {},
        info: () => {},
        warn: () => {},
        warning: () => {},
        error: () => {},
      };
      const server = new McpServer({ name: 'live-pg-phase2', version: '1.3.0' });
      registerAllTools(server, {
        dbProvider: new DbCorporateDataProvider(db),
        invoiceDbProvider: new DbInvoiceDataProvider(db),
        dataSource: 'db',
        logger: nopLogger,
      });
      const client = new Client({ name: 'live-pg-client', version: '1.0.0' });
      const [ct, st] = InMemoryTransport.createLinkedPair();
      await Promise.all([server.connect(st), client.connect(ct)]);
      await client.listTools();

      // 1. Merger predecessor reverse lookup + space-separated floor suffix on real Postgres
      const predRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '（株）旧テスト合併消滅',
          address: '鹿児島県霧島市国分中央1-2-32 3F',
          corporate_number: '9340001026142',
          reference_date: '2026-09-15',
        },
      });
      expect(predRes.isError).toBeUndefined();
      const predSc = predRes.structuredContent as Record<string, unknown>;
      expect(predSc['overall_status']).toBe('attention_required');
      expect((predSc['name_match'] as Record<string, unknown>)['status']).toBe('predecessor_match');
      expect((predSc['address_match'] as Record<string, unknown>)['status']).toBe(
        'normalized_match',
      );
      expect(
        (predSc['predecessor_corporation'] as Record<string, unknown>)['corporate_number'],
      ).toBe('6000000000003');

      // 2. Kyoto street-grid address resolution on real Postgres
      const kyotoRes = await client.callTool({
        name: 'verify_counterparty',
        arguments: {
          name: '京都テスト株式会社',
          address: '京都府京都市中京区烏丸通御池上る二条殿町551',
        },
      });
      expect(kyotoRes.isError).toBeUndefined();
      expect((kyotoRes.structuredContent as Record<string, unknown>)['overall_status']).toBe(
        'verified',
      );

      // 3. Batch enrichment across Stage 0, Stage 1 name IN, Stage 1 furigana IN (Zengin & spelled-out kana), and Stage 2 en_name trigram
      const batchRes = await client.callTool({
        name: 'enrich_corporate_batch',
        arguments: {
          items: [
            { corporate_number: '9340001026142' },
            { name: '（株）スグクル' },
            { name: 'ｶ)ｽｸﾞｸﾙ' },
            { name: 'ｶﾌﾞｼｷｶﾞｲｼｬ ｷｮｳﾄﾃｽﾄ' },
            { name: 'Sugukuru Co., Ltd.' },
          ],
        },
      });
      expect(batchRes.isError).toBeUndefined();
      const batchSc = batchRes.structuredContent as {
        summary_counts: { total: number; matched: number };
      };
      expect(batchSc.summary_counts).toEqual({
        total: 5,
        matched: 5,
        ambiguous: 0,
        not_found: 0,
        invalid_input: 0,
      });

      // 4. Verify PostgreSQL planner can use `idx_corporate_numbers_name` and partial index `idx_corporate_numbers_furigana`
      //    (Use `(dataset_version_id + 0) = $1` so tiny-table cost ties do not pick `idx_corporate_numbers_version` instead)
      const pgClient = await pool.connect();
      try {
        await pgClient.query('BEGIN');
        await pgClient.query('SET LOCAL enable_seqscan = off');
        const explainName = await pgClient.query<{ 'QUERY PLAN': unknown }>(
          `EXPLAIN (FORMAT JSON) SELECT * FROM corporate_numbers WHERE (dataset_version_id + 0) = $1 AND (process IS NULL OR process <> '99') AND name = ANY($2::text[]) LIMIT 500`,
          [1, ['スグクル株式会社', '京都テスト株式会社']],
        );
        const explainNameText = JSON.stringify(explainName.rows);
        expect(explainNameText).toContain('idx_corporate_numbers_name');

        const explainFuri = await pgClient.query<{ 'QUERY PLAN': unknown }>(
          `EXPLAIN (FORMAT JSON) SELECT * FROM corporate_numbers WHERE (dataset_version_id + 0) = $1 AND (process IS NULL OR process <> '99') AND furigana IS NOT NULL AND furigana = ANY($2::text[]) LIMIT 500`,
          [1, ['スグクル', 'キョウトテスト']],
        );
        const explainFuriText = JSON.stringify(explainFuri.rows);
        expect(explainFuriText).toContain('idx_corporate_numbers_furigana');
        await pgClient.query('ROLLBACK');
      } finally {
        pgClient.release();
      }
    });
  },
);
