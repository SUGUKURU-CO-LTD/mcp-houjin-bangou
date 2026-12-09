/**
 * McpServer factory - all capabilities declared + all primitives registered
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { NtaClient } from './api/nta-client.js';
import { registerAllTools } from './tools/index.js';
import { registerAllResources } from './resources/index.js';
import { registerAllPrompts } from './prompts/index.js';
import { registerCompletionHandler } from './completion/handler.js';
import { createMcpLogger } from './lib/mcp-logger.js';
import { SERVER_NAME, VERSION } from './version.js';
import { PRODUCT_NAME_EN, PRODUCT_WEBSITE_URL, RUNTIME_SERVER_ICONS } from './config/product.js';

import type { DbCorporateDataProvider } from './repository/corporate-repository.js';
import type { DbInvoiceDataProvider } from './repository/invoice-repository.js';
import type { DataSourceMode } from './domain/tool-annotations.js';

export interface ServerDeps {
  ntaClient?: NtaClient;
  dbProvider?: DbCorporateDataProvider;
  invoiceDbProvider?: DbInvoiceDataProvider;
  dataSource?: DataSourceMode;
}

export function createServer(deps: ServerDeps): McpServer {
  const effectiveDataSource: DataSourceMode =
    deps.dataSource ??
    (deps.dbProvider !== undefined && deps.ntaClient === undefined ? 'db' : 'web-api');

  const mcpServer = new McpServer(
    {
      name: SERVER_NAME,
      title: PRODUCT_NAME_EN,
      version: VERSION,
      websiteUrl: PRODUCT_WEBSITE_URL,
      icons: RUNTIME_SERVER_ICONS,
    },
    {
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false, subscribe: false },
        prompts: { listChanged: false },
        completions: {},
      },
      instructions: [
        '本サーバーは、国税庁が公表する日本の法人番号および適格請求書発行事業者の公表情報を照会・検証する機能を提供します。',
        '法人番号による基本情報の照会、商号による検索、チェックデジットの計算検証、およびインボイス登録番号の登録状態の確認が可能です。',
        '本サーバーが提供する情報は公表データの客観的事実の確認に限られ、税理士法第2条に定める税務相談・仕入税額控除の可否等の税務上の判断は行いません。',
        '個人の連絡先情報やプライバシーに関わるデータの入力は避けてください。',
        '公表データの内容を回答に示すときは、データの時点（data_as_of）と出典表示を併せて示してください。',
        '登録番号（T＋13桁）の確認には lookup_invoice_issuer を使ってください。',
        'lookup_invoice_issuer は、利用者が示した登録番号を1件ずつ確かめるためのものです。番号の範囲を順に照会したり、登録事業者の一覧を作ったりする用途（法人に限った一覧を含む）には使わないでください。',
        'lookup_invoice_issuer の not_found は、公表データに該当がないことを示すもので、登録されていないことを確定するものではありません。',
        '仕入税額控除を受けられるかを尋ねられたときは、登録の事実だけを示し、控除の可否はほかの要件にもよるため、税理士や税務署に確認するよう案内してください。',
        '単一の請求書・契約書に記載された取引先（社名・住所・法人番号・T番号・取引基準日）をまとめて確認する場合は verify_counterparty（1件ずつの突合専用）を使ってください。',
        '複数企業の法人マスタ名寄せ・補完（最大20社）には enrich_corporate_batch を使ってください（同ツールは法人番号公表データ専用であり、インボイス番号の一括照会は行いません）。',
        '',
        'This server provides tools to look up and verify Japanese corporate numbers and registered invoice issuers published by the National Tax Agency of Japan.',
        'You can retrieve published basic corporate information by corporate number, search corporations by name, validate check digits, and confirm registration status of invoice issuer numbers.',
        'All returned data is limited to objective facts from public records; this service does not provide tax consultation or determine eligibility for consumption tax purchase credits under Japanese law.',
        'Please refrain from providing personal contact details or private personal information in queries.',
        'When presenting public data in a response, include the dataset date (data_as_of) and the attribution.',
        'Use lookup_invoice_issuer to check invoice registration numbers (T followed by 13 digits).',
        'Use lookup_invoice_issuer only to check registration numbers that the user explicitly provides, one at a time. Do not iterate over number ranges or compile lists of registered issuers, including lists limited to corporations.',
        "A 'not_found' result from lookup_invoice_issuer means no matching record in the public dataset; it does not establish that the entity is unregistered.",
        'When asked whether an input tax credit can be claimed, state only the registration facts and explain that eligibility depends on other requirements; suggest consulting a tax accountant or the tax office.',
        'Use verify_counterparty for single-record counterparty verification across company name, address, corporate number, JCT T-number, and reference_date.',
        'Use enrich_corporate_batch to deduplicate and enrich up to 20 corporations from Corporate Number public data only (bulk JCT T-number lookups are not supported).',
      ].join('\n'),
    },
  );

  const logger = createMcpLogger(mcpServer.server, 'info');

  registerAllTools(mcpServer, {
    ntaClient: deps.ntaClient,
    dbProvider: deps.dbProvider,
    invoiceDbProvider: deps.invoiceDbProvider,
    dataSource: effectiveDataSource,
    logger,
  });
  registerAllResources(mcpServer, { ntaClient: deps.ntaClient, logger });
  registerAllPrompts(mcpServer, { dataSource: effectiveDataSource });
  registerCompletionHandler(mcpServer.server, { logger });

  // ステートレス構成では notifications/*/list_changed を送信しないため、
  // McpServer.registerTool/registerResource/registerPrompt が内部で設定する listChanged: true を false に上書きする
  mcpServer.server.registerCapabilities({
    tools: { listChanged: false },
    resources: { listChanged: false, subscribe: false },
    prompts: { listChanged: false },
  });

  return mcpServer;
}
