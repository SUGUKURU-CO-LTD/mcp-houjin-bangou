/**
 * Tool integration tests — MCP McpServer を実際にインスタンス化し、
 * in-memory transport 経由で tools/list + tools/call を叩いて end-to-end 動作を検証する。
 */

import { describe, it, expect } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerAllTools } from '../../src/tools/index.js';
import { registerAllResources } from '../../src/resources/index.js';
import { registerAllPrompts } from '../../src/prompts/index.js';
import { registerCompletionHandler } from '../../src/completion/handler.js';
import { createMcpLogger, type McpLogger } from '../../src/lib/mcp-logger.js';
import { NtaApiError, RateLimitError } from '../../src/lib/errors.js';
import type { NtaClient } from '../../src/api/nta-client.js';
import { encodeNameSearchCursor, decodeNameSearchCursor } from '../../src/lib/pagination.js';
import { Result } from '../../src/lib/result.js';

const sampleActiveCorporation = {
  sequence_number: 1,
  corporate_number: '5111101000006',
  process: '01',
  correct: '1' as const,
  update_date: '2019-04-03',
  change_date: '2015-10-05',
  name: '株式会社検索対象除外',
  name_image_id: '',
  kind: '301',
  prefecture_name: '東京都',
  city_name: '千代田区',
  street_number: '神田小川町',
  address_image_id: '',
  prefecture_code: '13',
  city_code: '101',
  post_code: '1000000',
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
  furigana: 'カブシキガイシャケンサクタイショウジョガイ',
  hihyoji: '1' as const,
};

const sampleMergedCorporation = {
  sequence_number: 2,
  corporate_number: '9340001026142',
  process: '21',
  correct: '0' as const,
  update_date: '2026-07-15',
  change_date: '2026-07-15',
  name: '閉鎖サンプル株式会社',
  name_image_id: '',
  kind: '301',
  prefecture_name: '鹿児島県',
  city_name: '霧島市',
  street_number: '国分中央１丁目２−３２',
  address_image_id: '',
  prefecture_code: '46',
  city_code: '218',
  post_code: '8994332',
  address_outside: '',
  address_outside_image_id: '',
  close_date: '2026-08-01',
  close_cause: '11', // 合併による解散等
  successor_corporate_number: '5111101000006',
  change_cause: '',
  assignment_date: '2023-12-01',
  latest: '1' as const,
  en_name: '',
  en_prefecture_name: '',
  en_city_name: '',
  en_address_outside: '',
  furigana: 'ヘイササンプルカブシキガイシャ',
  hihyoji: '0' as const,
};

const sampleDeletedCorporation = {
  ...sampleActiveCorporation,
  corporate_number: '8000000000001',
  process: '99',
  name: '削除済みレコード株式会社',
  latest: '1' as const,
};

const mockNtaClient: NtaClient = {
  async lookupByNumber(params) {
    if (params.numbers.includes('5111101000006')) {
      return Result.ok({
        header: { lastUpdateDate: '2019-04-05', count: 2, divideNumber: 1, divideSize: 1 },
        corporations: [
          { ...sampleActiveCorporation, name: '旧商号株式会社', latest: '0' as const },
          sampleActiveCorporation,
        ],
      });
    }
    if (params.numbers.includes('9340001026142')) {
      return Result.ok({
        header: { lastUpdateDate: '2026-08-05', count: 1, divideNumber: 1, divideSize: 1 },
        corporations: [sampleMergedCorporation],
      });
    }
    if (params.numbers.includes('8000000000001')) {
      return Result.ok({
        header: { lastUpdateDate: '2026-08-05', count: 1, divideNumber: 1, divideSize: 1 },
        corporations: [sampleDeletedCorporation],
      });
    }
    if (params.numbers.includes('7000000000002')) {
      return Result.err(new NtaApiError('Rate limited by NTA', 'http_403', 403));
    }
    if (params.numbers.includes('6000000000003')) {
      throw new RateLimitError('Backoff active', 2000);
    }
    if (params.numbers.includes('5000000000004')) {
      return Result.err(new NtaApiError('Not found', 'http_404', 404));
    }
    return Result.ok({
      header: { lastUpdateDate: '2019-04-05', count: 0, divideNumber: 1, divideSize: 1 },
      corporations: [],
    });
  },
  async searchByName(params) {
    if (params.name === 'レート制限403') {
      return Result.err(new NtaApiError('Rate limited by NTA', 'http_403', 403));
    }
    if (params.name === 'レート制限例外') {
      throw new RateLimitError('Backoff active', 2000);
    }
    if (params.name === '多数件') {
      const corps = Array.from({ length: 25 }, (_, i) => ({
        ...sampleActiveCorporation,
        corporate_number: String(1000000000000 + i),
        name: `テスト法人第${i + 1}号`,
      }));
      return Result.ok({
        header: { lastUpdateDate: '2026-10-12', count: 25, divideNumber: 1, divideSize: 1 },
        corporations: corps,
      });
    }
    if (params.name === '複数件') {
      return Result.ok({
        header: { lastUpdateDate: '2026-10-12', count: 3, divideNumber: 1, divideSize: 1 },
        corporations: [sampleActiveCorporation, sampleMergedCorporation, sampleDeletedCorporation],
      });
    }
    return Result.ok({
      header: { lastUpdateDate: '2019-04-05', count: 1, divideNumber: 1, divideSize: 1 },
      corporations: [sampleActiveCorporation],
    });
  },
  async ping() {
    return Result.ok(true);
  },
};

async function setupClient(customLogger?: McpLogger): Promise<Client> {
  const server = new McpServer(
    { name: 'test-server', version: '0.0.1' },
    {
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false, subscribe: false },
        prompts: { listChanged: false },
        completions: {},
      },
    },
  );
  const logger = customLogger ?? createMcpLogger(server.server, 'info');
  registerAllTools(server, { ntaClient: mockNtaClient, logger });
  registerAllResources(server, { ntaClient: mockNtaClient, logger });
  registerAllPrompts(server);
  registerCompletionHandler(server.server, { logger });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: 'test-client', version: '0.0.1' },
    { capabilities: { sampling: undefined } },
  );
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  // P0-1: 常に listTools を先行実行し、全テストで SDK Client の outputSchema AJV 検証を通す
  await client.listTools();
  return client;
}

describe('MCP Tools integration (via in-memory transport with listTools AJV active)', () => {
  it('tools/list returns 7 tools with strict additionalProperties: false on every inputSchema', async () => {
    const client = await setupClient();
    const result = await client.listTools();
    expect(result.tools.length).toBe(7);
    const names = result.tools.map((t) => t.name).sort();
    expect(names).toEqual([
      'enrich_corporate_batch',
      'lookup_corporate_by_number',
      'lookup_invoice_issuer',
      'normalize_company_name',
      'search_corporate_by_name',
      'validate_corporate_number',
      'verify_counterparty',
    ]);
    for (const tool of result.tools) {
      expect(tool.inputSchema.additionalProperties).toBe(false);
    }
  });

  it('rejects unknown extra fields (__sidenote) across tools via strict inputSchema', async () => {
    const client = await setupClient();
    for (const call of [
      {
        name: 'lookup_corporate_by_number',
        arguments: { corporate_number: '5111101000006', __sidenote: 'inject' },
      },
      {
        name: 'search_corporate_by_name',
        arguments: { name: 'テスト', __sidenote: 'inject' },
      },
      {
        name: 'verify_counterparty',
        arguments: { name: '株式会社テスト', __sidenote: 'inject' },
      },
      {
        name: 'enrich_corporate_batch',
        arguments: { items: [{ name: '株式会社テスト' }], __sidenote: 'inject' },
      },
      {
        name: 'validate_corporate_number',
        arguments: { corporate_number: '5111101000006', __sidenote: 'inject' },
      },
      {
        name: 'normalize_company_name',
        arguments: { raw_name: '株式会社テスト', __sidenote: 'inject' },
      },
    ]) {
      const res = await client.callTool(call);
      expect(res.isError).toBe(true);
      expect(res.structuredContent).toBeUndefined();
    }
  });

  it('all tools have descriptive Japanese text in description', async () => {
    const client = await setupClient();
    const result = await client.listTools();
    for (const tool of result.tools) {
      expect(tool.description).toBeDefined();
      expect(tool.description?.length).toBeGreaterThan(10);
    }
  });

  it('all tools declare valid MCP annotations', async () => {
    const client = await setupClient();
    const result = await client.listTools();
    for (const tool of result.tools) {
      const ann = tool.annotations;
      expect(ann?.readOnlyHint).toBe(true);
      expect(ann?.destructiveHint).toBe(false);
      expect(ann?.idempotentHint).toBe(true);
      if (tool.name === 'validate_corporate_number' || tool.name === 'normalize_company_name') {
        expect(ann?.openWorldHint).toBe(false);
      } else {
        expect(ann?.openWorldHint).toBe(true);
      }
    }
  });

  it('lookup, search, and invoice tools expose registerAppTool UI resource metadata', async () => {
    const client = await setupClient();
    const result = await client.listTools();
    const lookup = result.tools.find((t) => t.name === 'lookup_corporate_by_number');
    const search = result.tools.find((t) => t.name === 'search_corporate_by_name');
    const invoice = result.tools.find((t) => t.name === 'lookup_invoice_issuer');
    expect((lookup?._meta?.['ui'] as { resourceUri?: string } | undefined)?.resourceUri).toBe(
      'ui://corporate-card/mcp-app.html',
    );
    expect((search?._meta?.['ui'] as { resourceUri?: string } | undefined)?.resourceUri).toBe(
      'ui://search-results/mcp-app.html',
    );
    expect((invoice?._meta?.['ui'] as { resourceUri?: string } | undefined)?.resourceUri).toBe(
      'ui://corporate-card/mcp-app.html',
    );
  });

  it('lookup_corporate_by_number prefers latest=1 record and returns active corporation', async () => {
    const client = await setupClient();
    const result = await client.callTool({
      name: 'lookup_corporate_by_number',
      arguments: { corporate_number: '5111101000006' },
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as {
      corporation: {
        corporate_number: string;
        name: string;
        legal_type: string;
        location: string;
        status: string;
        close_date: string | null;
        close_cause: string | null;
        successor_corporate_number?: string | null;
      };
      data_as_of: string;
      attribution: string;
    };
    expect(structured.corporation.corporate_number).toBe('5111101000006');
    expect(structured.corporation.name).toBe('株式会社検索対象除外');
    expect(structured.corporation.legal_type).toBe('株式会社');
    expect(structured.corporation.location).toBe('東京都千代田区神田小川町');
    expect(structured.corporation.status).toBe('active');
    expect(structured.corporation.close_date).toBeNull();
    expect(structured.corporation.close_cause).toBeNull();
    expect(structured.corporation.successor_corporate_number).toBeNull();
    expect(structured.data_as_of).toBe('2019-04-05');

    const textContent = (result.content as Array<{ type: string; text: string }>)[0]?.text;
    expect(textContent).toContain('2019-04-05');
    expect(textContent).toContain(structured.attribution);
  });

  it('lookup_corporate_by_number returns closed corporation with successor_corporate_number', async () => {
    const client = await setupClient();
    const result = await client.callTool({
      name: 'lookup_corporate_by_number',
      arguments: { corporate_number: '9340001026142' },
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as {
      corporation: {
        status: string;
        close_date: string | null;
        close_cause: string | null;
        successor_corporate_number?: string | null;
      };
    };
    expect(structured.corporation.status).toBe('closed');
    expect(structured.corporation.close_date).toBe('2026-08-01');
    expect(structured.corporation.close_cause).toBe('合併による解散等');
    expect(structured.corporation.successor_corporate_number).toBe('5111101000006');

    const textContent = (result.content as Array<{ type: string; text: string }>)[0]?.text;
    expect(textContent).toContain('承継先法人番号: 5111101000006');
  });

  it('lookup_corporate_by_number treats empty dataset, process=99, and http_404 as NOT_FOUND without AJV crash', async () => {
    const client = await setupClient();
    for (const num of ['4111101000007', '8000000000001', '5000000000004']) {
      const result = await client.callTool({
        name: 'lookup_corporate_by_number',
        arguments: { corporate_number: num },
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      const meta = result._meta as { error: { code: string; message: string } };
      expect(meta.error.code).toBe('NOT_FOUND');
      const text = (result.content as Array<{ text: string }>)[0]?.text;
      expect(text).toMatch(/^\[NOT_FOUND\]/);
    }
  });

  it('lookup_corporate_by_number maps http_403 and RateLimitError to RATE_LIMITED', async () => {
    const client = await setupClient();
    for (const num of ['7000000000002', '6000000000003']) {
      const result = await client.callTool({
        name: 'lookup_corporate_by_number',
        arguments: { corporate_number: num },
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      const meta = result._meta as { error: { code: string } };
      expect(meta.error.code).toBe('RATE_LIMITED');
    }
  });

  it('lookup_corporate_by_number rejects invalid check digit with INVALID_INPUT', async () => {
    const client = await setupClient();
    const result = await client.callTool({
      name: 'lookup_corporate_by_number',
      arguments: { corporate_number: '1111111111111' },
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    const meta = result._meta as { error: { code: string; message: string } };
    expect(meta.error.code).toBe('INVALID_INPUT');
    expect(meta.error.message).toContain('チェックデジット');
  });

  it('search_corporate_by_name excludes process=99 records and binds queryKey to next_cursor', async () => {
    const client = await setupClient();
    const result = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: '複数件', limit: 1 },
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as {
      total_count: number;
      next_cursor: string | null;
      results: Array<{ corporate_number: string }>;
    };
    // 3 rows in mock, 1 has process=99 -> total_count becomes 2
    expect(structured.total_count).toBe(2);
    expect(structured.results.length).toBe(1);
    expect(structured.next_cursor).not.toBeNull();

    // Reusing next_cursor with a different name or prefecture is rejected with INVALID_INPUT
    const mismatchName = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: '別クエリ', cursor: structured.next_cursor ?? '' },
    });
    expect(mismatchName.isError).toBe(true);
    expect((mismatchName._meta as { error: { code: string } }).error.code).toBe('INVALID_INPUT');

    const mismatchPref = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: '複数件', prefecture: '13', cursor: structured.next_cursor ?? '' },
    });
    expect(mismatchPref.isError).toBe(true);
    expect((mismatchPref._meta as { error: { code: string } }).error.code).toBe('INVALID_INPUT');

    // Reusing next_cursor with the same query succeeds and does not return process=99
    const page2 = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: '複数件', limit: 5, cursor: structured.next_cursor ?? '' },
    });
    expect(page2.isError).toBeFalsy();
    const sc2 = page2.structuredContent as { results: Array<{ corporate_number: string }> };
    expect(sc2.results.map((r) => r.corporate_number)).toEqual(['9340001026142']);
  });

  it('search_corporate_by_name rejects stale cursor and out-of-range offset cursor with INVALID_INPUT', async () => {
    const client = await setupClient();
    const staleCursor = encodeNameSearchCursor({
      offset: 10,
      data_as_of: '2015-01-01',
      queryKey: 'テスト|',
      divide: 1,
    });

    const result = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'テスト', cursor: staleCursor },
    });
    expect(result.isError).toBe(true);
    const meta = result._meta as { error: { code: string; message: string } };
    expect(meta.error.code).toBe('INVALID_INPUT');
    expect(meta.error.message).toContain('公表データが更新されたため');

    const hugeCursor = Buffer.from(
      JSON.stringify({ offset: 999999, data_as_of: '2019-04-05' }),
      'utf8',
    ).toString('base64url');
    const hugeRes = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'テスト', cursor: hugeCursor },
    });
    expect(hugeRes.isError).toBe(true);
    expect((hugeRes._meta as { error: { code: string } }).error.code).toBe('INVALID_INPUT');
  });

  it('search_corporate_by_name maps http_403 and RateLimitError to RATE_LIMITED', async () => {
    const client = await setupClient();
    for (const q of ['レート制限403', 'レート制限例外']) {
      const res = await client.callTool({
        name: 'search_corporate_by_name',
        arguments: { name: q },
      });
      expect(res.isError).toBe(true);
      expect((res._meta as { error: { code: string } }).error.code).toBe('RATE_LIMITED');
    }
  });

  it('search_corporate_by_name enforces result size upper bound and limit rules (default 10, max 20, rejects limit > 20)', async () => {
    const client = await setupClient();

    const defaultRes = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: '多数件' },
    });
    expect(defaultRes.isError).toBeFalsy();
    const defaultStructured = defaultRes.structuredContent as {
      total_count: number;
      next_cursor: string | null;
      results: Array<unknown>;
    };
    expect(defaultStructured.total_count).toBe(25);
    expect(defaultStructured.results.length).toBe(10);
    expect(defaultStructured.next_cursor).not.toBeNull();

    const maxRes = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: '多数件', limit: 20 },
    });
    expect(maxRes.isError).toBeFalsy();
    const maxStructured = maxRes.structuredContent as {
      results: Array<unknown>;
      next_cursor: string | null;
    };
    expect(maxStructured.results.length).toBe(20);
    expect(maxStructured.next_cursor).not.toBeNull();

    const invalidRes = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: '多数件', limit: 21 },
    });
    expect(invalidRes.isError).toBe(true);
    const contentText = (invalidRes.content as Array<{ text: string }>)[0]?.text;
    expect(contentText).toMatch(/20|too_big|INVALID_INPUT/);

    for (const invalid of [
      '   ',
      '\u3000',
      '\t ',
      '\u200B',
      '\uFE0F',
      '\u{E0100}',
      '\u0000',
      'トヨタ\u0000',
    ]) {
      const invalidRes = await client.callTool({
        name: 'search_corporate_by_name',
        arguments: { name: invalid },
      });
      expect(invalidRes.isError).toBe(true);
      expect(invalidRes.structuredContent).toBeUndefined();
      expect((invalidRes._meta as { error: { code: string } }).error.code).toBe('INVALID_INPUT');
    }
  });

  it('validate_corporate_number — valid & invalid check digit cases', async () => {
    const client = await setupClient();
    const validRes = await client.callTool({
      name: 'validate_corporate_number',
      arguments: { corporate_number: '5111101000006' },
    });
    expect(validRes.isError).toBeFalsy();
    expect(validRes.structuredContent).toEqual({
      is_valid_format: true,
      is_valid_check_digit: true,
      error_reason: null,
    });

    const invalidRes = await client.callTool({
      name: 'validate_corporate_number',
      arguments: { corporate_number: '1111111111111' },
    });
    expect(invalidRes.isError).toBeFalsy();
    expect(invalidRes.structuredContent).toEqual({
      is_valid_format: true,
      is_valid_check_digit: false,
      error_reason: 'check_digit_mismatch',
    });
  });

  it('normalize_company_name — normalizes company names and applies OLD_TO_NEW kanji to search_query_optimized', async () => {
    const client = await setupClient();
    const result = await client.callTool({
      name: 'normalize_company_name',
      arguments: { raw_name: '（株）髙橋商事' },
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as {
      normalized_name: string;
      legal_type: string | null;
      search_query_optimized: string;
    };
    expect(structured.legal_type).toBe('株式会社');
    expect(structured.search_query_optimized).toBe('高橋商事');

    // Legal-type-only inputs must expand cleanly without doubling (e.g. never "株式会社株式会社" or "株式会社(株)")
    for (const [rawName, expectedName, expectedLegalType] of [
      ['株式会社', '株式会社', '株式会社'],
      ['(株)', '株式会社', '株式会社'],
      ['株式會社', '株式会社', '株式会社'],
      ['合同会社', '合同会社', '合同会社'],
    ] as const) {
      const legalOnlyRes = await client.callTool({
        name: 'normalize_company_name',
        arguments: { raw_name: rawName },
      });
      expect(legalOnlyRes.isError).toBeFalsy();
      expect(legalOnlyRes.structuredContent).toEqual({
        normalized_name: expectedName,
        legal_type: expectedLegalType,
        search_query_optimized: expectedName,
      });
    }

    // Embedded line breaks / tabs and inline Bidi marks are normalized cleanly
    const multilineRes = await client.callTool({
      name: 'normalize_company_name',
      arguments: { raw_name: 'トヨタ\n自動車' },
    });
    expect(multilineRes.isError).toBeFalsy();
    expect(multilineRes.structuredContent).toEqual({
      normalized_name: 'トヨタ 自動車',
      legal_type: null,
      search_query_optimized: 'トヨタ 自動車',
    });

    const bidiInlineRes = await client.callTool({
      name: 'normalize_company_name',
      arguments: { raw_name: '株式会社\u202Eトヨタ' },
    });
    expect(bidiInlineRes.isError).toBeFalsy();
    expect(bidiInlineRes.structuredContent).toEqual({
      normalized_name: '株式会社トヨタ',
      legal_type: '株式会社',
      search_query_optimized: 'トヨタ',
    });

    for (const invalid of [
      '   ',
      '\u3000',
      '\u200B',
      '\u200E\u200F',
      '\u202E',
      '\u2066\u2069',
      '\u3164',
      '\uFE0F',
      '\u{E0100}',
      '\u0000',
      '髙橋\u0000商事',
    ]) {
      const invalidRes = await client.callTool({
        name: 'normalize_company_name',
        arguments: { raw_name: invalid },
      });
      expect(invalidRes.isError).toBe(true);
      expect(invalidRes.structuredContent).toBeUndefined();
      expect((invalidRes._meta as { error: { code: string } }).error.code).toBe('INVALID_INPUT');
    }
  });

  it('all tools do not include request ID, trace ID, or internal timestamp in outputs (§6.2) even when SEP-414 traceparent is supplied', async () => {
    const logEntries: Array<{ level: string; logger: string; data?: Record<string, unknown> }> = [];
    const spyLogger: McpLogger = {
      setLevel: () => {},
      getLevel: () => 'info',
      log: (level, logger, data) => logEntries.push({ level, logger, data }),
      debug: (logger, data) => logEntries.push({ level: 'debug', logger, data }),
      info: (logger, data) => logEntries.push({ level: 'info', logger, data }),
      warn: (logger, data) => logEntries.push({ level: 'warn', logger, data }),
      warning: (logger, data) => logEntries.push({ level: 'warn', logger, data }),
      error: (logger, data) => logEntries.push({ level: 'error', logger, data }),
    };

    const client = await setupClient(spyLogger);
    const traceparent = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';

    const lookupRes = await client.callTool({
      name: 'lookup_corporate_by_number',
      arguments: { corporate_number: '5111101000006' },
      _meta: { traceparent },
    });

    const jsonStr = JSON.stringify(lookupRes.structuredContent);
    expect(jsonStr).not.toMatch(
      /requestId|traceId|trace_id|request_id|internal_timestamp|processed_at|0af7651916cd43dd8448eb211c80319c/i,
    );

    const accessLog = logEntries.find((e) => e.logger === 'tool_access');
    expect(accessLog?.data?.trace_id).toBe('0af7651916cd43dd8448eb211c80319c');
  });
});

describe('MCP Resources integration', () => {
  it('resources/list returns UI resources only', async () => {
    const client = await setupClient();
    const result = await client.listResources();
    const names = result.resources.map((r) => r.uri);
    expect(names).not.toContain('attribution://houjin-bangou');
    expect(names).toContain('ui://corporate-card/mcp-app.html');
    expect(names).toContain('ui://search-results/mcp-app.html');
    expect(result.resources).toHaveLength(2);
  });

  it('resources/templates/list returns empty list', async () => {
    const client = await setupClient();
    const result = await client.listResourceTemplates();
    expect(result.resourceTemplates).toEqual([]);
  });

  it('resources/read on unregistered resources rejects', async () => {
    const client = await setupClient();
    await expect(client.readResource({ uri: 'attribution://houjin-bangou' })).rejects.toThrow();
    await expect(client.readResource({ uri: 'corp://5111101000006' })).rejects.toThrow();
  });

  it('resources/read ui://corporate-card/mcp-app.html returns MCP App HTML', async () => {
    const client = await setupClient();
    const result = await client.readResource({ uri: 'ui://corporate-card/mcp-app.html' });
    const first = result.contents[0];
    if (first === undefined || !('text' in first) || typeof first.text !== 'string') {
      throw new Error('Expected text resource');
    }
    expect(first.mimeType).toContain('text/html');
    expect(first.text).toContain('Corporate Card');
  });

  it('resources/read ui://search-results/mcp-app.html returns MCP App HTML', async () => {
    const client = await setupClient();
    const result = await client.readResource({ uri: 'ui://search-results/mcp-app.html' });
    const first = result.contents[0];
    if (first === undefined || !('text' in first) || typeof first.text !== 'string') {
      throw new Error('Expected text resource');
    }
    expect(first.mimeType).toContain('text/html');
    expect(first.text).toContain('Search Results');
  });
});

describe('MCP Completion integration', () => {
  it('completion/complete on unregistered resource or unknown prompt returns empty values', async () => {
    const client = await setupClient();
    const resResource = await client.complete({
      ref: { type: 'ref/resource', uri: 'corp://5111101000006' },
      argument: { name: 'corporate_number', value: '511' },
    });
    expect(resResource.completion.values).toEqual([]);

    const resUnknownPrompt = await client.complete({
      ref: { type: 'ref/prompt', name: 'non-existent-prompt' },
      argument: { name: 'company_name', value: 'スグクル' },
    });
    expect(resUnknownPrompt.completion.values).toEqual([]);
  });

  it('completion/complete completes location_hint prefectures and company_list_text last line', async () => {
    const client = await setupClient();
    const prefRes = await client.complete({
      ref: { type: 'ref/prompt', name: 'company-master-record' },
      argument: { name: 'location_hint', value: '鹿児' },
    });
    expect(prefRes.completion.values).toEqual(['鹿児島県']);

    const prefCodeRes = await client.complete({
      ref: { type: 'ref/prompt', name: 'company-master-record' },
      argument: { name: 'location_hint', value: '46' },
    });
    expect(prefCodeRes.completion.values).toEqual(['鹿児島県']);

    const listRes = await client.complete({
      ref: { type: 'ref/prompt', name: 'sales-list-enrichment' },
      argument: { name: 'company_list_text', value: 'トヨタ自動車株式会社\n（株）スグクル' },
    });
    expect(listRes.completion.values.length).toBeGreaterThan(0);
    expect(listRes.completion.values[0]).toContain('トヨタ自動車株式会社\n');

    // Disallowed control chars, Bidi-only inputs, and overly long strings return empty completion safely
    for (const badValue of ['\u202E', '\u200B', 'テスト\u0000', 'あ'.repeat(201)]) {
      const badComp = await client.complete({
        ref: { type: 'ref/prompt', name: 'company-master-record' },
        argument: { name: 'company_name', value: badValue },
      });
      expect(badComp.completion.values).toEqual([]);
    }
  });
});

describe('Privacy-preserving access logging in tools', () => {
  it('lookup_corporate_by_number logs tool, count, duration_ms and never the corporate number', async () => {
    const logEntries: Array<{ level: string; logger: string; data?: Record<string, unknown> }> = [];
    const spyLogger: McpLogger = {
      setLevel: () => {},
      getLevel: () => 'info',
      log: (level, logger, data) => logEntries.push({ level, logger, data }),
      debug: (logger, data) => logEntries.push({ level: 'debug', logger, data }),
      info: (logger, data) => logEntries.push({ level: 'info', logger, data }),
      warn: (logger, data) => logEntries.push({ level: 'warn', logger, data }),
      warning: (logger, data) => logEntries.push({ level: 'warn', logger, data }),
      error: (logger, data) => logEntries.push({ level: 'error', logger, data }),
    };

    const client = await setupClient(spyLogger);
    const targetNumber = '5111101000006';
    await client.callTool({
      name: 'lookup_corporate_by_number',
      arguments: { corporate_number: targetNumber },
    });

    const accessLog = logEntries.find((e) => e.logger === 'tool_access');
    expect(accessLog).toBeDefined();
    expect(accessLog?.data?.tool).toBe('lookup_corporate_by_number');
    expect(accessLog?.data?.count).toBe(1);
    expect(typeof accessLog?.data?.duration_ms).toBe('number');
    expect(JSON.stringify(accessLog?.data)).not.toContain(targetNumber);
  });

  it('search_corporate_by_name logs tool, count, duration_ms and never the query word', async () => {
    const logEntries: Array<{ level: string; logger: string; data?: Record<string, unknown> }> = [];
    const spyLogger: McpLogger = {
      setLevel: () => {},
      getLevel: () => 'info',
      log: (level, logger, data) => logEntries.push({ level, logger, data }),
      debug: (logger, data) => logEntries.push({ level: 'debug', logger, data }),
      info: (logger, data) => logEntries.push({ level: 'info', logger, data }),
      warn: (logger, data) => logEntries.push({ level: 'warn', logger, data }),
      warning: (logger, data) => logEntries.push({ level: 'warn', logger, data }),
      error: (logger, data) => logEntries.push({ level: 'error', logger, data }),
    };

    const client = await setupClient(spyLogger);
    const queryWord = 'テスト企業名検索ワード';
    await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: queryWord },
    });

    const accessLog = logEntries.find((e) => e.logger === 'tool_access');
    expect(accessLog).toBeDefined();
    expect(accessLog?.data?.tool).toBe('search_corporate_by_name');
    expect(accessLog?.data?.count).toBe(1);
    expect(typeof accessLog?.data?.duration_ms).toBe('number');
    expect(JSON.stringify(accessLog?.data)).not.toContain(queryWord);
  });
});

describe('Phase 1 MCP Tools Web-API integration (en_name/en_address, lifecycle, target=3 fallback, Zengin)', () => {
  it('lookup_corporate_by_number returns en_name, en_address, assignment_date, change_date, process_code, process_label identically in web-api mode', async () => {
    const richCorp = {
      ...sampleActiveCorporation,
      corporate_number: '9340001026142',
      process: '11',
      assignment_date: '2023-12-01',
      change_date: '2026-07-15',
      name: 'スグクル株式会社',
      en_name: 'Sugukuru Co., Ltd.',
      en_prefecture_name: 'Kagoshima',
      en_city_name: '1-2-32 Kokubuchuo, Kirishima-shi',
      en_address_outside: '',
    };
    const customClient: NtaClient = {
      async lookupByNumber() {
        return Result.ok({
          header: { lastUpdateDate: '2026-10-12', count: 1, divideNumber: 1, divideSize: 1 },
          corporations: [richCorp],
        });
      },
      async searchByName() {
        return Result.ok({
          header: { lastUpdateDate: '2026-10-12', count: 0, divideNumber: 1, divideSize: 1 },
          corporations: [],
        });
      },
      async ping() {
        return Result.ok(true);
      },
    };

    const server = new McpServer({ name: 'test-phase1-server', version: '1.0.0' });
    const logger = createMcpLogger(server.server, 'info');
    registerAllTools(server, { ntaClient: customClient, logger });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    await client.listTools();

    const res = await client.callTool({
      name: 'lookup_corporate_by_number',
      arguments: { corporate_number: '9340001026142' },
    });
    expect(res.isError).toBeFalsy();
    const sc = res.structuredContent as { corporation: Record<string, unknown> };
    expect(sc.corporation.en_name).toBe('Sugukuru Co., Ltd.');
    expect(sc.corporation.en_address).toBe('1-2-32 Kokubuchuo, Kirishima-shi, Kagoshima');
    expect(sc.corporation.assignment_date).toBe('2023-12-01');
    expect(sc.corporation.change_date).toBe('2026-07-15');
    expect(sc.corporation.process_code).toBe('11');
    expect(sc.corporation.process_label).toBe('商号又は名称の変更');

    const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
    expect(text).toContain('英語表記: Sugukuru Co., Ltd.');
    expect(text).toContain('英語所在地: 1-2-32 Kokubuchuo, Kirishima-shi, Kagoshima');
    expect(text).toContain('指定年月日: 2023-12-01');
    expect(text).toContain('直近変更: 2026-07-15 (商号又は名称の変更)');
  });

  it('search_corporate_by_name handles pure-Latin target=3 + cursor target preservation, HTTP 400 / 0-hit target=1 fallback, and Zengin decoding in web-api mode', async () => {
    const calls: Array<{ name: string; target?: string }> = [];
    const customClient: NtaClient = {
      async lookupByNumber() {
        return Result.err(new NtaApiError('Not found', 'http_404', 404));
      },
      async searchByName(params) {
        calls.push({ name: params.name, target: params.target });
        if (params.name === 'Apple Japan' && params.target === '3') {
          return Result.ok({
            header: { lastUpdateDate: '2026-10-12', count: 2, divideNumber: 1, divideSize: 1 },
            corporations: [
              {
                ...sampleActiveCorporation,
                corporate_number: '9340001026142',
                name: 'Ａｐｐｌｅ　Ｊａｐａｎ合同会社',
                en_name: 'Apple Japan, Inc.',
              },
              {
                ...sampleActiveCorporation,
                corporate_number: '5111101000006',
                name: 'Ａｐｐｌｅ　Ｊａｐａｎサービス株式会社',
                en_name: 'Apple Japan Services K.K.',
              },
            ],
          });
        }
        if (params.name === 'BadSymbol!' && params.target === '3') {
          return Result.err(new NtaApiError('Bad Request', 'http_400', 400));
        }
        if (params.name === 'EmptyEn' && params.target === '3') {
          return Result.ok({
            header: { lastUpdateDate: '2026-10-12', count: 1, divideNumber: 1, divideSize: 1 },
            corporations: [sampleDeletedCorporation], // process === '99' only -> 0 active hits
          });
        }
        return Result.ok({
          header: { lastUpdateDate: '2026-10-12', count: 2, divideNumber: 1, divideSize: 1 },
          corporations: [
            {
              ...sampleActiveCorporation,
              name: `${params.name}株式会社`,
              en_name: '',
            },
            {
              ...sampleMergedCorporation,
              name: `${params.name}第2株式会社`,
              en_name: 'Second Corp.',
            },
          ],
        });
      },
      async ping() {
        return Result.ok(true);
      },
    };

    const server = new McpServer({ name: 'test-phase1-search', version: '1.0.0' });
    const logger = createMcpLogger(server.server, 'info');
    registerAllTools(server, { ntaClient: customClient, logger });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    await client.listTools();

    // 1. Pure-Latin hit via target='3' & next_cursor encodes target='3' for page 2
    calls.length = 0;
    const latinPage1 = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'Ａｐｐｌｅ　Ｊａｐａｎ', limit: 1 },
    });
    expect(latinPage1.isError).toBeFalsy();
    expect(calls).toEqual([{ name: 'Apple Japan', target: '3' }]);
    const p1Sc = latinPage1.structuredContent as {
      results: Array<{ en_name?: string | null }>;
      next_cursor: string | null;
    };
    expect(p1Sc.results[0]?.en_name).toBe('Apple Japan, Inc.');
    expect(p1Sc.next_cursor).not.toBeNull();
    expect(decodeNameSearchCursor(p1Sc.next_cursor ?? '')?.target).toBe('3');

    calls.length = 0;
    const latinPage2 = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'Ａｐｐｌｅ　Ｊａｐａｎ', limit: 1, cursor: p1Sc.next_cursor ?? '' },
    });
    expect(latinPage2.isError).toBeFalsy();
    expect(calls).toEqual([{ name: 'Apple Japan', target: '3' }]);

    // 2. HTTP 400 from target='3' falls back to target='1' and encodes target='1' in next_cursor
    calls.length = 0;
    const badSymRes = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'BadSymbol!', limit: 1 },
    });
    expect(badSymRes.isError).toBeFalsy();
    expect(calls).toEqual([
      { name: 'BadSymbol!', target: '3' },
      { name: 'BadSymbol!', target: '1' },
    ]);
    const badSymSc = badSymRes.structuredContent as {
      results: Array<{ en_name?: string | null }>;
      next_cursor: string | null;
    };
    expect(badSymSc.results[0]?.en_name).toBeNull();
    expect(decodeNameSearchCursor(badSymSc.next_cursor ?? '')?.target).toBe('1');

    // 3. 0 non-99 hits from target='3' falls back to target='1'
    calls.length = 0;
    const emptyEnRes = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'EmptyEn', limit: 1 },
    });
    expect(emptyEnRes.isError).toBeFalsy();
    expect(calls).toEqual([
      { name: 'EmptyEn', target: '3' },
      { name: 'EmptyEn', target: '1' },
    ]);

    // 4. Zengin kana query decodes Zengin prefix/suffix before calling Web-API target='1'
    calls.length = 0;
    const zenginRes = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'ｶ)ｽｸﾞｸﾙ' },
    });
    expect(zenginRes.isError).toBeFalsy();
    expect(calls).toEqual([{ name: '株式会社スグクル', target: '1' }]);

    // 5. normalize_company_name decodes Zengin kana into canonical legal type + core
    const normRes = await client.callTool({
      name: 'normalize_company_name',
      arguments: { raw_name: 'ｶ)ｽｸﾞｸﾙ' },
    });
    expect(normRes.isError).toBeFalsy();
    expect(normRes.structuredContent).toEqual({
      normalized_name: '株式会社スグクル',
      legal_type: '株式会社',
      search_query_optimized: 'スグクル',
    });
  });

  it('search_corporate_by_name preserves zenginCore=true across cursor pages when mae_kabu Zengin fallback hits multiple pages (ｶ)ﾃｽﾄ)', async () => {
    const calls: Array<{ name: string; target?: string }> = [];
    const customClient: NtaClient = {
      async lookupByNumber() {
        return Result.err(new NtaApiError('Not found', 'http_404', 404));
      },
      async searchByName(params) {
        calls.push({ name: params.name, target: params.target });
        if (params.name === '株式会社テスト') {
          return Result.ok({
            header: { lastUpdateDate: '2026-10-12', count: 0, divideNumber: 1, divideSize: 1 },
            corporations: [],
          });
        }
        if (params.name === 'テスト') {
          const corps = Array.from({ length: 15 }, (_, i) => ({
            ...sampleActiveCorporation,
            corporate_number: String(2000000000000 + i),
            name: `テスト第${i + 1}株式会社`,
          }));
          return Result.ok({
            header: { lastUpdateDate: '2026-10-12', count: 15, divideNumber: 1, divideSize: 1 },
            corporations: corps,
          });
        }
        return Result.ok({
          header: { lastUpdateDate: '2026-10-12', count: 0, divideNumber: 1, divideSize: 1 },
          corporations: [],
        });
      },
      async ping() {
        return Result.ok(true);
      },
    };

    const server = new McpServer({ name: 'test-zengin-cursor', version: '1.0.0' });
    const logger = createMcpLogger(server.server, 'info');
    registerAllTools(server, { ntaClient: customClient, logger });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    await client.listTools();

    // Page 1: '株式会社テスト' returns 0 -> falls back to 'テスト' (15 rows), returns 10 + cursor with zenginCore: true
    calls.length = 0;
    const p1 = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'ｶ)ﾃｽﾄ', limit: 10 },
    });
    expect(p1.isError).toBeFalsy();
    expect(calls).toEqual([
      { name: '株式会社テスト', target: '1' },
      { name: 'テスト', target: '1' },
    ]);
    const p1Sc = p1.structuredContent as {
      results: Array<{ corporate_number: string }>;
      total_count: number;
      next_cursor: string | null;
    };
    expect(p1Sc.total_count).toBe(15);
    expect(p1Sc.results).toHaveLength(10);
    expect(p1Sc.next_cursor).not.toBeNull();
    expect(decodeNameSearchCursor(p1Sc.next_cursor ?? '')?.zenginCore).toBe(true);

    // Page 2: cursor carries zenginCore=true -> queries 'テスト' directly (not '株式会社テスト') and returns remaining 5 rows
    calls.length = 0;
    const p2 = await client.callTool({
      name: 'search_corporate_by_name',
      arguments: { name: 'ｶ)ﾃｽﾄ', limit: 10, cursor: p1Sc.next_cursor ?? '' },
    });
    expect(p2.isError).toBeFalsy();
    expect(calls).toEqual([{ name: 'テスト', target: '1' }]);
    const p2Sc = p2.structuredContent as {
      results: Array<{ corporate_number: string }>;
      next_cursor: string | null;
    };
    expect(p2Sc.results).toHaveLength(5);
    expect(p2Sc.next_cursor).toBeNull();
    const allNums = [...p1Sc.results, ...p2Sc.results].map((r) => r.corporate_number);
    expect(new Set(allNums).size).toBe(15);
  });
});
