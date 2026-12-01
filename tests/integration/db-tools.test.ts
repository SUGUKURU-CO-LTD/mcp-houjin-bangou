/**
 * Host Mode (DB Data Provider) MCP Tools Integration Tests
 *
 * 【テストデータの性格】
 *   本テストで使用しているデータはすべてテスト用に作成した「合成データ」であり、
 *   実在する事業者や個人の情報、国税庁本番データではありません。
 */

import { describe, it, expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../../src/mcp.js';
import { DbCorporateDataProvider } from '../../src/repository/corporate-repository.js';
import { DbInvoiceDataProvider } from '../../src/repository/invoice-repository.js';
import {
  NTA_CORPORATE_HOST_ATTRIBUTION,
  NTA_INVOICE_HOST_ATTRIBUTION,
  INVOICE_TAX_DISCLAIMER,
} from '../../src/lib/tool-response.js';
import { buildCorporateCardViewModel, type LookupCorporateOutput } from '../../src/ui/shared.js';
import type { DbClient } from '../../src/db/client.js';
import { invoiceIssuers } from '../../src/db/schema.js';

describe('Host Mode (DB) Integration Tests (合成テストデータ使用)', () => {
  const currentDataAsOf = '2026-10-01';

  const mockCorporateData = [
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
      name: 'テスト物流有限会社',
      kind: '302',
      prefectureCode: '46',
      cityCode: '218',
      prefectureName: '鹿児島県',
      cityName: '霧島市',
      streetNumber: '国分中央一丁目',
      addressOutside: null,
      postCode: '8994332',
      updateDate: '2026-05-01',
      closeDate: null,
      closeCause: null,
      successorCorporateNumber: null,
      furigana: 'テストブツリュウユウゲンガイシャ',
      hihyoji: '1',
    },
    {
      corporateNumber: '6000000000003',
      datasetVersionId: 1,
      name: '旧テスト合併消滅株式会社',
      kind: '301',
      prefectureCode: '46',
      cityCode: '218',
      prefectureName: '鹿児島県',
      cityName: '霧島市',
      streetNumber: '国分中央二丁目',
      addressOutside: null,
      postCode: '8994332',
      updateDate: '2026-04-01',
      closeDate: '2026-03-31',
      closeCause: '01',
      successorCorporateNumber: '9340001026142',
      furigana: 'キュウテストガッペイショウメツカブシキガイシャ',
      hihyoji: '0',
    },
  ];

  const mockInvoiceData = [
    {
      registrationNumber: 'T9340001026142',
      sequenceNumber: 1,
      datasetVersionId: 1,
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
    {
      registrationNumber: 'T1000000000001',
      sequenceNumber: 1,
      datasetVersionId: 1,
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
      legalName: '山田 太郎',
      tradeName: null,
      kana: 'ヤマダ タロウ',
      addressPrefecture: '東京都',
      addressCity: '世田谷区',
      addressDetail: '豪徳寺１丁目',
      headOfficeAddress: '東京都世田谷区豪徳寺１丁目',
      declaredAddress: null,
      domesticOfficeAddress: null,
    },
    {
      registrationNumber: 'T6000000000005',
      sequenceNumber: 1,
      datasetVersionId: 1,
      process: '01',
      correct: '0',
      kind: '',
      country: '1',
      latest: '1',
      registrationDate: '2023-10-01',
      updateDate: '2023-10-01',
      disposeDate: null,
      expireDate: null,
      cancelDate: null,
      legalName: null,
      tradeName: null,
      kana: null,
      addressPrefecture: null,
      addressCity: null,
      addressDetail: null,
      headOfficeAddress: null,
      declaredAddress: null,
      domesticOfficeAddress: null,
    },
    {
      registrationNumber: 'T2000000000002',
      sequenceNumber: 1,
      datasetVersionId: 1,
      process: '01',
      correct: '0',
      kind: '2',
      country: '1',
      latest: '0',
      registrationDate: '2023-10-01',
      updateDate: '2023-10-01',
      disposeDate: null,
      expireDate: null,
      cancelDate: '2024-03-31',
      legalName: '再登録テスト株式会社',
      tradeName: null,
      kana: 'サイトウロクテストカブシキガイシャ',
      addressPrefecture: '東京都',
      addressCity: '千代田区',
      addressDetail: '丸の内１丁目',
      headOfficeAddress: '東京都千代田区丸の内１丁目',
      declaredAddress: null,
      domesticOfficeAddress: null,
    },
    {
      registrationNumber: 'T2000000000002',
      sequenceNumber: 2,
      datasetVersionId: 1,
      process: '01',
      correct: '0',
      kind: '2',
      country: '1',
      latest: '1',
      registrationDate: '2024-10-01',
      updateDate: '2024-10-01',
      disposeDate: null,
      expireDate: null,
      cancelDate: null,
      legalName: '再登録テスト株式会社',
      tradeName: null,
      kana: 'サイトウロクテストカブシキガイシャ',
      addressPrefecture: '東京都',
      addressCity: '千代田区',
      addressDetail: '丸の内１丁目',
      headOfficeAddress: '東京都千代田区丸の内１丁目',
      declaredAddress: null,
      domesticOfficeAddress: null,
    },
  ];

  function findRegistrationNumber(condition: unknown): string | null {
    const visited = new Set<unknown>();
    function search(node: unknown): string | null {
      if (!node || typeof node !== 'object') {
        if (typeof node === 'string' && /^T\d{13}$/.test(node)) {
          return node;
        }
        return null;
      }
      if (visited.has(node)) return null;
      visited.add(node);

      if (Array.isArray(node)) {
        for (const item of node) {
          const found = search(item);
          if (found) return found;
        }
      } else {
        for (const val of Object.values(node)) {
          const found = search(val);
          if (found) return found;
        }
      }
      return null;
    }
    return search(condition);
  }

  function findCorporateNumber(condition: unknown): string | null {
    const visited = new Set<unknown>();
    function search(node: unknown): string | null {
      if (!node || typeof node !== 'object') {
        if (typeof node === 'string' && /^\d{13}$/.test(node)) {
          return node;
        }
        return null;
      }
      if (visited.has(node)) return null;
      visited.add(node);

      if (Array.isArray(node)) {
        for (const item of node) {
          const found = search(item);
          if (found) return found;
        }
      } else {
        for (const val of Object.values(node)) {
          const found = search(val);
          if (found) return found;
        }
      }
      return null;
    }
    return search(condition);
  }

  function createMockDb(): DbClient {
    return {
      select: (fields?: unknown) => ({
        from: (table?: unknown) => ({
          where: (condition?: unknown) => {
            if (fields && typeof fields === 'object' && 'dataAsOf' in (fields as object)) {
              return {
                orderBy: () => ({
                  limit: () => Promise.resolve([{ id: 1, dataAsOf: currentDataAsOf }]),
                }),
              };
            }

            if (fields && typeof fields === 'object' && 'total' in (fields as object)) {
              return Promise.resolve([{ total: mockCorporateData.length }]);
            }

            if (table === invoiceIssuers) {
              const targetRegNumber = findRegistrationNumber(condition);
              const matched = targetRegNumber
                ? mockInvoiceData.filter((r) => r.registrationNumber === targetRegNumber)
                : [];
              return Promise.resolve(matched);
            }

            const targetCorpNumber = findCorporateNumber(condition);
            const filteredCorporateData = targetCorpNumber
              ? mockCorporateData.filter((r) => r.corporateNumber === targetCorpNumber)
              : mockCorporateData;

            return {
              limit: (limitCount: number) =>
                Promise.resolve(filteredCorporateData.slice(0, limitCount)),
              orderBy: () => ({
                limit: (limitCount: number) => ({
                  offset: (offsetCount: number) =>
                    Promise.resolve(
                      filteredCorporateData.slice(offsetCount, offsetCount + limitCount),
                    ),
                }),
              }),
            };
          },
        }),
      }),
    } as unknown as DbClient;
  }

  async function setupHostClient() {
    const db = createMockDb();
    const dbProvider = new DbCorporateDataProvider(db);
    const invoiceDbProvider = new DbInvoiceDataProvider(db);

    const mcpServer = createServer({
      dbProvider,
      invoiceDbProvider,
      dataSource: 'db',
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcpServer.connect(serverTransport);

    const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
    await client.connect(clientTransport);
    await client.listTools();

    return { client, mcpServer };
  }

  it('tools/list で各照会ツールの openWorldHint が true に設定されていること（仕様 v1.8）', async () => {
    const { client } = await setupHostClient();
    const toolsResult = await client.listTools();

    const lookupTool = toolsResult.tools.find((t) => t.name === 'lookup_corporate_by_number');
    const searchTool = toolsResult.tools.find((t) => t.name === 'search_corporate_by_name');
    const invoiceTool = toolsResult.tools.find((t) => t.name === 'lookup_invoice_issuer');

    expect(lookupTool?.annotations?.openWorldHint).toBe(true);
    expect(searchTool?.annotations?.openWorldHint).toBe(true);
    expect(invoiceTool?.annotations?.openWorldHint).toBe(true);
  });

  it('lookup_corporate_by_number: DBから取得し、ホスト版出典表示を返し、該当なし時は AJV クラッシュせず NOT_FOUND を返すこと', async () => {
    const { client } = await setupHostClient();

    const result = await client.callTool({
      name: 'lookup_corporate_by_number',
      arguments: { corporate_number: '9340001026142' },
    });

    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as Record<string, unknown>;
    expect(sc.data_as_of).toBe(currentDataAsOf);
    expect(sc.attribution).toBe(NTA_CORPORATE_HOST_ATTRIBUTION);

    const corp = sc.corporation as Record<string, unknown>;
    expect(corp.name).toBe('スグクル株式会社');
    expect(corp.en_name).toBe('Sugukuru Co., Ltd.');
    expect(corp.en_address).toBe('1-2-32 Kokubuchuo, Kirishima-shi, Kagoshima');
    expect(corp.assignment_date).toBe('2023-12-01');
    expect(corp.change_date).toBe('2026-07-15');
    expect(corp.process_code).toBe('11');
    expect(corp.process_label).toBe('商号又は名称の変更');
    expect(corp.status).toBe('active');
    expect(corp.successor_corporate_number).toBeNull();
    expect(corp.address_may_be_outdated).toBe(false);

    const textContent = (result.content as Array<{ type: string; text: string }>)[0]?.text;
    expect(textContent).toContain('英語表記: Sugukuru Co., Ltd.');
    expect(textContent).toContain('英語所在地: 1-2-32 Kokubuchuo, Kirishima-shi, Kagoshima');
    expect(textContent).toContain('指定年月日: 2023-12-01');
    expect(textContent).toContain('直近変更: 2026-07-15 (商号又は名称の変更)');
    expect(textContent).toContain(`データ時点: ${currentDataAsOf}`);
    expect(textContent).toContain(NTA_CORPORATE_HOST_ATTRIBUTION);
    expect(textContent).not.toContain('出典: ' + '出典：');

    const notFoundRes = await client.callTool({
      name: 'lookup_corporate_by_number',
      arguments: { corporate_number: '5111101000006' },
    });
    expect(notFoundRes.isError).toBe(true);
    expect(notFoundRes.structuredContent).toBeUndefined();
    expect((notFoundRes._meta as { error: { code: string } }).error.code).toBe('NOT_FOUND');
  });

  it('lookup_corporate_by_number: hihyoji=1（検索対象除外）の法人は address_may_be_outdated=true となり要約に注記が付くこと', async () => {
    const { client } = await setupHostClient();

    const result = await client.callTool({
      name: 'lookup_corporate_by_number',
      arguments: { corporate_number: '7000000000002' },
    });

    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as Record<string, unknown>;
    const corp = sc.corporation as Record<string, unknown>;
    expect(corp.name).toBe('テスト物流有限会社');
    expect(corp.address_may_be_outdated).toBe(true);

    const textContent = (result.content as Array<{ type: string; text: string }>)[0]?.text;
    expect(textContent).toContain(
      '※登記上の所在地の表記が、住居表示の実施等により現在の住所と異なる可能性があります。',
    );
  });

  it('successor_corporate_number end-to-end: CorporateRecord.successorCorporateNumber から lookup_corporate_by_number (strict OutputSchema) と buildCorporateCardViewModel へ連携すること', async () => {
    const repoProvider = new DbCorporateDataProvider(createMockDb());
    const repoRes = await repoProvider.lookupByNumber('6000000000003');
    expect(repoRes.ok).toBe(true);
    if (repoRes.ok) {
      expect(repoRes.value.corporation.successorCorporateNumber).toBe('9340001026142');
      expect(repoRes.value.corporation.successor_corporate_number).toBe('9340001026142');
      expect(Object.keys(repoRes.value.corporation)).not.toContain('successorCorporateNumber');
    }

    const { client } = await setupHostClient();
    const result = await client.callTool({
      name: 'lookup_corporate_by_number',
      arguments: { corporate_number: '6000000000003' },
    });

    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as LookupCorporateOutput;
    expect(sc.corporation?.status).toBe('closed');
    expect(sc.corporation?.successor_corporate_number).toBe('9340001026142');

    const textContent = (result.content as Array<{ type: string; text: string }>)[0]?.text;
    expect(textContent).toContain('承継先法人番号: 9340001026142');

    const vm = buildCorporateCardViewModel(sc);
    expect(vm?.status).toBe('closed');
    expect(vm?.successor_corporate_number).toBe('9340001026142');
  });

  it('search_corporate_by_name: DBから部分一致検索し、next_cursor の queryKey 不一致を拒否すること', async () => {
    const { client } = await setupHostClient();

    const result = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'テスト', limit: 1 },
    });

    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as {
      data_as_of: string;
      attribution: string;
      next_cursor: string | null;
      results: Array<Record<string, unknown>>;
    };
    expect(sc.data_as_of).toBe(currentDataAsOf);
    expect(sc.attribution).toBe(NTA_CORPORATE_HOST_ATTRIBUTION);
    expect(sc.results.length).toBe(1);
    expect(sc.next_cursor).not.toBeNull();

    const mismatch = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: '別会社', cursor: sc.next_cursor ?? '' },
    });
    expect(mismatch.isError).toBe(true);
    expect((mismatch._meta as { error: { code: string } }).error.code).toBe('INVALID_INPUT');
  });

  it('lookup_invoice_issuer: 法人をDBから取得し、法人名・所在地・出典・免責事項を返すこと', async () => {
    const { client } = await setupHostClient();

    const result = await client.callTool({
      name: 'lookup_invoice_issuer',
      arguments: { registration_number: 'T9340001026142', reference_date: '2024-01-01' },
    });

    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as Record<string, unknown>;
    expect(sc.registration_number).toBe('T9340001026142');
    expect(sc.status).toBe('registered');
    expect(sc.business_type).toBe('corporation');
    expect(sc.country).toBe('domestic');
    expect(sc.periods).toEqual([
      { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
    ]);
    expect(sc.corporate_name).toBe('スグクル株式会社');
    expect(sc.location).toBe('鹿児島県霧島市国分中央１丁目２−３２');
    expect(sc.was_registered_on_reference_date).toBe(true);
    expect(sc.data_as_of).toBe(currentDataAsOf);
    expect(sc.attribution).toBe(NTA_INVOICE_HOST_ATTRIBUTION);
    expect(sc.tax_disclaimer).toBe(INVOICE_TAX_DISCLAIMER);

    const textContent = (result.content as Array<{ type: string; text: string }>)[0]?.text;
    expect(textContent).toContain('事業者区分: 法人');
    expect(textContent).toContain('国内外区分: 国内事業者');
    expect(textContent).toContain('基準日（2024-01-01）時点で有効な登録事業者でした。');
    expect(textContent).toContain(NTA_INVOICE_HOST_ATTRIBUTION);
    expect(textContent).toContain(INVOICE_TAX_DISCLAIMER);
  });

  it('lookup_invoice_issuer: 個人事業者の場合は氏名・屋号・所在地・国内外区分がnullで返ること', async () => {
    const { client } = await setupHostClient();

    const result = await client.callTool({
      name: 'lookup_invoice_issuer',
      arguments: { registration_number: 'T1000000000001' },
    });

    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as Record<string, unknown>;
    expect(sc.business_type).toBe('individual');
    expect(sc.country).toBeNull();
    expect(sc.corporate_name).toBeNull();
    expect(sc.location).toBeNull();

    const textContent = (result.content as Array<{ type: string; text: string }>)[0]?.text;
    expect(textContent).toContain('事業者区分: 個人事業者');
    expect(textContent).not.toContain('国内外区分');
    expect(textContent).not.toContain('山田');
    expect(textContent).not.toContain('世田谷区');
  });

  it('lookup_invoice_issuer: 人格区分が空の場合は business_type: unknown、country: null、corporate_name: null、location: null で返ること', async () => {
    const { client } = await setupHostClient();

    const result = await client.callTool({
      name: 'lookup_invoice_issuer',
      arguments: { registration_number: 'T6000000000005' },
    });

    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as Record<string, unknown>;
    expect(sc.status).toBe('registered');
    expect(sc.business_type).toBe('unknown');
    expect(sc.country).toBeNull();
    expect(sc.corporate_name).toBeNull();
    expect(sc.location).toBeNull();
  });

  it('lookup_invoice_issuer: 未登録・非公表の番号の場合は status: not_found で返り、基準日指定時も判定文が出ず null となること', async () => {
    const { client } = await setupHostClient();

    const result = await client.callTool({
      name: 'lookup_invoice_issuer',
      arguments: { registration_number: 'T9999999999999', reference_date: '2024-01-01' },
    });

    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as Record<string, unknown>;
    expect(sc.status).toBe('not_found');
    expect(sc.business_type).toBe('unknown');
    expect(sc.country).toBeNull();
    expect(sc.periods).toEqual([]);
    expect(sc.was_registered_on_reference_date).toBeNull();

    const textContent = (result.content as Array<{ type: string; text: string }>)[0]?.text;
    expect(textContent).not.toContain('基準日');
  });

  it('lookup_invoice_issuer: 再登録された番号で前の登録期間中の日付が true になり periods に全期間が含まれること', async () => {
    const { client } = await setupHostClient();

    const resultPast = await client.callTool({
      name: 'lookup_invoice_issuer',
      arguments: { registration_number: 'T2000000000002', reference_date: '2023-12-01' },
    });
    const pastSc = resultPast.structuredContent as Record<string, unknown>;
    expect(pastSc.was_registered_on_reference_date).toBe(true);
    expect(pastSc.periods).toEqual([
      { registration_date: '2023-10-01', cancellation_date: '2024-03-31', expiration_date: null },
      { registration_date: '2024-10-01', cancellation_date: null, expiration_date: null },
    ]);
    const pastText = (resultPast.content as Array<{ type: string; text: string }>)[0]?.text;
    expect(pastText).toContain('登録期間履歴: 2023-10-01〜2024-03-31（取消） / 2024-10-01〜継続中');

    const resultMiddle = await client.callTool({
      name: 'lookup_invoice_issuer',
      arguments: { registration_number: 'T2000000000002', reference_date: '2024-06-01' },
    });
    expect(
      (resultMiddle.structuredContent as Record<string, unknown>).was_registered_on_reference_date,
    ).toBe(false);

    const resultReRegistered = await client.callTool({
      name: 'lookup_invoice_issuer',
      arguments: { registration_number: 'T2000000000002', reference_date: '2024-11-01' },
    });
    expect(
      (resultReRegistered.structuredContent as Record<string, unknown>)
        .was_registered_on_reference_date,
    ).toBe(true);
  });

  it('prompts/get: ホスト版 (dataSource=db) ではホスト版出典表示を案内すること', async () => {
    const { client } = await setupHostClient();
    const promptRes = await client.getPrompt({
      name: 'company-master-record',
      arguments: { company_name: 'スグクル株式会社' },
    });
    const text = (promptRes.messages[0]?.content as { text: string }).text;
    expect(text).toContain(NTA_CORPORATE_HOST_ATTRIBUTION);
  });

  it('search_corporate_by_name: ホスト版 (DB) で空白・不可視文字のみ・制御文字は INVALID_INPUT を返し、ゼロ幅文字混入商号は正規化して検索すること', async () => {
    const { client } = await setupHostClient();
    for (const invalid of ['   ', '\u3000', '\u200B', '\uFE0F', '\u0000', 'スグクル\u0000']) {
      const res = await client.callTool({
        name: 'search_corporate_by_name',
        arguments: { name: invalid },
      });
      expect(res.isError).toBe(true);
      expect(res.structuredContent).toBeUndefined();
      expect((res._meta as { error: { code: string } }).error.code).toBe('INVALID_INPUT');
    }

    // ゼロ幅スペースを含む検索語はサニタイズされ、要約テキストも前後空白なしで返る
    const zwRes = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: '  スグ\u200Bクル  ' },
    });
    expect(zwRes.isError).toBeFalsy();
    const summary = (zwRes.content as Array<{ text: string }>)[0]?.text ?? '';
    expect(summary).toContain('「スグクル」');
  });

  it('search_corporate_by_name: ホスト版 (DB) で en_name を返却し、全銀協カナ入力 ｶ)ｽｸﾞｸﾙ でも一致すること', async () => {
    const { client } = await setupHostClient();
    const res = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'ｶ)ｽｸﾞｸﾙ' },
    });
    expect(res.isError).toBeFalsy();
    const sc = res.structuredContent as {
      results: Array<{ corporate_number: string; name: string; en_name?: string | null }>;
    };
    expect(sc.results[0]?.corporate_number).toBe('9340001026142');
    expect(sc.results[0]?.name).toBe('スグクル株式会社');
    expect(sc.results[0]?.en_name).toBe('Sugukuru Co., Ltd.');
  });
});
