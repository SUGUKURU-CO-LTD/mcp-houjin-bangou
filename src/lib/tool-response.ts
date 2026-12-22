/**
 * 全ツール共通のレスポンス形式およびエラーコード定義
 *
 * 根拠 / Source:
 *   - docs/plan/corp-check-interface-v1.md §3.1, §4, §6.1, §6.2
 *   - MCP 2025-11-25 Specification (Tools — Output Schema & Error Handling)
 *   - 成功時: 各ツールの出力スキーマに一致する structuredContent と、要約のテキスト1つを返す
 *   - 失敗時: isError: true とし、structuredContent は付与せず（Client.callTool の outputSchema 検証クラッシュ防止）、
 *     content[0].text に "[CODE] message"、_meta.error に { code, message } を格納する
 *   - 内部メタデータ (requestId, traceId, internal_timestamp) は一切含めない
 */

import type { CallToolResult, EmbeddedResource } from '@modelcontextprotocol/sdk/types.js';

export type CommonErrorCode =
  'INVALID_INPUT' | 'NOT_FOUND' | 'DATA_UNAVAILABLE' | 'RATE_LIMITED' | 'INTERNAL_ERROR';

export interface ToolErrorDetail {
  code: CommonErrorCode;
  message: string;
}

export interface ToolErrorMeta extends Record<string, unknown> {
  error: ToolErrorDetail;
}

export interface ToolErrorResponse extends CallToolResult {
  isError: true;
  content: [{ type: 'text'; text: string }];
  _meta: ToolErrorMeta;
}

export interface ToolSuccessResponse<T extends Record<string, unknown>> extends CallToolResult {
  content: [{ type: 'text'; text: string }, ...EmbeddedResource[]];
  structuredContent: T;
}

export function createSuccessResponse<T extends Record<string, unknown>>(
  summary: string,
  structuredContent: T,
): ToolSuccessResponse<T> {
  return {
    content: [
      {
        type: 'text',
        text: summary,
      },
    ],
    structuredContent,
  };
}

/**
 * A2UI 埋め込みリソースを content に併設するか（既定: しない）。
 *
 * ChatGPT は content 内の type: 'resource' をファイル添付とみなし、照会のたびに承認画面を出す。
 * 利用者が拒否すると照会自体が失敗するため、A2UI 対応ホスト向けに明示した場合だけ付ける。
 * 要約テキスト・structuredContent・MCP Apps UI (ui://) は、この設定に関係なく返す。
 */
export function isA2uiEmbeddedResourceEnabled(): boolean {
  return process.env.A2UI_EMBEDDED_RESOURCE === 'true';
}

export function createSuccessResponseWithA2ui<T extends Record<string, unknown>>(
  summary: string,
  structuredContent: T,
  a2uiResource: EmbeddedResource,
): ToolSuccessResponse<T> {
  if (!isA2uiEmbeddedResourceEnabled()) {
    return createSuccessResponse(summary, structuredContent);
  }
  return {
    content: [
      {
        type: 'text',
        text: summary,
      },
      a2uiResource,
    ],
    structuredContent,
  };
}

export function createErrorResponse(code: CommonErrorCode, message: string): ToolErrorResponse {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: `[${code}] ${message}`,
      },
    ],
    _meta: {
      error: {
        code,
        message,
      },
    },
  };
}

/**
 * 国税庁 法人番号システムWeb-API機能利用規約 第6条 に基づく出典表示文言 (ローカル版)
 * 根拠: docs/plan/corp-check-interface-v1.md §6.1, [出典-A1]
 */
export const NTA_CORPORATE_WEB_API_ATTRIBUTION =
  'このサービスは、国税庁法人番号システムWeb-API 機能を利用して取得した情報をもとに作成しているが、サービスの内容は国税庁によって保証されたものではない';

/**
 * 国税庁 法人番号公表サイト利用規約 に基づく出典表示文言 (ホスト版 自社DB保持データ)
 * 根拠: docs/plan/corp-check-interface-v1.md §6.1, [出典-A8]
 */
export const NTA_CORPORATE_HOST_ATTRIBUTION =
  '出典：国税庁法人番号公表サイト（国税庁）（https://www.houjin-bangou.nta.go.jp/download/ ）。同サイトの公表データをもとにスグクル株式会社が加工して作成';

/**
 * 国税庁 適格請求書発行事業者公表サイト 利用規約 に基づく出典表示文言 (ホスト版 自社DB保持データ)
 * 根拠: docs/plan/corp-check-interface-v1.md §6.1, [出典-A7]
 */
export const NTA_INVOICE_HOST_ATTRIBUTION =
  '出典：国税庁適格請求書発行事業者公表サイト（国税庁）（https://www.invoice-kohyo.nta.go.jp/download/index.html ）。同サイトの公表データをもとにスグクル株式会社が加工して作成';

/**
 * 適格請求書発行事業者公表情報 税務免責事項
 * 根拠: docs/plan/corp-check-interface-v1.md §1.3
 */
export const INVOICE_TAX_DISCLAIMER =
  '本ツールが提供する情報は公表データの客観的事実の確認に限られ、税理士法第2条に定める税務相談・仕入税額控除の可否等の税務上の判断は行いません。';

/**
 * ローカル実行（--stdio 等）で NTA_APPLICATION_ID / DATABASE_URL 未設定時の案内メッセージ
 */
export const MISSING_NTA_CLIENT_MESSAGE =
  '国税庁 Web-API アプリケーション ID（環境変数 NTA_APPLICATION_ID）が設定されていません。ローカルの web-api モードで法人照会を行うには NTA_APPLICATION_ID を設定するか、認証不要のホスト版（https://houjin.mcp.sugu-kuru.co.jp/mcp）をご利用ください。';

export const MISSING_DB_PROVIDER_MESSAGE =
  '公表データ用 PostgreSQL プロバイダー（環境変数 DATABASE_URL）が初期化されていません。DATA_SOURCE=db モードでは DATABASE_URL を設定するか、認証不要のホスト版（https://houjin.mcp.sugu-kuru.co.jp/mcp）をご利用ください。';

/**
 * ホスト版の出典表示は、値そのものが「出典：」で始まるので、見出しを重ねない。出典の文字列は変えない。
 */
export function formatAttributionLine(attribution: string): string {
  return attribution.startsWith('出典：') ? attribution : `出典: ${attribution}`;
}
