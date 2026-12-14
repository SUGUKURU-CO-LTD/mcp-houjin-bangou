import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createApp, buildServerCard, buildAiCatalog } from '../../src/server.js';
import {
  IpRateLimiter,
  isOriginAllowed,
  normalizeOrigin,
  normalizeOriginPattern,
  parseAllowedOrigins,
} from '../../src/lib/http-security.js';
import pino from 'pino';

const silentLogger = pino({ level: 'silent' });

async function startTestServer(options: Parameters<typeof createApp>[0]): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = createApp({ ...options, logger: silentLogger });
  const server: Server = await new Promise((resolveServer) => {
    const s = app.listen(0, '127.0.0.1', () => resolveServer(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      }),
  };
}

describe('SLA2-327 & Streamable HTTP Compliance: Origin・CORS・405 Allow・400/413・RateLimit・Server Card', () => {
  describe('1. Origin 検証 & CORS exposedHeaders (MCP Streamable HTTP 仕様 MUST)', () => {
    let baseUrl = '';
    let closeServer: () => Promise<void>;

    beforeAll(async () => {
      const started = await startTestServer({
        allowedOrigins: 'https://claude.ai, https://chatgpt.com/',
        rateLimitMaxRequests: 100,
      });
      baseUrl = started.baseUrl;
      closeServer = started.close;
    });

    afterAll(async () => {
      await closeServer();
    });

    it('normalizeOrigin / parseAllowedOrigins が末尾スラッシュや大文字小文字を正規化し、パス・クエリ・ユーザー情報付きを拒否する', () => {
      expect(normalizeOrigin('HTTPS://Claude.AI/')).toBe('https://claude.ai');
      expect(normalizeOrigin('https://claude.ai/', false)).toBe('');
      expect(normalizeOrigin('https://claude.ai/evil')).toBe('');
      expect(normalizeOrigin('https://attacker@claude.ai')).toBe('');
      expect(normalizeOrigin('https://user:pass@claude.ai')).toBe('');
      expect(normalizeOrigin('https://claude.ai?foo=bar')).toBe('');
      expect(normalizeOrigin('https://claude.ai?')).toBe('');
      expect(normalizeOrigin('https://claude.ai#frag')).toBe('');
      expect(normalizeOrigin('https://claude.ai#')).toBe('');
      expect(normalizeOrigin('null')).toBe('');
      expect(normalizeOrigin('not-a-url')).toBe('');
      expect(normalizeOrigin('https://*')).toBe('');
      expect(normalizeOrigin('https://*.claudemcpcontent.com')).toBe('');
      const set = parseAllowedOrigins(
        'https://claude.ai/, https://chatgpt.com , https://evil.example/path, https://u@claude.ai',
      );
      expect(set.has('https://claude.ai')).toBe(true);
      expect(set.has('https://chatgpt.com')).toBe(true);
      expect(set.size).toBe(2);
    });

    it('normalizeOriginPattern / isOriginAllowed が https://*.claudemcpcontent.com 等のサブドメインワイルドカードを厳格に検証し、基底ドメインや類似ドメイン偽装を拒否する', async () => {
      expect(normalizeOriginPattern('https://*.ClaudeMcpContent.com/')).toBe(
        'https://*.claudemcpcontent.com',
      );
      expect(normalizeOriginPattern('https://*.claudemcpcontent.com:443')).toBe(
        'https://*.claudemcpcontent.com',
      );
      expect(normalizeOriginPattern('https://*.claudemcpcontent.com:8443')).toBe(
        'https://*.claudemcpcontent.com:8443',
      );
      // 広すぎるワイルドカードやパス付きは拒否
      expect(normalizeOriginPattern('*')).toBe('');
      expect(normalizeOriginPattern('https://*')).toBe('');
      expect(normalizeOriginPattern('https://*.com')).toBe('');
      expect(normalizeOriginPattern('https://*.claudemcpcontent.com/path')).toBe('');
      expect(normalizeOriginPattern(`https://*.${'a'.repeat(305)}.com`)).toBe('');

      const policy = parseAllowedOrigins('https://claude.ai, https://*.claudemcpcontent.com');
      expect(
        isOriginAllowed('https://8f058fb7f78ca393f011df6cd740a8eb.claudemcpcontent.com', policy),
      ).toBe(true);
      expect(isOriginAllowed('https://evil.nested.claudemcpcontent.com', policy)).toBe(false);
      expect(isOriginAllowed('https://claudemcpcontent.com', policy)).toBe(false);
      expect(isOriginAllowed('https://evilclaudemcpcontent.com', policy)).toBe(false);
      expect(
        isOriginAllowed('http://8f058fb7f78ca393f011df6cd740a8eb.claudemcpcontent.com', policy),
      ).toBe(false);
      expect(
        isOriginAllowed(
          'https://8f058fb7f78ca393f011df6cd740a8eb.claudemcpcontent.com:8443',
          policy,
        ),
      ).toBe(false);
      expect(
        isOriginAllowed('https://8f058fb7f78ca393f011df6cd740a8eb.claudemcpcontent.com/', policy),
      ).toBe(false);

      const wildcardServer = await startTestServer({
        allowedOrigins: 'https://claude.ai, https://*.claudemcpcontent.com',
        glamaChallengeToken: 'glama-verify-xyz',
      });
      try {
        const sandboxOrigin = 'https://8f058fb7f78ca393f011df6cd740a8eb.claudemcpcontent.com';
        const okRes = await fetch(`${wildcardServer.baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            Origin: sandboxOrigin,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 99,
            method: 'initialize',
            params: {
              protocolVersion: '2025-11-25',
              capabilities: {},
              clientInfo: { name: 'claude-mcp-app', version: '1.0.0' },
            },
          }),
        });
        expect(okRes.status).toBe(200);
        expect(okRes.headers.get('access-control-allow-origin')).toBe(sandboxOrigin);
        const initBody = (await okRes.json()) as {
          result: { serverInfo: { icons?: Array<{ src: string }> } };
        };
        expect(
          initBody.result.serverInfo.icons?.[0]?.src.startsWith('data:image/png;base64,'),
        ).toBe(true);

        const spoofRes = await fetch(`${wildcardServer.baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            Origin: 'https://evilclaudemcpcontent.com',
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 100, method: 'ping' }),
        });
        expect(spoofRes.status).toBe(403);

        // /.well-known/glama.json と /mcp/.well-known/glama.json は任意の Origin から公開参照可能
        for (const glamaPath of ['/.well-known/glama.json', '/mcp/.well-known/glama.json']) {
          const glamaRes = await fetch(`${wildcardServer.baseUrl}${glamaPath}`, {
            headers: { Origin: 'https://glama.ai' },
          });
          expect(glamaRes.status).toBe(200);
          expect(glamaRes.headers.get('access-control-allow-origin')).toBe('*');
          expect(await glamaRes.json()).toEqual({
            $schema: 'https://glama.ai/mcp/schemas/server.json',
            maintainers: ['sugukurukabe', 'kabebe'],
            challengeToken: 'glama-verify-xyz',
          });
        }
      } finally {
        await wildcardServer.close();
      }
    });

    it('Origin ヘッダーが無いリクエスト（サーバー間通信・CLI・ヘルスチェック）は許可される', async () => {
      const healthRes = await fetch(`${baseUrl}/health`);
      expect(healthRes.status).toBe(200);

      const mcpRes = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'test-cli', version: '1.0.0' },
          },
        }),
      });
      expect(mcpRes.status).toBe(200);
    });

    it('ALLOWED_ORIGINS に含まれる Origin ヘッダーは許可され、Access-Control-Expose-Headers にプロトコル/レート制限ヘッダーが含まれる', async () => {
      const mcpRes = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          Origin: 'https://claude.ai',
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'browser-client', version: '1.0.0' },
          },
        }),
      });
      expect(mcpRes.status).toBe(200);
      expect(mcpRes.headers.get('access-control-allow-origin')).toBe('https://claude.ai');
      const exposed = mcpRes.headers.get('access-control-expose-headers') ?? '';
      expect(exposed).toContain('MCP-Protocol-Version');
      expect(exposed).toContain('Mcp-Session-Id');
      expect(exposed).toContain('Retry-After');

      // OPTIONS /mcp プリフライトは許可メソッドを POST, OPTIONS のみに限定して返す
      const preflightRes = await fetch(`${baseUrl}/mcp`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://claude.ai',
          'Access-Control-Request-Method': 'POST',
        },
      });
      expect(preflightRes.status).toBe(204);
      expect(preflightRes.headers.get('access-control-allow-origin')).toBe('https://claude.ai');
      const allowMethods = preflightRes.headers.get('access-control-allow-methods') ?? '';
      expect(allowMethods).toContain('POST');
      expect(allowMethods).toContain('OPTIONS');
      expect(allowMethods).not.toContain('DELETE');
      expect(allowMethods).not.toContain('PUT');
      expect(allowMethods).not.toContain('GET');
    });

    it('ALLOWED_ORIGINS に含まれない不正な Origin ヘッダー（パス・ユーザー情報・末尾スラッシュ偽装含む）は /mcp で HTTP 403 を返し、公開ディスカバリ・ヘルスチェックは参照可能とする', async () => {
      for (const badOrigin of [
        'https://evil.example.com',
        'http://localhost:9999',
        'null',
        'https://claude.ai/evil',
        'https://attacker@claude.ai',
        'https://claude.ai?foo=bar',
        'https://claude.ai#frag',
        'https://claude.ai/',
      ]) {
        const mcpRes = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            Origin: badOrigin,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }),
        });
        expect(mcpRes.status).toBe(403);
        expect(mcpRes.headers.get('access-control-allow-origin')).toBeNull();
        const body = (await mcpRes.json()) as { error?: { message?: string } };
        expect(body.error?.message).toContain('Forbidden: Origin not allowed');

        const optionsRes = await fetch(`${baseUrl}/mcp`, {
          method: 'OPTIONS',
          headers: {
            Origin: badOrigin,
            'Access-Control-Request-Method': 'POST',
          },
        });
        expect(optionsRes.status).toBe(403);
        expect(optionsRes.headers.get('access-control-allow-origin')).toBeNull();

        // 公開メタデータエンドポイントはブラウザベースのレジストリクローラ・検証ツールから参照可能
        const healthRes = await fetch(`${baseUrl}/health`, {
          headers: { Origin: badOrigin },
        });
        expect(healthRes.status).toBe(200);
        expect(healthRes.headers.get('access-control-allow-origin')).toBe('*');

        const cardRes = await fetch(`${baseUrl}/.well-known/mcp.json`, {
          headers: { Origin: badOrigin },
        });
        expect(cardRes.status).toBe(200);
        expect(cardRes.headers.get('access-control-allow-origin')).toBe('*');

        const sep1649CardRes = await fetch(`${baseUrl}/.well-known/mcp/server-card.json`, {
          headers: { Origin: badOrigin },
        });
        expect(sep1649CardRes.status).toBe(200);
        expect(sep1649CardRes.headers.get('access-control-allow-origin')).toBe('*');

        const catRes = await fetch(`${baseUrl}/.well-known/ai-catalog.json`, {
          headers: { Origin: badOrigin },
        });
        expect(catRes.status).toBe(200);
        expect(catRes.headers.get('access-control-allow-origin')).toBe('*');
      }
    });

    it('GET / DELETE / PUT /mcp は HTTP 405 と Allow: POST, OPTIONS ヘッダー、JSON-RPC error を返す (RFC 9110 §15.5.6)', async () => {
      for (const method of ['GET', 'DELETE', 'PUT']) {
        const res = await fetch(`${baseUrl}/mcp`, { method });
        expect(res.status).toBe(405);
        expect(res.headers.get('allow')).toBe('POST, OPTIONS');
        const body = (await res.json()) as { error?: { code?: number } };
        expect(body.error?.code).toBe(-32000);
      }
    });

    it('不正な JSON は HTTP 400 (-32700 Parse error)、64KB超過ボディは HTTP 413 (-32000) を返す（500 にならないこと）', async () => {
      const badJsonRes = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: '{bad json',
      });
      expect(badJsonRes.status).toBe(400);
      const badJsonBody = (await badJsonRes.json()) as { error?: { code?: number } };
      expect(badJsonBody.error?.code).toBe(-32700);

      const largeRes = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', pad: 'x'.repeat(70_000) }),
      });
      expect(largeRes.status).toBe(413);
      const largeBody = (await largeRes.json()) as { error?: { code?: number } };
      expect(largeBody.error?.code).toBe(-32000);
    });
  });

  describe('2. レート制限（IP単位）と偽の X-Forwarded-For による回避防止・JSON-RPC error 統一', () => {
    it('Cloud Run (trust proxy = 1) 環境で、tools/call・バッチ配列を含む超過要求に HTTP 429 JSON-RPC error を返す', async () => {
      const started = await startTestServer({
        trustProxy: 1,
        rateLimitWindowMs: 60_000,
        rateLimitMaxRequests: 3,
      });

      try {
        const sendWithSpoofedXff = async (
          spoofedIp: string,
          realClientIp = '203.0.113.50',
          payload: unknown = {
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-11-25',
              capabilities: {},
              clientInfo: { name: 'rate-limit-test', version: '1.0.0' },
            },
          },
        ) => {
          return fetch(`${started.baseUrl}/mcp`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json, text/event-stream',
              'X-Forwarded-For': `${spoofedIp}, ${realClientIp}`,
            },
            body: JSON.stringify(payload),
          });
        };

        expect((await sendWithSpoofedXff('198.51.100.1')).status).toBe(200);
        expect((await sendWithSpoofedXff('198.51.100.2')).status).toBe(200);
        expect((await sendWithSpoofedXff('198.51.100.3')).status).toBe(200);

        // 4回目: tools/call でも標準 JSON-RPC error (-32000) を返す
        const r4 = await sendWithSpoofedXff('198.51.100.99', '203.0.113.50', {
          jsonrpc: '2.0',
          id: 42,
          method: 'tools/call',
          params: {
            name: 'validate_corporate_number',
            arguments: { corporate_number: '5111101000006' },
          },
        });
        expect(r4.status).toBe(429);
        expect(Number(r4.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
        const errBody = (await r4.json()) as {
          id?: number;
          error?: {
            code?: number;
            data?: {
              code?: string;
              error_code?: string;
              retryable?: boolean;
              retryAfterSeconds?: number;
            };
          };
        };
        expect(errBody.id).toBe(42);
        expect(errBody.error?.code).toBe(-32000);
        expect(errBody.error?.data?.code).toBe('RATE_LIMITED');
        expect(errBody.error?.data?.error_code).toBe('RATE_LIMITED');
        expect(errBody.error?.data?.retryable).toBe(true);
        expect(errBody.error?.data?.retryAfterSeconds).toBeGreaterThanOrEqual(1);

        // 5回目: JSON-RPC バッチ配列に対しても配列形式で各 id の error を返す
        const rBatch = await sendWithSpoofedXff('198.51.100.100', '203.0.113.50', [
          { jsonrpc: '2.0', id: 'a', method: 'ping' },
          { jsonrpc: '2.0', id: 'b', method: 'tools/list' },
        ]);
        expect(rBatch.status).toBe(429);
        const batchBody = (await rBatch.json()) as Array<{ id: string; error: { code: number } }>;
        expect(batchBody).toHaveLength(2);
        expect(batchBody[0]?.id).toBe('a');
        expect(batchBody[1]?.id).toBe('b');

        // 別の実クライアント IP (203.0.113.51) からのリクエストは通過する
        const otherClientRes = await sendWithSpoofedXff('198.51.100.1', '203.0.113.51');
        expect(otherClientRes.status).toBe(200);
      } finally {
        await started.close();
      }
    });

    it('プロキシ無し直結 (trust proxy = 0) 環境でも、偽の X-Forwarded-For を毎回変えてもレート制限を回避できない', async () => {
      const started = await startTestServer({
        trustProxy: 0,
        rateLimitWindowMs: 60_000,
        rateLimitMaxRequests: 2,
      });

      try {
        const sendDirectWithSpoofedXff = async (spoofedIp: string) => {
          return fetch(`${started.baseUrl}/mcp`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json, text/event-stream',
              'X-Forwarded-For': spoofedIp,
            },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'initialize',
              params: {
                protocolVersion: '2025-11-25',
                capabilities: {},
                clientInfo: { name: 'direct-test', version: '1.0.0' },
              },
            }),
          });
        };

        expect((await sendDirectWithSpoofedXff('10.0.0.1')).status).toBe(200);
        expect((await sendDirectWithSpoofedXff('10.0.0.2')).status).toBe(200);
        expect((await sendDirectWithSpoofedXff('10.0.0.3')).status).toBe(429);
      } finally {
        await started.close();
      }
    });

    it('IpRateLimiter がウィンドウ経過後にカウントをリセットする', () => {
      const limiter = new IpRateLimiter({ windowMs: 1000, maxRequests: 2 });
      expect(limiter.consume('203.0.113.1', 1000).allowed).toBe(true);
      expect(limiter.consume('203.0.113.1', 1500).allowed).toBe(true);
      const blocked = limiter.consume('203.0.113.1', 1800);
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfterSeconds).toBe(1);
      expect(limiter.consume('203.0.113.1', 2001).allowed).toBe(true);
    });

    it('IpRateLimiter が大量の異なる IP フラッド時でも maxBuckets 上限内にメモリを有界化し、期限切れを掃除する', () => {
      const limiter = new IpRateLimiter({ windowMs: 1000, maxRequests: 1, maxBuckets: 4 });
      for (let i = 1; i <= 10; i++) {
        expect(limiter.consume(`198.51.100.${i}`, 1000).allowed).toBe(true);
        expect(limiter.size).toBeLessThanOrEqual(4);
      }
      expect(limiter.size).toBe(4);
      // 直近に残っている IP (198.51.100.10) は同一ウィンドウ内で制限される
      expect(limiter.consume('198.51.100.10', 1000).allowed).toBe(false);
      // ウィンドウ経過後の新規 IP で期限切れバケットが掃除される
      expect(limiter.consume('203.0.113.99', 2500).allowed).toBe(true);
      expect(limiter.size).toBe(1);

      // maxBuckets に NaN/0 が渡されてもデフォルト上限へフォールバックし例外・無制限化しない
      const safeLimiter = new IpRateLimiter({
        windowMs: 1000,
        maxRequests: 1,
        maxBuckets: Number.NaN,
      });
      expect(safeLimiter.consume('198.51.100.1', 1000).allowed).toBe(true);
      expect(safeLimiter.size).toBe(1);
    });
  });

  describe('3. capabilities の listChanged: false と Server Card (/.well-known/mcp.json & ai-catalog.json) の整合性', () => {
    let baseUrl = '';
    let closeServer: () => Promise<void>;

    beforeAll(async () => {
      const started = await startTestServer({});
      baseUrl = started.baseUrl;
      closeServer = started.close;
    });

    afterAll(async () => {
      await closeServer();
    });

    it('MCP initialize レスポンスの capabilities で listChanged がすべて false であり、logging が含まれない', async () => {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 10,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'cap-checker', version: '1.0.0' },
          },
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        result: {
          capabilities: {
            tools?: { listChanged?: boolean };
            resources?: { listChanged?: boolean; subscribe?: boolean };
            prompts?: { listChanged?: boolean };
            logging?: unknown;
          };
        };
      };
      expect(body.result.capabilities.tools).toEqual({ listChanged: false });
      expect(body.result.capabilities.resources).toEqual({
        listChanged: false,
        subscribe: false,
      });
      expect(body.result.capabilities.prompts).toEqual({ listChanged: false });
      expect(body.result.capabilities.logging).toBeUndefined();
    });

    it('MCP initialize 生テキストに data: を含めず RFC 8259 準拠エスケープし、JSON.parse 後にインライン PNG data: URI が復元される', async () => {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 12,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'awesome-remote-mcp-servers-ci', version: '1.0.0' },
          },
        }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
      const rawText = await res.text();
      expect(rawText.includes('data:')).toBe(false);
      expect(rawText.includes('data\\u003a')).toBe(true);
      const parsed = JSON.parse(rawText) as {
        result: {
          serverInfo?: {
            icons?: Array<{ src?: string }>;
          };
        };
      };
      expect(parsed.result.serverInfo?.icons?.[0]?.src?.startsWith('data:image/png;base64,')).toBe(
        true,
      );
    });

    it('MCP initialize レスポンスの instructions に、利用制限と税務免責の日英各2文が含まれること (SLA2-329)', async () => {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 11,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'instructions-checker', version: '1.0.0' },
          },
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        result: {
          instructions?: string;
        };
      };
      const instructions = body.result.instructions ?? '';
      expect(instructions).toContain(
        'lookup_invoice_issuer は、利用者が示した登録番号を1件ずつ確かめるためのものです。番号の範囲を順に照会したり、登録事業者の一覧を作ったりする用途（法人に限った一覧を含む）には使わないでください。',
      );
      expect(instructions).toContain(
        '仕入税額控除を受けられるかを尋ねられたときは、登録の事実だけを示し、控除の可否はほかの要件にもよるため、税理士や税務署に確認するよう案内してください。',
      );
      expect(instructions).toContain(
        'Use lookup_invoice_issuer only to check registration numbers that the user explicitly provides, one at a time. Do not iterate over number ranges or compile lists of registered issuers, including lists limited to corporations.',
      );
      expect(instructions).toContain(
        'When asked whether an input tax credit can be claimed, state only the registration facts and explain that eligibility depends on other requirements; suggest consulting a tax accountant or the tax office.',
      );
    });

    it('GET /.well-known/mcp.json と .well-known/mcp.json ファイル・/.well-known/ai-catalog.json が SEP-2127 準拠で一致する', async () => {
      const res = await fetch(`${baseUrl}/.well-known/mcp.json`);
      expect(res.status).toBe(200);
      const httpCard = (await res.json()) as Record<string, unknown>;

      const filePath = resolve(process.cwd(), '.well-known/mcp.json');
      const fileCard = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;

      expect(httpCard).toEqual(fileCard);
      expect(httpCard).toEqual(buildServerCard());

      const sep1649Res = await fetch(`${baseUrl}/.well-known/mcp/server-card.json`);
      expect(sep1649Res.status).toBe(200);
      expect(await sep1649Res.json()).toEqual(buildServerCard());
      expect(httpCard['$schema']).toBe(
        'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
      );
      expect(httpCard['name']).toBe('jp.co.sugu-kuru/mcp-houjin-bangou');
      expect(httpCard['homepage']).toBe('https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou');
      expect(String(httpCard['description'])).not.toContain('7-primitive');

      const catRes = await fetch(`${baseUrl}/.well-known/ai-catalog.json`);
      expect(catRes.status).toBe(200);
      expect(await catRes.json()).toEqual(buildAiCatalog());

      const auth = httpCard['authentication'] as { required: boolean; note: string };
      expect(auth.required).toBe(false);
      expect(auth.note).not.toContain('OAuth');
      expect(auth.note).not.toContain('SEP-990');

      const caps = httpCard['capabilities'] as Record<string, unknown>;
      expect(caps['tools']).toEqual({ listChanged: false });
      expect(caps['resources']).toEqual({ listChanged: false, subscribe: false });
      expect(caps['prompts']).toEqual({ listChanged: false });
      expect(caps['logging']).toBeUndefined();

      const primitives = httpCard['primitives'] as {
        tools: string[];
        prompts: string[];
        resource_templates: string[];
        resources: string[];
      };
      expect(primitives.tools).toEqual([
        'lookup_corporate_by_number',
        'search_corporate_by_name',
        'lookup_invoice_issuer',
        'verify_counterparty',
        'enrich_corporate_batch',
        'validate_corporate_number',
        'normalize_company_name',
      ]);
      expect(primitives.prompts).toEqual([
        'company-master-record',
        'sales-list-enrichment',
        'customer-master-dedup',
        'invoice-verification-check',
      ]);
      expect(primitives.resource_templates).toEqual([]);
      expect(primitives.resources).toEqual([
        'ui://corporate-card/mcp-app.html',
        'ui://search-results/mcp-app.html',
      ]);

      const maintainer = httpCard['maintainer'] as { email: string };
      expect(maintainer.email).toBe('info@sugu-kuru.co.jp');
    });
  });

  describe.skipIf(!process.env['DATABASE_URL'])(
    '4. 実 DB (PostgreSQL 16) における 3ロール分離 (houjin_admin / houjin_ingest / houjin_reader) の検証',
    () => {
      let adminPool: pg.Pool;
      let roleTestPool: pg.Pool;
      const isolatedDbName = 'test_roles_sla2_327';

      beforeAll(async () => {
        const baseDbUrl = process.env['DATABASE_URL'] ?? '';
        adminPool = new pg.Pool({ connectionString: baseDbUrl });
        await adminPool.query(`DROP DATABASE IF EXISTS ${isolatedDbName}`);
        await adminPool.query(`CREATE DATABASE ${isolatedDbName}`);

        const parsedUrl = new URL(baseDbUrl);
        parsedUrl.pathname = `/${isolatedDbName}`;
        roleTestPool = new pg.Pool({ connectionString: parsedUrl.toString() });

        const drizzleDir = resolve(process.cwd(), 'drizzle');
        const migrationFiles = readdirSync(drizzleDir)
          .filter((f) => f.endsWith('.sql'))
          .sort();
        for (const migrationFile of migrationFiles) {
          const sqlText = readFileSync(resolve(drizzleDir, migrationFile), 'utf8');
          const statements = sqlText
            .split('--> statement-breakpoint')
            .map((s) => s.trim())
            .filter(Boolean);
          for (const stmt of statements) {
            await roleTestPool.query(stmt);
          }
        }

        const rolesSql = readFileSync(
          resolve(process.cwd(), 'docs/deployment/db-roles.sql'),
          'utf8',
        );
        await roleTestPool.query(rolesSql);
      });

      afterAll(async () => {
        if (roleTestPool) {
          await roleTestPool.end();
        }
        if (adminPool) {
          await adminPool.query(`DROP DATABASE IF EXISTS ${isolatedDbName}`);
          await adminPool.end();
        }
      });

      it('houjin_ingest で _new 作成と RENAME 入れ替えができ、入れ替え後も houjin_reader は SELECT のみ可能で書き込み・DDL は拒否される', async () => {
        const client = await roleTestPool.connect();
        try {
          await client.query('SET ROLE houjin_ingest');

          await expect(
            client.query("DELETE FROM public.dataset_versions WHERE source_type = '__never__'"),
          ).rejects.toThrow(/permission denied/);
          await expect(client.query('DROP TABLE public.dataset_versions')).rejects.toThrow(
            /must be owner of table dataset_versions/,
          );

          const verInsert = await client.query<{ id: number }>(
            "INSERT INTO public.dataset_versions (source_type, data_as_of, status, record_count) VALUES ('nta_corporate_download', '2026-10-15', 'active', 1) RETURNING id",
          );
          const versionId = verInsert.rows[0]?.id ?? 0;

          await client.query('DROP TABLE IF EXISTS public.corporate_numbers_new');
          await client.query(
            'CREATE TABLE public.corporate_numbers_new (LIKE public.corporate_numbers INCLUDING DEFAULTS)',
          );
          await client.query(
            `INSERT INTO public.corporate_numbers_new (corporate_number, update_date, name, kind, dataset_version_id) VALUES ('5111101000006', '2026-10-15', 'スグクル株式会社', '301', $1)`,
            [versionId],
          );
          await client.query(
            'ALTER TABLE public.corporate_numbers_new ADD PRIMARY KEY (corporate_number, dataset_version_id)',
          );
          await client.query(
            'ALTER TABLE public.corporate_numbers_new ADD CONSTRAINT corporate_numbers_dataset_version_id_fk FOREIGN KEY (dataset_version_id) REFERENCES public.dataset_versions(id)',
          );
          await client.query('BEGIN');
          await client.query('DROP TABLE IF EXISTS public.corporate_numbers_old');
          await client.query(
            'ALTER TABLE public.corporate_numbers RENAME TO corporate_numbers_old',
          );
          await client.query(
            'ALTER TABLE public.corporate_numbers_new RENAME TO corporate_numbers',
          );
          await client.query('DROP TABLE public.corporate_numbers_old');
          await client.query('COMMIT');
          await client.query('ANALYZE public.corporate_numbers');

          await client.query('SET ROLE houjin_reader');

          const corpSelect = await client.query<{ cnt: number }>(
            'SELECT count(*)::int AS cnt FROM public.corporate_numbers',
          );
          expect(corpSelect.rows[0]?.cnt).toBe(1);

          const invSelect = await client.query<{ cnt: number }>(
            'SELECT count(*)::int AS cnt FROM public.invoice_issuers',
          );
          expect(invSelect.rows[0]?.cnt).toBe(0);

          const verSelect = await client.query<{ cnt: number }>(
            'SELECT count(*)::int AS cnt FROM public.dataset_versions',
          );
          expect(verSelect.rows[0]?.cnt).toBe(1);

          await expect(client.query('DELETE FROM public.corporate_numbers')).rejects.toThrow(
            /permission denied/,
          );
          await expect(client.query('DELETE FROM public.invoice_issuers')).rejects.toThrow(
            /permission denied/,
          );
          await expect(
            client.query(
              "INSERT INTO public.dataset_versions (source_type, data_as_of, status, record_count) VALUES ('nta_corporate_download', '2026-10-15', 'staging', 0)",
            ),
          ).rejects.toThrow(/permission denied/);
          await expect(client.query('CREATE TABLE public.evil_table (id int)')).rejects.toThrow(
            /permission denied/,
          );
          await expect(client.query('DROP TABLE public.corporate_numbers')).rejects.toThrow(
            /must be owner of table|permission denied/,
          );
        } finally {
          await client.query('RESET ROLE');
          client.release();
        }
      });
    },
  );
});
