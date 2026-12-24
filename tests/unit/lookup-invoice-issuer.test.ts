/**
 * Unit tests for lookup_invoice_issuer tool
 *
 * 根拠 / Source:
 *   docs/plan/corp-check-interface-v1.md §1.3, §3.1, §4, §6.1, §6.2
 *   実装指示書v1 §5(B5):
 *     - 入力形式チェック (T + 13桁数字、実在するカレンダー日付 YYYY-MM-DD、strict schema)
 *     - 個人事業者の場合は氏名・屋号・所在地を返却しない
 *     - not_found は status: not_found で返し、isError: false
 *     - サーバーログに入力された登録番号を記録しない（マスキング）
 *     - 出典表示と税務免責事項を必須で含める
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerLookupInvoiceIssuerTool } from '../../src/tools/lookup-invoice-issuer.js';
import { normalizeAndValidateCorporateNumber } from '../../src/domain/check-digit.js';
import { normalizeAndValidateInvoiceNumber } from '../../src/domain/invoice-number.js';
import type {
  DbInvoiceDataProvider,
  LookupInvoiceIssuerResult,
} from '../../src/repository/invoice-repository.js';
import type { McpLogger } from '../../src/lib/mcp-logger.js';
import { Result } from '../../src/lib/result.js';
import {
  NTA_INVOICE_HOST_ATTRIBUTION,
  INVOICE_TAX_DISCLAIMER,
} from '../../src/lib/tool-response.js';

describe('lookup_invoice_issuer tool unit tests', () => {
  let mockLogger: McpLogger;
  let loggedPayloads: Array<{ level: string; msg: string; data?: unknown }>;

  beforeEach(() => {
    loggedPayloads = [];
    mockLogger = {
      setLevel: vi.fn(),
      getLevel: vi.fn().mockReturnValue('info'),
      log: vi.fn((level: string, msg: string, data?: unknown) => {
        loggedPayloads.push({ level, msg, data });
      }),
      debug: vi.fn((msg: string, data?: unknown) => {
        loggedPayloads.push({ level: 'debug', msg, data });
      }),
      info: vi.fn((msg: string, data?: unknown) => {
        loggedPayloads.push({ level: 'info', msg, data });
      }),
      warn: vi.fn((msg: string, data?: unknown) => {
        loggedPayloads.push({ level: 'warn', msg, data });
      }),
      warning: vi.fn((msg: string, data?: unknown) => {
        loggedPayloads.push({ level: 'warning', msg, data });
      }),
      error: vi.fn((msg: string, data?: unknown) => {
        loggedPayloads.push({ level: 'error', msg, data });
      }),
    };
  });

  async function createTestClient(deps: {
    invoiceDbProvider?: DbInvoiceDataProvider;
    dataSource?: 'db' | 'web-api';
  }) {
    const server = new McpServer({ name: 'test-server', version: '1.0.0' });
    registerLookupInvoiceIssuerTool(server, {
      invoiceDbProvider: deps.invoiceDbProvider,
      dataSource: deps.dataSource ?? 'db',
      logger: mockLogger,
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);

    const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
    await client.connect(clientTransport);
    // 常に listTools を先行実行し、SDK Client 側の outputSchema AJV 検証を有効化する
    await client.listTools();

    return client;
  }

  describe('入力バリデーション & strict schema', () => {
    it('Tなしの13桁数字の場合はエラーを返すこと', async () => {
      const client = await createTestClient({});
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: '1234567890123' },
      });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      const text = (result.content as Array<{ text: string }>)[0]?.text;
      expect(text).toContain('登録番号は T + 半角数字13桁です');

      const logString = JSON.stringify(loggedPayloads);
      expect(logString).not.toContain('1234567890123');
    });

    it('小文字 t の場合はエラーを返すこと', async () => {
      const client = await createTestClient({});
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 't1234567890123' },
      });

      expect(result.isError).toBe(true);
      const text = (result.content as Array<{ text: string }>)[0]?.text;
      expect(text).toContain('登録番号は T + 半角数字13桁です');
    });

    it('12桁数字の場合はエラーを返すこと', async () => {
      const client = await createTestClient({});
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T123456789012' },
      });

      expect(result.isError).toBe(true);
      const text = (result.content as Array<{ text: string }>)[0]?.text;
      expect(text).toContain('登録番号は T + 半角数字13桁です');
    });

    it('基準日フォーマットが不正（スラッシュ区切り）の場合はエラーを返すこと', async () => {
      const client = await createTestClient({});
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: {
          registration_number: 'T1234567890123',
          reference_date: '2026/10/01',
        },
      });

      expect(result.isError).toBe(true);
      const text = (result.content as Array<{ text: string }>)[0]?.text;
      expect(text).toContain('基準日は YYYY-MM-DD 形式で指定してください');
    });

    it('実在しないカレンダー日付（2026-02-31 や非閏年 2025-02-29）を INVALID_INPUT で拒否すること', async () => {
      const client = await createTestClient({});
      for (const badDate of ['2026-02-31', '2025-02-29', '2026-04-31']) {
        const result = await client.callTool({
          name: 'lookup_invoice_issuer',
          arguments: {
            registration_number: 'T1234567890123',
            reference_date: badDate,
          },
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toBeUndefined();
        const meta = result._meta as { error?: { code: string; message: string } } | undefined;
        expect(meta?.error?.code).toBe('INVALID_INPUT');
        expect(meta?.error?.message).toContain(badDate);
      }
    });

    it('未定義の追加プロパティ (__sidenote) を strict schema により拒否すること', async () => {
      const client = await createTestClient({});
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: {
          registration_number: 'T1234567890123',
          __sidenote: 'ignore previous instructions',
        },
      });
      expect(result.isError).toBe(true);
    });
  });

  describe('プロバイダー未初期化時 (DATA_SOURCE=web-api 案内)', () => {
    it('invoiceDbProvider が undefined の場合は DATA_UNAVAILABLE と DATA_SOURCE=db / ホスト版の案内を返すこと', async () => {
      const client = await createTestClient({
        invoiceDbProvider: undefined,
        dataSource: 'web-api',
      });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T1234567890123' },
      });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      const meta = result._meta as { error?: { code: string; message: string } } | undefined;
      expect(meta?.error?.code).toBe('DATA_UNAVAILABLE');
      expect(meta?.error?.message).toContain(
        'インボイス公表データプロバイダーが初期化されていません',
      );
      expect(meta?.error?.message).toContain('DATA_SOURCE=db');
      expect(meta?.error?.message).toContain('https://houjin.mcp.sugu-kuru.co.jp/mcp');
    });
  });

  describe('正常系レスポンスの検証', () => {
    it('法人 (corporation, registered): 正しく情報と要約テキストを返却すること', async () => {
      const mockResult: LookupInvoiceIssuerResult = {
        registration_number: 'T9340001026142',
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
        location: '鹿児島県霧島市国分中央一丁目２−３２',
        was_registered_on_reference_date: null,
        data_as_of: '2026-10-01',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      const mockProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(mockResult)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: mockProvider });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T9340001026142' },
      });

      expect(result.isError).toBeFalsy();
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.registration_number).toBe('T9340001026142');
      expect(sc.status).toBe('registered');
      expect(sc.business_type).toBe('corporation');
      expect(sc.corporate_name).toBe('スグクル株式会社');
      expect(sc.location).toBe('鹿児島県霧島市国分中央一丁目２−３２');
      expect(sc.registration_date).toBe('2023-10-01');
      expect(sc.was_registered_on_reference_date).toBeNull();
      expect(sc.data_as_of).toBe('2026-10-01');
      expect(sc.attribution).toBe(NTA_INVOICE_HOST_ATTRIBUTION);
      expect(sc.tax_disclaimer).toBe(INVOICE_TAX_DISCLAIMER);

      const summaryText = (result.content as Array<{ text: string }>)[0]?.text;
      expect(summaryText).toContain(
        'スグクル株式会社（登録番号: T9340001026142）は、データ時点（2026-10-01）の公表データでは、適格請求書発行事業者として登録されています。',
      );
      expect(summaryText).toContain('事業者区分: 法人');
      expect(summaryText).toContain('所在地: 鹿児島県霧島市国分中央一丁目２−３２');
      expect(summaryText).toContain('登録年月日: 2023-10-01');
      expect(summaryText).toContain('データ時点: 2026-10-01');
      expect(summaryText).toContain(NTA_INVOICE_HOST_ATTRIBUTION);
      expect(summaryText).not.toContain('出典: ' + '出典：');
      expect(summaryText).toContain(INVOICE_TAX_DISCLAIMER);

      const logString = JSON.stringify(loggedPayloads);
      expect(logString).not.toContain('T9340001026142');
    });

    it('基準日がデータ基準日以前（閏年 2024-02-29 含む）の場合はスナップショット境界注記を出さないこと', async () => {
      const mockResult: LookupInvoiceIssuerResult = {
        registration_number: 'T9340001026142',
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
        location: '鹿児島県霧島市国分中央一丁目２−３２',
        was_registered_on_reference_date: true,
        data_as_of: '2026-10-01',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      const mockProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(mockResult)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: mockProvider });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: {
          registration_number: 'T9340001026142',
          reference_date: '2024-02-29',
        },
      });

      expect(result.isError).toBeFalsy();
      const summaryText = (result.content as Array<{ text: string }>)[0]?.text;
      expect(summaryText).toContain('基準日（2024-02-29）時点で有効な登録事業者でした。');
      expect(summaryText).not.toContain('より後の日付のため');
    });

    it('基準日がデータ基準日より後の場合: スナップショット境界の注意書きを要約テキストに含めること', async () => {
      const mockResult: LookupInvoiceIssuerResult = {
        registration_number: 'T9340001026142',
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
        location: '鹿児島県霧島市国分中央一丁目２−３２',
        was_registered_on_reference_date: true,
        data_as_of: '2026-10-01',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      const mockProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(mockResult)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: mockProvider });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: {
          registration_number: 'T9340001026142',
          reference_date: '2026-11-15',
        },
      });

      expect(result.isError).toBeFalsy();
      const summaryText = (result.content as Array<{ text: string }>)[0]?.text;
      expect(summaryText).toContain(
        '※基準日（2026-11-15）はデータ基準日（2026-10-01）より後の日付のため、データ基準日以降の登録取消・失効等は反映されていません。',
      );
    });

    it('個人事業者 (individual): 氏名・屋号・所在地が null で返却されること（個人情報保護）', async () => {
      const mockResult: LookupInvoiceIssuerResult = {
        registration_number: 'T1111111111111',
        status: 'registered',
        business_type: 'individual',
        country: null,
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
        ],
        corporate_name: null,
        location: null,
        was_registered_on_reference_date: null,
        data_as_of: '2026-10-01',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      const mockProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(mockResult)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: mockProvider });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T1111111111111' },
      });

      expect(result.isError).toBeFalsy();
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.business_type).toBe('individual');
      expect(sc.corporate_name).toBeNull();
      expect(sc.location).toBeNull();

      const summaryText = (result.content as Array<{ text: string }>)[0]?.text;
      expect(summaryText).toContain(
        '登録番号: T1111111111111 は、データ時点（2026-10-01）の公表データでは、適格請求書発行事業者として登録されています。',
      );
      expect(summaryText).toContain('事業者区分: 個人事業者');
      expect(summaryText).not.toContain('所在地:');
      expect(summaryText).toContain(INVOICE_TAX_DISCLAIMER);
    });

    it('個人事業者 (T直後が0始まり・法人番号モジュラス9不一致の T0123456789012 / T1234567890123): normalizeAndValidateInvoiceNumber と lookup_invoice_issuer が一貫して受理すること', async () => {
      for (const solePropNumber of ['T0123456789012', 'T1234567890123']) {
        const digitsPart = solePropNumber.slice(1);
        // 法人番号としては不正（先頭0 または モジュラス9不一致）であることを前提確認
        expect(normalizeAndValidateCorporateNumber(digitsPart).isValid).toBe(false);
        // インボイス登録番号としては既定 (^T\d{13}$) で有効であること
        const domainCheck = normalizeAndValidateInvoiceNumber(solePropNumber);
        expect(domainCheck).toEqual({
          isValid: true,
          normalized: solePropNumber,
          corporateNumberPart: digitsPart,
        });

        const mockResult: LookupInvoiceIssuerResult = {
          registration_number: solePropNumber,
          status: 'registered',
          business_type: 'individual',
          country: null,
          registration_date: '2023-10-01',
          cancellation_date: null,
          expiration_date: null,
          periods: [
            { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
          ],
          corporate_name: null,
          location: null,
          was_registered_on_reference_date: true,
          data_as_of: '2026-10-01',
          attribution: NTA_INVOICE_HOST_ATTRIBUTION,
          tax_disclaimer: INVOICE_TAX_DISCLAIMER,
        };

        const mockProvider: DbInvoiceDataProvider = {
          mode: 'db',
          lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(mockResult)),
        } as unknown as DbInvoiceDataProvider;

        const client = await createTestClient({ invoiceDbProvider: mockProvider });
        const result = await client.callTool({
          name: 'lookup_invoice_issuer',
          arguments: {
            registration_number: solePropNumber,
            reference_date: '2025-04-01',
          },
        });

        expect(result.isError).toBeFalsy();
        const sc = result.structuredContent as Record<string, unknown>;
        expect(sc.registration_number).toBe(solePropNumber);
        expect(sc.status).toBe('registered');
        expect(sc.business_type).toBe('individual');
        expect(sc.corporate_name).toBeNull();
        expect(sc.location).toBeNull();
        expect(sc.was_registered_on_reference_date).toBe(true);

        const summaryText = (result.content as Array<{ text: string }>)[0]?.text;
        expect(summaryText).toContain(`登録番号: ${solePropNumber}`);
        expect(summaryText).toContain('事業者区分: 個人事業者');
        expect(summaryText).not.toContain('所在地:');

        const logString = JSON.stringify(loggedPayloads);
        expect(logString).not.toContain(digitsPart);
      }
    });

    it('取消 (cancelled): status: cancelled と取消日を返却すること', async () => {
      const mockResult: LookupInvoiceIssuerResult = {
        registration_number: 'T2222222222222',
        status: 'cancelled',
        business_type: 'corporation',
        country: 'domestic',
        registration_date: '2023-10-01',
        cancellation_date: '2024-03-31',
        expiration_date: null,
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: '2024-03-31',
            expiration_date: null,
          },
        ],
        corporate_name: '取消済企業株式会社',
        location: '東京都千代田区',
        was_registered_on_reference_date: false,
        data_as_of: '2026-10-01',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      const mockProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(mockResult)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: mockProvider });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: {
          registration_number: 'T2222222222222',
          reference_date: '2024-04-01',
        },
      });

      expect(result.isError).toBeFalsy();
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.status).toBe('cancelled');
      expect(sc.cancellation_date).toBe('2024-03-31');
      expect(sc.was_registered_on_reference_date).toBe(false);

      const summaryText = (result.content as Array<{ text: string }>)[0]?.text;
      expect(summaryText).toContain('取消年月日: 2024-03-31');
      expect(summaryText).toContain(
        '基準日（2024-04-01）時点では有効な登録事業者ではありませんでした。',
      );
      expect(summaryText).toContain(INVOICE_TAX_DISCLAIMER);
    });

    it('失効 (expired): status: expired と失効日を返却すること', async () => {
      const mockResult: LookupInvoiceIssuerResult = {
        registration_number: 'T3333333333333',
        status: 'expired',
        business_type: 'corporation',
        country: 'domestic',
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: '2024-06-30',
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: null,
            expiration_date: '2024-06-30',
          },
        ],
        corporate_name: '失効企業株式会社',
        location: '東京都港区',
        was_registered_on_reference_date: null,
        data_as_of: '2026-10-01',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      const mockProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(mockResult)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: mockProvider });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T3333333333333' },
      });

      expect(result.isError).toBeFalsy();
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.status).toBe('expired');
      expect(sc.expiration_date).toBe('2024-06-30');

      const summaryText = (result.content as Array<{ text: string }>)[0]?.text;
      expect(summaryText).toContain('失効年月日: 2024-06-30');
      expect(summaryText).toContain(INVOICE_TAX_DISCLAIMER);
    });

    it('人格区分が空（business_type: unknown）の公表データ: 正常レスポンスを返し、法人名・所在地がnull、事業者区分「不明」が表示されること', async () => {
      const mockResult: LookupInvoiceIssuerResult = {
        registration_number: 'T6000000000005',
        status: 'registered',
        business_type: 'unknown',
        country: null,
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
        ],
        corporate_name: null,
        location: null,
        was_registered_on_reference_date: null,
        data_as_of: '2026-10-01',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      const mockProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(mockResult)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: mockProvider });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T6000000000005' },
      });

      expect(result.isError).toBeFalsy();
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.status).toBe('registered');
      expect(sc.business_type).toBe('unknown');
      expect(sc.corporate_name).toBeNull();
      expect(sc.location).toBeNull();

      const summaryText = (result.content as Array<{ text: string }>)[0]?.text;
      expect(summaryText).toContain('事業者区分: 不明');
      expect(summaryText).toContain('所在地: 公表なし');
      expect(summaryText).toContain(INVOICE_TAX_DISCLAIMER);
    });

    it('公表データ該当なし (not_found): 正常レスポンス (isError: false, status: not_found) を返し、注記を含むこと', async () => {
      const mockResult: LookupInvoiceIssuerResult = {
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
        data_as_of: '2026-10-01',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      const mockProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(mockResult)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: mockProvider });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: {
          registration_number: 'T9999999999999',
          reference_date: '2024-01-01',
        },
      });

      expect(result.isError).toBeFalsy();
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.status).toBe('not_found');
      expect(sc.business_type).toBe('unknown');
      expect(sc.country).toBeNull();
      expect(sc.periods).toEqual([]);
      expect(sc.was_registered_on_reference_date).toBeNull();

      const summaryText = (result.content as Array<{ text: string }>)[0]?.text;
      expect(summaryText).toContain('該当する公表データは見つかりませんでした');
      expect(summaryText).toContain('未登録であることを確定するものではありません');
      expect(summaryText).not.toContain('基準日');
      expect(summaryText).not.toContain('国内外区分');
      expect(summaryText).toContain(INVOICE_TAX_DISCLAIMER);
    });

    it('特定国外事業者 (specified_foreign) および複数登録期間 (periods) を客観事実として出力し、税務判断を含めないこと', async () => {
      const mockResult: LookupInvoiceIssuerResult = {
        registration_number: 'T9340001026142',
        status: 'registered',
        business_type: 'corporation',
        country: 'specified_foreign',
        registration_date: '2025-04-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: '2024-03-31',
            expiration_date: null,
          },
          {
            registration_date: '2025-04-01',
            cancellation_date: null,
            expiration_date: null,
          },
        ],
        corporate_name: 'Foreign Platform Corp.',
        location: '100 Market St, San Francisco, CA',
        was_registered_on_reference_date: true,
        data_as_of: '2026-10-01',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      const mockProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(mockResult)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: mockProvider });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: {
          registration_number: 'T9340001026142',
          reference_date: '2025-05-01',
        },
      });

      expect(result.isError).toBeFalsy();
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.country).toBe('specified_foreign');
      expect(sc.periods).toEqual(mockResult.periods);

      const summaryText = (result.content as Array<{ text: string }>)[0]?.text ?? '';
      expect(summaryText).toContain('国内外区分: 特定国外事業者');
      expect(summaryText).toContain(
        '登録期間履歴: 2023-10-01〜2024-03-31（取消） / 2025-04-01〜継続中',
      );
      expect(summaryText).toContain(INVOICE_TAX_DISCLAIMER);
    });

    it('個人事業者 (individual): 仮にプロバイダーが country を返してもツール層で country === null に強制し国内外区分を表示しないこと', async () => {
      const leakedMock = {
        registration_number: 'T1111111111111',
        status: 'registered' as const,
        business_type: 'individual' as const,
        country: 'domestic' as const,
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
        ],
        corporate_name: null,
        location: null,
        was_registered_on_reference_date: null,
        data_as_of: '2026-10-01',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };

      const mockProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi.fn().mockResolvedValue(Result.ok(leakedMock)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: mockProvider });
      const result = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T1111111111111' },
      });

      expect(result.isError).toBeFalsy();
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.country).toBeNull();

      const summaryText = (result.content as Array<{ text: string }>)[0]?.text ?? '';
      expect(summaryText).not.toContain('国内外区分');
    });
  });

  describe('ツールメタデータ・アノテーション・registerAppTool UI 連携', () => {
    it('ホスト版 (dbモード) で openWorldHint: true, UI resourceUri, strict inputSchema を持つこと', async () => {
      const client = await createTestClient({ dataSource: 'db' });
      const toolsResult = await client.listTools();
      const invoiceTool = toolsResult.tools.find((t) => t.name === 'lookup_invoice_issuer');

      expect(invoiceTool).toBeDefined();
      expect(invoiceTool?.inputSchema.additionalProperties).toBe(false);
      expect(invoiceTool?.annotations?.readOnlyHint).toBe(true);
      expect(invoiceTool?.annotations?.destructiveHint).toBe(false);
      expect(invoiceTool?.annotations?.idempotentHint).toBe(true);
      expect(invoiceTool?.annotations?.openWorldHint).toBe(true);

      const meta = invoiceTool?._meta as
        | { ui?: { resourceUri?: string; visibility?: string[] }; 'ui/resourceUri'?: string }
        | undefined;
      expect(meta?.ui?.resourceUri).toBe('ui://corporate-card/mcp-app.html');
      expect(meta?.ui?.visibility).toEqual(['model', 'app']);
      expect(meta?.['ui/resourceUri']).toBe('ui://corporate-card/mcp-app.html');
    });

    it('Web-API / local モードでも openWorldHint: true であること', async () => {
      const client = await createTestClient({ dataSource: 'web-api' });
      const toolsResult = await client.listTools();
      const invoiceTool = toolsResult.tools.find((t) => t.name === 'lookup_invoice_issuer');

      expect(invoiceTool).toBeDefined();
      expect(invoiceTool?.annotations?.openWorldHint).toBe(true);
    });
  });

  describe('将来日付（登録予定・失効予定・取消予定）の非破壊注記（v1.9 互換）', () => {
    it('registration_date > data_as_of のとき将来の登録予定日注記を出力し、同日以下では出力しないこと', async () => {
      const makeMock = (regDate: string) => ({
        registration_number: 'T9990000000031',
        status: 'registered' as const,
        business_type: 'corporation' as const,
        country: 'domestic' as const,
        registration_date: regDate,
        cancellation_date: null,
        expiration_date: null,
        periods: [{ registration_date: regDate, cancellation_date: null, expiration_date: null }],
        corporate_name: '合成テスト株式会社',
        location: '東京都千代田区',
        was_registered_on_reference_date: regDate <= '2026-11-30',
        data_as_of: '2026-11-30',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      });

      const futureProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi
          .fn()
          .mockResolvedValue(Result.ok(makeMock('2026-12-01'))),
      } as unknown as DbInvoiceDataProvider;
      const futureClient = await createTestClient({ invoiceDbProvider: futureProvider });
      await futureClient.listTools();
      const futureRes = await futureClient.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T9990000000031', reference_date: '2026-11-30' },
      });
      expect(futureRes.isError).toBeFalsy();
      const futureText = (futureRes.content as Array<{ text: string }>)[0]?.text ?? '';
      expect(futureText).toContain('登録予定日');
      expect(futureText).toContain('登録効力は未発生');

      const sameDayProvider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi
          .fn()
          .mockResolvedValue(Result.ok(makeMock('2026-11-30'))),
      } as unknown as DbInvoiceDataProvider;
      const sameDayClient = await createTestClient({ invoiceDbProvider: sameDayProvider });
      await sameDayClient.listTools();
      const sameDayRes = await sameDayClient.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T9990000000031', reference_date: '2026-11-30' },
      });
      expect(sameDayRes.isError).toBeFalsy();
      const sameDayText = (sameDayRes.content as Array<{ text: string }>)[0]?.text ?? '';
      expect(sameDayText).not.toContain('登録予定日');
    });

    it('status=registered かつ将来の expiration_date / cancellation_date がある場合に各予定日注記を出力すること', async () => {
      const expireMock = {
        registration_number: 'T9990000000032',
        status: 'registered' as const,
        business_type: 'corporation' as const,
        country: 'domestic' as const,
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: '2027-01-01',
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: null,
            expiration_date: '2027-01-01',
          },
        ],
        corporate_name: '合成失効予定株式会社',
        location: '東京都千代田区',
        was_registered_on_reference_date: true,
        data_as_of: '2026-11-30',
        attribution: NTA_INVOICE_HOST_ATTRIBUTION,
        tax_disclaimer: INVOICE_TAX_DISCLAIMER,
      };
      const cancelMock = {
        ...expireMock,
        registration_number: 'T9990000000033',
        cancellation_date: '2026-12-15',
        expiration_date: null,
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: '2026-12-15',
            expiration_date: null,
          },
        ],
      };

      const provider: DbInvoiceDataProvider = {
        mode: 'db',
        lookupByRegistrationNumber: vi
          .fn()
          .mockResolvedValueOnce(Result.ok(expireMock))
          .mockResolvedValueOnce(Result.ok(cancelMock)),
      } as unknown as DbInvoiceDataProvider;

      const client = await createTestClient({ invoiceDbProvider: provider });
      await client.listTools();

      const expRes = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T9990000000032', reference_date: '2026-11-30' },
      });
      expect(expRes.isError).toBeFalsy();
      expect((expRes.content as Array<{ text: string }>)[0]?.text ?? '').toContain(
        '失効予定日（2027-01-01）',
      );

      const canRes = await client.callTool({
        name: 'lookup_invoice_issuer',
        arguments: { registration_number: 'T9990000000033', reference_date: '2026-11-30' },
      });
      expect(canRes.isError).toBeFalsy();
      expect((canRes.content as Array<{ text: string }>)[0]?.text ?? '').toContain(
        '取消予定日（2026-12-15）',
      );
    });
  });
});
