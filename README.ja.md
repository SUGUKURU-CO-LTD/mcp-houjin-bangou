# @sugukuru/mcp-houjin-bangou

> **国税庁の法人番号公表データおよび適格請求書発行事業者（インボイス）公表データを照会・検証できる MCP (Model Context Protocol) サーバー。**

[![Add to Claude](https://img.shields.io/badge/Claude-Add_Connector-D97757?logo=claude&logoColor=white)](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=%E6%B3%95%E4%BA%BA%E3%83%BB%E5%8F%96%E5%BC%95%E5%85%88%E3%83%BB%E3%82%A4%E3%83%B3%E3%83%9C%E3%82%A4%E3%82%B9%E7%85%A7%E4%BC%9A&connectorUrl=https%3A%2F%2Fhoujin.mcp.sugu-kuru.co.jp%2Fmcp)
[![Add to Cursor](https://img.shields.io/badge/Cursor-Add_MCP_Server-111111?logo=cursor&logoColor=white)](https://cursor.com/install-mcp?name=houjin-bangou&config=eyJ1cmwiOiJodHRwczovL2hvdWppbi5tY3Auc3VndS1rdXJ1LmNvLmpwL21jcCJ9)
[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_MCP-0098FF?logo=visualstudiocode&logoColor=white)](https://vscode.dev/redirect/mcp/install?name=houjin-bangou&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fhoujin.mcp.sugu-kuru.co.jp%2Fmcp%22%7D)
[![ChatGPT Plugin](https://img.shields.io/badge/ChatGPT-Plugin_Live-10A37F?logo=openai&logoColor=white)](https://chatgpt.com/plugins/plugin_asdk_app_6ad88b300a4c819195c181cb6cd456e2)
[![Official MCP Registry](https://img.shields.io/badge/MCP_Registry-jp.co.sugu--kuru-1F4E79)](https://registry.modelcontextprotocol.io/v0/servers?search=jp.co.sugu-kuru/mcp-houjin-bangou)
[![Glama MCP](https://img.shields.io/badge/Glama-MCP_Server-6366F1)](https://glama.ai/mcp/servers/SUGUKURU-CO-LTD/mcp-houjin-bangou)
[![npm version](https://img.shields.io/npm/v/@sugukuru/mcp-houjin-bangou.svg)](https://www.npmjs.com/package/@sugukuru/mcp-houjin-bangou)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CI](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/actions/workflows/ci.yml/badge.svg)](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/actions/workflows/ci.yml)
[![MCP Spec 2025-11-25](https://img.shields.io/badge/MCP-2025--11--25-blue)](https://modelcontextprotocol.io/specification/2025-11-25)

🌐 English README: [README.md](README.md)  
🔗 製品案内・規約: [製品案内](https://sugu-kuru.co.jp/mcp/houjin) | [利用規約](https://sugu-kuru.co.jp/mcp/houjin/terms) | [プライバシーポリシー](https://sugu-kuru.co.jp/mcp/houjin/privacy)

![MCP Apps インタラクティブ UI プレビュー](assets/ui-showcase.svg)

## 30秒で導入（APIキー不要・ホスト版）

エンドポイント **`https://houjin.mcp.sugu-kuru.co.jp/mcp`** を追加するだけで、全7ツール・4プロンプト・インタラクティブ MCP Apps UI を即座に利用できます（[Official MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=jp.co.sugu-kuru/mcp-houjin-bangou) に `jp.co.sugu-kuru/mcp-houjin-bangou` として公開中）。

- **Claude.ai / Claude Desktop / Cowork（ワンクリック・カスタムコネクタ追加）**:
  [**Claude に「法人・取引先・インボイス照会」を追加**](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=%E6%B3%95%E4%BA%BA%E3%83%BB%E5%8F%96%E5%BC%95%E5%85%88%E3%83%BB%E3%82%A4%E3%83%B3%E3%83%9C%E3%82%A4%E3%82%B9%E7%85%A7%E4%BC%9A&connectorUrl=https%3A%2F%2Fhoujin.mcp.sugu-kuru.co.jp%2Fmcp)（Team / Enterprise 組織オーナーによる一括導入は [**組織コネクタ追加リンク**](https://claude.ai/admin-settings/connectors?modal=add-custom-connector&connectorName=%E6%B3%95%E4%BA%BA%E3%83%BB%E5%8F%96%E5%BC%95%E5%85%88%E3%83%BB%E3%82%A4%E3%83%B3%E3%83%9C%E3%82%A4%E3%82%B9%E7%85%A7%E4%BC%9A&connectorUrl=https%3A%2F%2Fhoujin.mcp.sugu-kuru.co.jp%2Fmcp)）を開いて確認するだけで即座に接続できます（認証不要）。
- **Claude Code（プラグイン一式またはリモート MCP 1行コマンド）**:
  ```bash
  # 方法A（推奨）: プラグイン一式（MCPコネクタ + 業務スキル4種 + kyb-auditor サブエージェント）を導入
  claude plugin install houjin-bangou --marketplace SUGUKURU-CO-LTD/mcp-houjin-bangou

  # 方法B: リモート MCP サーバー単体を追加
  claude mcp add --transport http houjin-bangou https://houjin.mcp.sugu-kuru.co.jp/mcp
  ```
- **ChatGPT（公開プラグイン）**:
  [ChatGPT プラグインページ（Japan Company & Invoice Check）](https://chatgpt.com/plugins/plugin_asdk_app_6ad88b300a4c819195c181cb6cd456e2) からワンクリックで接続できます（認証不要）。
- **Google Antigravity (AGY) / Gemini CLI**:
  ```bash
  agy plugin install https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou
  gemini extensions install https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou
  ```
- **Glama（ツール一覧・オンラインテスト）**:
  [Glama MCP Server](https://glama.ai/mcp/servers/SUGUKURU-CO-LTD/mcp-houjin-bangou) および [Glama MCP Connector](https://glama.ai/mcp/connectors/jp.co.sugu-kuru/mcp-houjin-bangou) から、全ツールの仕様確認・TDQS スコア閲覧・MCP Inspector によるオンライン試用が可能です。

---

## 概要

Claude、ChatGPT、Cursor、Google Antigravity、VS Code Copilot などの MCP 対応クライアントから、以下の機能を利用できます。

1. **法人番号（13桁）による法人照会** (`lookup_corporate_by_number`) — 1件の法人番号から商号・フリガナ・登録英語表記・本店所在地・郵便番号・法人種別・指定年月日・直近変更日・閉鎖の有無と事由・承継先法人番号（`successor_corporate_number`）・住居表示実施に伴う所在地注記フラグ（`address_may_be_outdated`）を取得できます。
2. **法人名による検索** (`search_corporate_by_name`) — 都道府県コード（`01`〜`47`）での絞り込み・カーソルページングに加え、ホスト版DBでは**完全一致・存続法人優先の2段階ランキング**、半角/全角英数字および半角/全角スペース展開（`Apple Japan` ⇔ `Ａｐｐｌｅ　Ｊａｐａｎ`）、旧字体⇔新字体双方向展開（`野村証券` ⇔ `野村證券`、`高橋` ⇔ `髙橋`）、小書きカナ双方向展開（`キャノン` ⇔ `キヤノン`、`富士フィルム` ⇔ `富士フイルム`）、全銀協半角カナ（`ｶ)ｽｸﾞｸﾙ` 等）、登録英語商号、ひらがな→カタカナ併記検索（`すぐくる` → `スグクル`）に対応しています。
3. **適格請求書発行事業者（`T`+13桁）の照会** (`lookup_invoice_issuer`) — 登録番号（`T` + 13桁）の登録状態、複数登録期間（`periods`）、法人向けの国内外区分（`country`）、および指定した取引基準日（`reference_date`）時点での登録有効性の事実確認（`was_registered_on_reference_date`）を行います。
4. **単一取引先の1ショット総合突合** (`verify_counterparty`) — 請求書・契約書記載の社名・住所・法人番号・T番号・取引基準日（`reference_date`）を1回で照合し、75字種旧字体・前後株・全銀カナ・漢数字街区符号・住居表示変更フラグ（`hihyoji`）・合併承継元/先・基準日時点のインボイス有効性を決定論的に一括判定します（税務判断非提供・個人事業者PII完全保護）。
5. **法人マスタ限定バッチ名寄せ（最大20社）** (`enrich_corporate_batch`) — 法人番号公表データ（法人のみ）に限定し、最大20社の社名または13桁法人番号から正式商号・郵便番号・本店所在地・存続状態を一括補完し、1クリックTSVエクスポートを提供します（個人情報を含むインボイスT番号の一括照会は行いません）。
6. **チェックデジットのローカル検証** (`validate_corporate_number`) — 外部通信を一切行わずに13桁の法人番号の検査用数字（モジュラス9）を検証します。
7. **会社名の表記揺れ正規化** (`normalize_company_name`) — `(株)` / `㈱` / `株式会社` 等の略称展開・前後位置変換、全銀協カナ（`ｶ)` 等）、各種法人種別の分離、英語表記（`K.K.` / `Co., Ltd.` / `LLC` 等）の変換、NFKC、旧字体→新字体変換（全75字）、異体字セレクタ（IVS）除去を決定論的に実行し、正規化後商号と検索最適化クエリを生成します。

---

## 2つの動作モード

### 1. ホスト版 / PostgreSQL モード（`DATA_SOURCE=db` — リモート Streamable HTTP）

- 国税庁の「法人番号公表サイト」および「適格請求書発行事業者公表サイト」の公開ダウンロードデータ（全件 CSV）を月1回取り込んだ PostgreSQL 16（`pg_trgm`）データベースから全7ツール（`lookup_invoice_issuer`・`verify_counterparty`・`enrich_corporate_batch` を含む）に高速応答します。
- 利用者側での API キー取得は不要であり、実行時に国税庁 Web-API のアプリケーション ID を使用しません。
- `/mcp` エンドポイントへの `Origin` ヘッダ許可リスト検証、接続元 IP アドレス単位のレート制限（`Retry-After` 付与）、およびデータベースの 3 ロール権限分離（`houjin_admin` / `houjin_ingest` / `houjin_reader`）を備えています。

### 2. ローカル実行 / セルフホストモード（Streamable HTTP または単一プロセス STDIO）

- 利用者自身の環境で **ローカル Streamable HTTP サーバー**（既定ポート `3001`）または **単一プロセス STDIO サーバー**（`--stdio` 引数または `MCP_TRANSPORT=stdio`）として起動し、以下のいずれかで利用できます：
  - **国税庁 Web-API モード（`DATA_SOURCE=web-api`、既定）**: 利用者自身が取得した `NTA_APPLICATION_ID` を使って法人番号の照会・検索・法人情報側の突合およびバッチ名寄せを行います。※ インボイス公表データ照会（`lookup_invoice_issuer` および `verify_counterparty` のインボイス登録判定）はデータベース接続専用のため、`web-api` モードではホスト版または下記 DB モードをご利用ください。
  - **ローカル PostgreSQL モード（`DATA_SOURCE=db`）**: `npm run db:migrate`（同梱の `drizzle/` SQL マイグレーション適用）および取り込み CLI（`src/ingest/cli.ts`）で公表 CSV を投入した手元の PostgreSQL 16（`DATABASE_URL`）に接続し、全7ツールをローカル運用できます。

```bash
# 国税庁 Web-API モード（HTTP サーバーとして起動、既定ポート: 3001）
NTA_APPLICATION_ID="あなたのアプリケーションID" npx @sugukuru/mcp-houjin-bangou

# 単一プロセス STDIO モードで起動（claude_desktop_config.json やローカル CLI クライアント向け）
NTA_APPLICATION_ID="あなたのアプリケーションID" npx @sugukuru/mcp-houjin-bangou --stdio
```

#### クライアント別 設定ファイル記述例

##### Cursor（`.cursor/mcp.json` または `~/.cursor/mcp.json`）
```json
{
  "mcpServers": {
    "houjin-bangou": {
      "type": "streamable-http",
      "url": "https://houjin.mcp.sugu-kuru.co.jp/mcp"
    }
  }
}
```

##### Claude Code（`.mcp.json` または `~/.claude.json`）
```json
{
  "mcpServers": {
    "houjin-bangou": {
      "type": "http",
      "url": "https://houjin.mcp.sugu-kuru.co.jp/mcp"
    }
  }
}
```

##### VS Code（`.vscode/mcp.json`）
```json
{
  "servers": {
    "houjin-bangou": {
      "type": "http",
      "url": "https://houjin.mcp.sugu-kuru.co.jp/mcp"
    }
  }
}
```

##### Claude Desktop（`claude_desktop_config.json` を使う場合）
Claude Desktop ではアプリ内の **「設定 → コネクタ（Connectors）」** から `https://houjin.mcp.sugu-kuru.co.jp/mcp` を直接追加する方法を推奨します（MCP Apps UI もそのまま表示されます）。設定ファイル `claude_desktop_config.json` で接続する場合は、`"url"` 単体ではなく `mcp-remote` ブリッジを指定してください：
```json
{
  "mcpServers": {
    "houjin-bangou": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://houjin.mcp.sugu-kuru.co.jp/mcp"]
    }
  }
}
```

##### ローカル STDIO / ローカル HTTP モード（セルフホスト）
単一プロセスの STDIO クライアント（`claude_desktop_config.json` 等）でローカル起動する場合は、`"--stdio"` 引数と `NTA_APPLICATION_ID`（または `DATA_SOURCE=db` + `DATABASE_URL`）を指定します：
```json
{
  "mcpServers": {
    "houjin-bangou-local": {
      "command": "npx",
      "args": ["-y", "@sugukuru/mcp-houjin-bangou", "--stdio"],
      "env": {
        "NTA_APPLICATION_ID": "あなたのアプリケーションID"
      }
    }
  }
}
```
ローカル HTTP サーバー（`http://localhost:3001/mcp`）を起動して接続する場合は、Cursor は `"type": "streamable-http"`、Claude Code / VS Code は `"type": "http"` を設定します。詳細は [`examples/`](examples/) を参照してください。

---

## ツール一覧（全7ツール）

| ツール名 | 用途 | アノテーション (`readOnly` / `destructive` / `idempotent` / `openWorld`※) | 備考 |
|---|---|---|---|
| `lookup_corporate_by_number` | 13桁の法人番号による単一法人照会 | `true` / `false` / `true` / `true` | 基本情報・英語表記・指定/変更日・閉鎖情報・承継先法人番号・所在地注記フラグを返却。UI `ui://corporate-card/mcp-app.html` 対応 |
| `search_corporate_by_name` | 法人名による検索 | `true` / `false` / `true` / `true` | 都道府県コード（`01`〜`47`）・`limit`（`1`〜`20`）・`cursor` 対応。日本語・英語・全銀カナ対応。UI `ui://search-results/mcp-app.html` 対応 |
| `lookup_invoice_issuer` | 適格請求書発行事業者（`T`+13桁）の照会 | `true` / `false` / `true` / `true` | `reference_date`（`YYYY-MM-DD`）で基準日有効性・複数登録期間 `periods` を照合。**ホスト版 / `DATA_SOURCE=db` 専用**。UI `ui://corporate-card/mcp-app.html` 対応 |
| `verify_counterparty` | 単一取引先の1ショット総合突合 | `true` / `false` / `true` / `true` | 社名・住所・法人番号・T番号・基準日を一括照合し、差異ハイライトと稟議貼付用TSVコピーを提供。UI `ui://corporate-card/mcp-app.html` 対応 |
| `enrich_corporate_batch` | 法人マスタ限定バッチ名寄せ（最大20社） | `true` / `false` / `true` / `true` | 法人番号公表データ専用（T番号一括照会不可）。Stage 1 B-tree + Stage 2 検索と1クリックTSV出力を提供。UI `ui://search-results/mcp-app.html` 対応 |
| `validate_corporate_number` | 法人番号チェックデジット検証 | `true` / `false` / `true` / `false` | ローカル純粋関数（外部通信なし、両モード共通） |
| `normalize_company_name` | 会社名の表記揺れ正規化 | `true` / `false` / `true` / `false` | ローカル純粋関数（`normalized_name`・`legal_type`・`search_query_optimized` を出力、両モード共通） |

※ **`openWorld` アノテーションに関する注記**:
`openWorldHint` はサーバーがツールごとに宣言する注釈（メタデータ）であり、クライアントから送信されるものではありません。
- ディレクトリ掲載基準（公開実体エンティティを扱うツールは `true`、仕様書 v1.8+）に基づき、照会ツール5種（`lookup_corporate_by_number`, `search_corporate_by_name`, `lookup_invoice_issuer`, `verify_counterparty`, `enrich_corporate_batch`）はホスト版・ローカル版ともに `openWorldHint: true` となります。
- 純粋関数ツール2種（`validate_corporate_number`, `normalize_company_name`）は外部通信を行わずローカル計算のみで完結するため、両モードで `openWorldHint: false` です。

---

## プロンプト（4種）と MCP Apps UI / A2UI v1.0 サポート

- **Prompts**:
  - `invoice-verification-check`: 受領した請求書・領収書の `T`+13桁登録番号・取引年月日・発行元法人名を渡し、基準日時点のインボイス登録事実と法人の存続・合併承継・社名一致を一括点検して確認記録を作成します（税務判断・個人連絡先は扱いません）。
  - `company-master-record`: 会社名や所在地の手がかりから表記揺れを正規化し、法人番号・正式商号・本店所在地を照会して取引先マスタ登録用レコードを作成します（個人名や連絡先等の個人情報は扱いません）。
  - `sales-list-enrichment`: 複数社のリスト（1回最大20社）に対して法人番号・正式名称・所在地を一括付与します。
  - `customer-master-dedup`: 顧客マスタ内の表記揺れ・移転・合併による重複候補を検出します。
- **MCP Apps UI リソース（`@modelcontextprotocol/ext-apps` v1.7 ＋ ChatGPT `openai/outputTemplate` 互換）**:
  - `ui://corporate-card/mcp-app.html`: `lookup_corporate_by_number`（法人番号コピー・**Excel/ERP/kintone 貼り付け用の「マスタ登録用に一括コピー」**・法人格を除いたコア名での類似商号検索・承継先法人ドリルダウン・ワンクリックでのインボイス登録確認＆基準日ピッカー）、`lookup_invoice_issuer`（インボイス登録確認カード・法人基本情報への相互遷移）、および `verify_counterparty`（取引先総合突合・差異ハイライト監査カード）のインタラクティブ表示。
  - `ui://search-results/mcp-app.html`: `search_corporate_by_name` および `enrich_corporate_batch` のレスポンシブ一覧表示（状態フィルタ・`next_cursor` ページ送り・1クリックTSV出力・履歴スタックによる戻るナビゲーション・OS 文字サイズ拡大追従・`updateModelContext` 同期対応）。
- **A2UI v1.0 宣言的 UI ペイロード（`application/a2ui+json`）**:
  - 対話型照会ツール5種（`lookup_corporate_by_number`, `lookup_invoice_issuer`, `verify_counterparty`, `search_corporate_by_name`, `enrich_corporate_batch`）は、A2UI v1.0 公式 Basic Catalog（標準18コンポーネントのみ）に準拠した宣言的 UI メッセージ配列 `[createSurface, updateComponents, updateDataModel]` を `content[1]` の EmbeddedResource（`mimeType: "application/a2ui+json"`, `uri: "a2ui://houjin-bangou/<workflow>/<surfaceId>"`）として返却します。
  - UI を描画しない CLI やヘッドレスクライアントでも、`content[0]`（要約テキスト）と `structuredContent`（構造化 JSON）だけで全ての情報を過不足なく利用できます。

---

## プライバシー・セキュリティ・データ更新頻度

- **入力値の非記録**: 利用者が入力した法人番号、インボイス登録番号、検索語はアプリケーションログやエラー応答に記録・露出しません。
- **個人事業者情報の保護**: 適格請求書発行事業者のうち個人事業者のデータについては、氏名・屋号・所在地をデータベースに取り込まず、出力もしません（登録番号 `T`+13桁、人格区分、登録・取消・失効等の日付のみを保持し、完全一致照会のみを提供します）。
- **月1回のデータ更新**: ホスト版の公表データは月1回（前月末時点の全件データ）で更新されます。月途中の変更・取消・失効や、法人番号の処理区分「99（削除）」・インボイス公表申出の取り下げ等は次回の月次更新まで反映されません。各応答にはデータの基準日（`data_as_of`）が含まれます。
- **事実照会への限定**: `was_registered_on_reference_date` を含む本サーバーの出力は `data_as_of` 時点の公表データ上の日付との事実照合結果であり、個別の税務相談・税務判断を提供するものではありません。

---

## ドキュメント

- [はじめに (Getting Started)](docs/getting-started.md)
- [API リファレンス](docs/api-reference.md)
- [活用クックブック (Usage Cookbook)](docs/usage-cookbook.md)
- [アーキテクチャ](docs/architecture.md)
- [MCP Apps UI リソース](docs/ui-resources.md)
- [トラブルシューティング](docs/troubleshooting.md)
- [ホスト版 構築・運用手順書](docs/deployment/hosted.md)
- [DB ロール設計と権限分離](docs/deployment/db-roles.md)
- [セルフホストガイド](docs/deployment/self-hosting.md) / [Docker 構成ガイド](docs/deployment/docker.md) / [npx クイックスタート](docs/deployment/npx-quickstart.md)
- [プロンプトインジェクション防御](docs/security/prompt-injection-defense.md)
- [プライバシーポリシー](docs/policy/privacy-policy.md) ([英語版](docs/policy/privacy-policy.en.md))
- [利用規約](docs/policy/terms-of-service.md) ([英語版](docs/policy/terms-of-service.en.md))
- [設計決定記録 (ADR)](docs/adr/)
- [SECURITY](SECURITY.md) / [CONTRIBUTING](CONTRIBUTING.md) / [CODE OF CONDUCT](CODE_OF_CONDUCT.md)

---

## 出典表示

- **法人番号公表データ**: 国税庁法人番号公表サイト（`https://www.houjin-bangou.nta.go.jp/`） — 公共データ利用規約 第1.0版
- **適格請求書発行事業者公表データ**: 国税庁適格請求書発行事業者公表サイト（`https://www.invoice-kohyo.nta.go.jp/`） — 公共データ利用規約 第1.0版
- **Web-API 免責表示（ローカル `web-api` モード時）**:
  > このサービスは、国税庁法人番号システムWeb-API 機能を利用して取得した情報をもとに作成しているが、サービスの内容は国税庁によって保証されたものではない

## ライセンス・運営事業者

- **ライセンス**: MIT © 2026 スグクル株式会社（鹿児島県霧島市）
- **Webサイト**: [https://sugu-kuru.co.jp](https://sugu-kuru.co.jp)
- **連絡先**: `info@sugu-kuru.co.jp`
