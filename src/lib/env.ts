/**
 * 環境変数の Zod validation
 * Startup-time environment variable validation with Zod
 */

import { z } from 'zod';
import { DATA_SOURCE_MODES } from '../domain/tool-annotations.js';

const OptionalHostSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().trim().min(1).optional(),
);

const BaseEnvObjectSchema = z.object({
  MCP_TRANSPORT: z
    .enum(['http', 'stdio'])
    .default('http')
    .describe(
      'MCP トランスポート種別（既定: http。ローカル単一プロセス起動時は stdio または --stdio）',
    ),
  DATA_SOURCE: z.enum(DATA_SOURCE_MODES).default('web-api'),
  DATABASE_URL: z.string().optional(),
  NTA_APPLICATION_ID: z
    .string()
    .optional()
    .describe(
      '国税庁が発行したアプリケーション ID (13桁)。ホスト版(DB)では使わない。第一編 §5.1 参照。',
    ),
  NTA_BASE_URL: z.string().url().default('https://api.houjin-bangou.nta.go.jp/4'),
  HOST: OptionalHostSchema.describe(
    'HTTPバインドアドレス。未指定時は DATA_SOURCE=web-api では 127.0.0.1（ローカル露出防止）、DATA_SOURCE=db では 0.0.0.0。',
  ),
  PORT: z.coerce.number().int().positive().default(3001),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  NTA_RATE_LIMIT_RPS: z.coerce.number().positive().default(1),
  NTA_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  ALLOWED_ORIGINS: z
    .string()
    .default('')
    .describe(
      'カンマ区切りの許可Origin一覧（例: https://claude.ai,https://*.claudemcpcontent.com,https://chatgpt.com）。Originヘッダーがある場合のみ照合し、不一致はHTTP 403を返す。',
    ),
  TRUST_PROXY: z.coerce
    .number()
    .int()
    .min(0)
    .default(1)
    .describe(
      'Expressのtrust proxyホップ数。Cloud Run前段のGoogle Front End (GFE) 1段を信頼するため既定値は1。',
    ),
  RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(60_000)
    .describe('IP単位レート制限の集計ウィンドウ（ミリ秒、既定60000ms=1分）'),
  RATE_LIMIT_MAX_REQUESTS: z.coerce
    .number()
    .int()
    .positive()
    .default(60)
    .describe('集計ウィンドウあたりの1 IP最大リクエスト数（既定60）'),
  A2UI_EMBEDDED_RESOURCE: z
    .enum(['true', 'false'])
    .default('false')
    .describe(
      'A2UI 埋め込みリソースをツール応答に併設するか（既定false）。ChatGPT ではファイル承認画面が出るため、A2UI 対応ホスト専用の環境でのみ true にする。',
    ),
  OPENAI_APPS_CHALLENGE_TOKEN: z
    .string()
    .default('')
    .describe('ChatGPT Apps ドメイン確認用のチャレンジトークン。未設定（空文字）時は404を返す。'),
  GLAMA_CHALLENGE_TOKEN: z
    .string()
    .default('')
    .describe(
      'Glama コネクタ所有権検証用の任意チャレンジトークン（/.well-known/glama.json に付与）。',
    ),
});

const applyDefaultHost = <T extends z.infer<typeof BaseEnvObjectSchema>>(val: T) => ({
  ...val,
  HOST: val.HOST ?? (val.DATA_SOURCE === 'db' ? '0.0.0.0' : '127.0.0.1'),
});

const RelaxedEnvSchema = BaseEnvObjectSchema.transform(applyDefaultHost);

const EnvSchema = BaseEnvObjectSchema.superRefine((val, ctx) => {
  if (
    val.DATA_SOURCE === 'web-api' &&
    (!val.NTA_APPLICATION_ID || val.NTA_APPLICATION_ID.trim() === '')
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['NTA_APPLICATION_ID'],
      message: 'NTA_APPLICATION_ID is required when DATA_SOURCE is web-api',
    });
  }
  if (val.DATA_SOURCE === 'db' && (!val.DATABASE_URL || val.DATABASE_URL.trim() === '')) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DATABASE_URL'],
      message: 'DATABASE_URL is required when DATA_SOURCE is db',
    });
  }
}).transform(applyDefaultHost);

export type Env = z.infer<typeof EnvSchema>;

export interface GetEnvOptions {
  /**
   * true の場合（ローカル --stdio 起動・コンテナ検査時）、NTA_APPLICATION_ID / DATABASE_URL が未設定でも
   * サーバー起動および tools/list・ローカル純粋関数ツール実行を許可する。
   */
  allowUnconfiguredDataSource?: boolean;
}

let cachedEnv: Env | undefined;

/**
 * 環境変数を取得 (通常起動時は一度だけ parse しキャッシュ)
 */
export function getEnv(options?: GetEnvOptions): Env {
  if (options?.allowUnconfiguredDataSource) {
    const relaxedResult = RelaxedEnvSchema.safeParse(process.env);
    if (!relaxedResult.success) {
      const issues = relaxedResult.error.issues
        .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
        .join('\n');
      throw new Error(`Invalid environment variables:\n${issues}`);
    }
    return relaxedResult.data;
  }

  if (cachedEnv === undefined) {
    const result = EnvSchema.safeParse(process.env);
    if (!result.success) {
      const issues = result.error.issues
        .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
        .join('\n');
      throw new Error(`Invalid environment variables:\n${issues}`);
    }
    cachedEnv = result.data;
  }
  return cachedEnv;
}

/** テスト専用: 環境変数キャッシュをリセット */
export function resetEnvCache(): void {
  cachedEnv = undefined;
}
