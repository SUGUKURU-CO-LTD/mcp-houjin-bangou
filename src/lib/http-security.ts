/**
 * HTTP セキュリティミドルウェア（Origin 検証・IP 単位レート制限）
 *
 * 根拠 / Source:
 *   - MCP Streamable HTTP Transport 仕様:
 *     すべての接続で Origin ヘッダーを検証しなければならない (MUST)。
 *     Origin ヘッダーが存在し、かつ許可リストに含まれない場合は HTTP 403 を返す。
 *   - docs/plan/corp-check-interface-v1.md §1.3 制約6, §3.1, §4:
 *     番号を順に試して一覧を作る行為を防ぐため、IP 単位の利用上限を設け、
 *     超えた場合は RATE_LIMITED を返す。
 *   - Linear SLA2-327 (PR A):
 *     Origin 検証（許可リストは環境変数 ALLOWED_ORIGINS で設定、Origin が無いリクエストの扱いを明記）、
 *     レート制限（Cloud Run 前段に合わせた trust proxy 設定と IP 単位制限）。
 */

import type { Request, Response, NextFunction, RequestHandler } from 'express';

export const RATE_LIMIT_ERROR_MESSAGE =
  '利用上限（レート制限）に達しました。しばらく待ってから再試行してください。';

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0x2f) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/**
 * Origin 文字列を正規化する（小文字化・任意で末尾スラッシュ除去）。
 * RFC 6454 の origin 形式 (`scheme://host[:port]`) に違反するパス・クエリ・フラグメント・
 * ユーザー情報 (`user@host`)、空白混入、不正な URL、`'null'` は空文字を返す。
 */
export function normalizeOrigin(origin: string, allowTrailingSlash = true): string {
  const rawTrimmed = origin.trim();
  if (!rawTrimmed || rawTrimmed.toLowerCase() === 'null') {
    return '';
  }
  const trimmed = allowTrailingSlash ? stripTrailingSlashes(rawTrimmed) : rawTrimmed;
  if (
    !trimmed ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    trimmed.includes('@') ||
    /\s/.test(trimmed)
  ) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    if (
      parsed.hostname.includes('*') ||
      parsed.pathname !== '/' ||
      parsed.search !== '' ||
      parsed.hash !== '' ||
      parsed.username !== '' ||
      parsed.password !== ''
    ) {
      return '';
    }
    if (!allowTrailingSlash && rawTrimmed.endsWith('/')) {
      return '';
    }
    return parsed.origin.toLowerCase();
  } catch {
    return '';
  }
}

const WILDCARD_ORIGIN_REGEX =
  /^(https?):\/\/\*\.([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)(?::([1-9][0-9]{0,4}))?$/i;

/**
 * ワイルドカードサブドメイン形式 (`https://*.claudemcpcontent.com` 等) の許可パターンを正規化する。
 * 基底ドメインは最低2ラベル (`example.com`) を必須とし、`https://*` や `https://*.com` は拒否する。
 */
export function normalizeOriginPattern(pattern: string): string {
  const exact = normalizeOrigin(pattern, true);
  if (exact !== '') {
    return exact;
  }

  const trimmed = stripTrailingSlashes(pattern.trim());
  if (!trimmed || trimmed.length > 300) {
    return '';
  }
  const match = WILDCARD_ORIGIN_REGEX.exec(trimmed);
  if (!match) {
    return '';
  }

  const scheme = (match[1] ?? '').toLowerCase();
  const baseDomain = (match[2] ?? '').toLowerCase();
  const rawPort = match[3];

  if (rawPort !== undefined) {
    const portNum = Number(rawPort);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return '';
    }
    const isDefaultPort =
      (scheme === 'https' && portNum === 443) || (scheme === 'http' && portNum === 80);
    if (!isDefaultPort) {
      return `${scheme}://*.${baseDomain}:${portNum}`;
    }
  }

  return `${scheme}://*.${baseDomain}`;
}

/**
 * カンマ区切りの ALLOWED_ORIGINS 環境変数文字列を Set に変換する
 * （厳密な Origin に加え、`https://*.claudemcpcontent.com` 等のサブドメインワイルドカードも保持）
 */
export function parseAllowedOrigins(raw: string): Set<string> {
  if (!raw || raw.trim() === '') {
    return new Set();
  }
  const origins = raw
    .split(',')
    .map((item) => normalizeOriginPattern(item))
    .filter((item) => item.length > 0);
  return new Set(origins);
}

/**
 * リクエストの Origin ヘッダー値が許可リスト（完全一致またはサブドメインワイルドカード）に適合するか判定する。
 */
export function isOriginAllowed(rawOrigin: string, allowedOrigins: Set<string>): boolean {
  const normalized = normalizeOrigin(rawOrigin, false);
  if (!normalized) {
    return false;
  }
  if (allowedOrigins.has(normalized)) {
    return true;
  }

  let parsed: URL | null = null;
  for (const pattern of allowedOrigins) {
    if (!pattern.includes('://*.')) {
      continue;
    }
    if (parsed === null) {
      try {
        parsed = new URL(normalized);
      } catch {
        return false;
      }
    }
    const match = WILDCARD_ORIGIN_REGEX.exec(pattern);
    if (!match) {
      continue;
    }
    const expectedProtocol = `${(match[1] ?? '').toLowerCase()}:`;
    const baseDomain = (match[2] ?? '').toLowerCase();
    const rawExpectedPort = match[3] ?? '';
    const expectedPort =
      (expectedProtocol === 'https:' && rawExpectedPort === '443') ||
      (expectedProtocol === 'http:' && rawExpectedPort === '80')
        ? ''
        : rawExpectedPort;
    if (parsed.protocol !== expectedProtocol || parsed.port !== expectedPort) {
      continue;
    }
    const host = parsed.hostname.toLowerCase();
    if (host.length > baseDomain.length + 1 && host.endsWith(`.${baseDomain}`)) {
      const subPrefix = host.slice(0, host.length - baseDomain.length - 1);
      // RFC 6125 §6.4.3 準拠: ワイルドカード (*) は単一 DNS ラベルのみに一致させ、多段サブドメインは拒否する
      if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subPrefix)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * MCP Streamable HTTP 用 Origin 検証ミドルウェア
 *
 * 【Origin ヘッダーが無いリクエストの扱い】
 * - `Origin` ヘッダーが存在しないリクエスト（`req.headers.origin === undefined`）は許可（通過）する。
 * - 一方、`Origin` ヘッダーが存在する場合（`Origin: null` を含む）は、環境変数 `ALLOWED_ORIGINS` の
 *   許可リストと厳密照合し、含まれない場合はすべて HTTP 403 Forbidden で拒否する。
 */
export function createOriginValidationMiddleware(allowedOrigins: Set<string>): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawOrigin = req.headers.origin;

    // Origin ヘッダーが無いリクエスト（サーバー間通信・CLI・ヘルスチェック）は通過
    if (rawOrigin === undefined) {
      next();
      return;
    }

    if (!isOriginAllowed(rawOrigin, allowedOrigins)) {
      res.status(403).json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Forbidden: Origin not allowed',
        },
        id: null,
      });
      return;
    }

    next();
  };
}

export interface IpRateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxBuckets?: number;
  now?: () => number;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const DEFAULT_MAX_BUCKETS = 10_000;
const CLEANUP_THRESHOLD_RATIO = 0.5;

/**
 * IP 単位の固定ウィンドウ型レートリミッター
 */
export class IpRateLimiter {
  private readonly buckets = new Map<string, RateLimitBucket>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxBuckets: number;
  private readonly cleanupThreshold: number;
  private readonly cleanupMinIntervalMs: number;
  private readonly now: () => number;
  private lastCleanupAt = -Infinity;

  constructor(options: IpRateLimiterOptions) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    const rawMaxBuckets = options.maxBuckets ?? DEFAULT_MAX_BUCKETS;
    this.maxBuckets =
      Number.isFinite(rawMaxBuckets) && rawMaxBuckets >= 1
        ? Math.floor(rawMaxBuckets)
        : DEFAULT_MAX_BUCKETS;
    this.cleanupThreshold = Math.max(1, Math.floor(this.maxBuckets * CLEANUP_THRESHOLD_RATIO));
    this.cleanupMinIntervalMs = Math.min(options.windowMs, 10_000);
    this.now = options.now ?? (() => Date.now());
  }

  get size(): number {
    return this.buckets.size;
  }

  consume(clientIp: string, nowMs?: number): RateLimitCheckResult {
    const currentTime = nowMs ?? this.now();

    const existing = this.buckets.get(clientIp);
    if (!existing || currentTime >= existing.resetAt) {
      if (!existing && this.buckets.size >= this.cleanupThreshold) {
        if (currentTime - this.lastCleanupAt >= this.cleanupMinIntervalMs) {
          this.cleanupExpired(currentTime);
        }
        // 分散 IP フラッドで全バケットが未期限のまま上限に達した場合も O(1) でメモリを厳格に有界化する
        while (this.buckets.size >= this.maxBuckets) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey === undefined) break;
          this.buckets.delete(oldestKey);
        }
      }

      const resetAt = currentTime + this.windowMs;
      // 期限切れ更新時は末尾へ再挿入し、FIFO/LRU 的な削除順序を維持する
      if (existing) {
        this.buckets.delete(clientIp);
      }
      this.buckets.set(clientIp, { count: 1, resetAt });
      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - 1),
        retryAfterSeconds: Math.max(1, Math.ceil(this.windowMs / 1000)),
      };
    }

    existing.count += 1;
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - currentTime) / 1000));

    if (existing.count > this.maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - existing.count),
      retryAfterSeconds,
    };
  }

  private cleanupExpired(currentTime: number): void {
    this.lastCleanupAt = currentTime;
    for (const [key, bucket] of this.buckets.entries()) {
      if (currentTime >= bucket.resetAt) {
        this.buckets.delete(key);
      }
    }
  }
}

function extractJsonRpcId(payload: unknown): string | number | null {
  if (payload !== null && typeof payload === 'object' && 'id' in payload) {
    const rawId = (payload as { id?: unknown }).id;
    if (typeof rawId === 'string' || typeof rawId === 'number') {
      return rawId;
    }
  }
  return null;
}

function buildJsonRpcRateLimitError(
  id: string | number | null,
  retryAfterSeconds: number,
): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: -32000,
      message: `RATE_LIMITED: ${RATE_LIMIT_ERROR_MESSAGE}`,
      data: {
        code: 'RATE_LIMITED',
        error_code: 'RATE_LIMITED',
        retryable: true,
        retryAfterSeconds,
        message: RATE_LIMIT_ERROR_MESSAGE,
      },
    },
  };
}

/**
 * Express 用 IP レート制限ミドルウェア
 *
 * - `app.set('trust proxy', env.TRUST_PROXY)`（Cloud Run 前段 GFE に合わせて既定 1 ホップ）により
 *   算出された `req.ip` を用いてクライアントごとに利用回数を制限する。
 * - 上限超過時は HTTP 429 と Retry-After ヘッダー、および標準 JSON-RPC error (-32000) を返す
 *   （StreamableHTTPClientTransport は非2xx応答で JSON-RPC result を解釈しないため error 形式に統一）。
 */
export function createIpRateLimitMiddleware(
  limiter: IpRateLimiter,
  onRateLimited?: (clientIp: string) => void,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const check = limiter.consume(clientIp);

    if (check.allowed) {
      next();
      return;
    }

    onRateLimited?.(clientIp);
    res.setHeader('Retry-After', String(check.retryAfterSeconds));

    const body: unknown = req.body;
    if (Array.isArray(body) && body.length > 0) {
      res
        .status(429)
        .json(
          body.map((item: unknown) =>
            buildJsonRpcRateLimitError(extractJsonRpcId(item), check.retryAfterSeconds),
          ),
        );
      return;
    }

    res
      .status(429)
      .json(buildJsonRpcRateLimitError(extractJsonRpcId(body), check.retryAfterSeconds));
  };
}
