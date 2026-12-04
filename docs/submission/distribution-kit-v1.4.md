# Multi-Channel Distribution & Submission Kit (`@sugukuru/mcp-houjin-bangou` v1.4.0)

本ドキュメントは、対象チャネル **#4, #5, #6, #7, #8, #9, #11** について、**実施済みステータス** と **ログイン／決済／外部権限が必要な残タスクのコピペ用提出キット** をまとめた運用台帳です。

> [!IMPORTANT]
> **コンプライアンス共通原則（全チャネル厳守）**
> - 禁止表現（`国税庁公式` / `公的証明` / `公定証明` / `商業登記簿`）および税理士法第 2 条に抵触する税務判断表現は一切使用しない。
> - スグクル株式会社が独立して運営する非公式 MCP App（月次 NTA 公開ダウンロード CSV ベース、公表事実の確認専用、個人事業者の氏名・屋号・所在地は非保持・非返却、T 番号照会は 1 件完全一致のみ）として一貫して記載する。

---

## 全体ステータス一覧

| # | チャネル | 現在の状態 | 詳細・次のアクション |
| --- | --- | --- | --- |
| **#4** | **Microsoft 365 Copilot / Copilot Studio** | **提出キット準備完了**（Partner Center 認証要） | 下部「#4」の手順とコピーを使って Partner Center から申請 |
| **#5** | **Smithery (`smithery.ai`)** | **仕様変更を確認**（プロキシ／CLI／アカウントは 2026-10-31 終了） | 公開 `/new`・`/submit` は 404。Arcade.dev 管理の厳選ディレクトリへ移行済み |
| **#6** | **PulseMCP / mcp.so** | **状況確認完了** | PulseMCP は 2026-09-03 時点で新規受付一時停止中（Official MCP Registry 経由で自動取込待ち）。`mcp.so` は $39 有料提出のみ |
| **#7** | **MCP Apps コミュニティ (`ext-apps` / Goose / MCPJam)** | **Goose 設定追加済み** / Discussion 投稿文案作成済み | `modelcontextprotocol/ext-apps` は `gh` CLI トークン権限外のためブラウザから投稿（文案あり）。Goose は公式 Registry 移行済み |
| **#8** | **Awesome リスト (`mcpservers.org` / `punkpeye`)** | **`mcpservers.org` 送信完了！** / Glama URL 確定 | `mcpservers.org/ja/submit` で無料提出完了（2 週間以内審査）。`punkpeye` 2 リポジトリは `sugu-kuru.co.jp` 側バックリンク追加後に PR |
| **#9** | **Dify Marketplace / n8n Creator Portal** | **テンプレート・設定ガイド作成完了** | [`examples/dify-mcp-setup.md`](../../examples/dify-mcp-setup.md) と [`examples/n8n-invoice-verification-workflow.json`](../../examples/n8n-invoice-verification-workflow.json) を各ポータルから提出 |
| **#11** | **Zenn / Qiita / note + 10 秒デモ動画** | **記事＋撮影絵コンテ作成完了** | [`docs/articles/zenn-v1.4.0-mcp-apps.md`](../articles/zenn-v1.4.0-mcp-apps.md) をもとに 10 秒 GIF 撮影＆公開（note 用コピーも下記に用意） |

---

## #4 Microsoft 365 Copilot / Copilot Studio（Microsoft Marketplace）

### 提出先・前提要件
- **申請ポータル**: [Microsoft Partner Center](https://partner.microsoft.com/)（法人アカウント・認証済み発行元プロファイルが必要）
- **ツール支援**: Microsoft の `Marketplace Ingestion MCP Server`（`wiqd publish pc`）による提出自動化も利用可能
- **接続エンドポイント**: `https://houjin.mcp.sugu-kuru.co.jp/mcp`（Streamable HTTP / 認証不要・読み取り専用）
- **公開ポリシー URL**:
  - Website / Product Page: `https://sugu-kuru.co.jp/en/mcp/houjin`
  - Privacy Policy: `https://sugu-kuru.co.jp/en/mcp/houjin/privacy`
  - Terms of Service: `https://sugu-kuru.co.jp/en/mcp/houjin/terms`
  - Support Contact: `info@sugu-kuru.co.jp` / `https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou/issues`

### 登録用コピー（Microsoft Marketplace / Copilot Studio）

#### 日本語
- **表示名**: `法人番号・インボイス照会 (SUGUKURU)`
- **短い説明（100文字以内目安）**: `国税庁公表データから日本の法人番号・インボイスT番号を認証不要で即照会・突合します。`
- **詳細説明**:
  ```text
  日本の会社名・13桁の法人番号・適格請求書発行事業者番号（T+13桁）を、国税庁の公開ダウンロードデータ（月次更新）に基づいて照会・検証する独立系・読み取り専用の MCP コネクタです（提供：スグクル株式会社）。

  ■ 主な業務活用
  ・請求書・契約書1件の総合突合（verify_counterparty）：社名・住所・法人番号・T番号・取引基準日を一括照合し、合併承継先まで追跡。
  ・法人マスタ一括名寄せ（enrich_corporate_batch）：最大20社の法人番号・正式商号・本店所在地を補完（T番号の一括照会は非提供）。
  ・日本の表記揺れ正規化（normalize_company_name）：旧字体75字種、前株/後株、全銀協半角カナ、英語商号を補正。

  ■ プライバシー・コンプライアンス
  ・入力クエリはログ非記録、認証不要・読み取り専用。
  ・個人事業者の氏名・屋号・所在地・国内外区分は保持・返却しません。
  ・全応答にデータ基準日（data_as_of）と出典（attribution）を同梱。公表事実の確認専用であり、仕入税額控除等の税務判断は行いません。
  ```

#### English
- **Display Name**: `Japan Corporate Number & Invoice Check (SUGUKURU)`
- **Short Description**: `Verify Japanese corporate numbers and JCT invoice T-numbers via NTA public data with zero auth.`
- **Long Description**:
  ```text
  Independent, read-only MCP connector operated by SUGUKURU CO., LTD. for looking up and verifying Japanese Corporate Numbers (13-digit houjin-bangou) and Qualified Invoice Issuers (T+13-digit) using monthly National Tax Agency of Japan (NTA) public bulk CSV downloads.

  Key Capabilities:
  - 1-shot counterparty verification (`verify_counterparty`): Cross-checks company name, address, corporate number, T-number, and reference_date, including merger predecessor/successor lineage.
  - Batch corporate master enrichment (`enrich_corporate_batch`): Enriches up to 20 corporations in one call (corporate records only; no bulk T-number lookups).
  - Deterministic Japanese company-name normalization across 75 old/new kanji variants, entity affixes, Zengin half-width kana, and English corporate names.

  Privacy & Compliance:
  - Zero query logging; read-only anonymous access.
  - Sole-proprietor PII (name, trade name, address) is never stored or returned; T-number checks are strictly single exact-match.
  - Factual data comparison only (no tax advice); every lookup returns data_as_of and NTA attribution.
  ```

---

## #5 Smithery (`smithery.ai`)

### 実地確認結果（2026-12-04 確認）
- `https://www.smithery.ai/servers?q=houjin-bangou` / `?q=sugukuru`：未掲載（0 件）。
- `https://www.smithery.ai/new` および `/submit`：HTTP 404。
- `https://www.smithery.ai/future` の告知により、**Smithery のホステッドプロキシ・アカウント・API キー・CLI/SDK は 2026 年 10 月 31 日に終了**し、現在は Arcade.dev（`https://account.arcade.dev/register`）と連携した厳選ディレクトリ（215 件）へ移行しています。
- そのため従来の `smithery mcp publish` フローは使えません。リモート公開の受け皿は **Glama Connectors**・**Official MCP Registry**・**mcpservers.org** に集中させるのが合理的です。

---

## #6 PulseMCP (`pulsemcp.com`) & mcp.so

### 実地確認結果（2026-12-04 確認）
1. **PulseMCP (`https://www.pulsemcp.com/servers` / `/submit`)**:
   - 現在 `houjin-bangou` / `sugukuru` は未掲載。
   - `/submit` には **2026 年 9 月 3 日更新の告知** があり、「新規サーバー／変更の受付を一時停止中。再開後は **Official MCP Registry** に公開されているサーバーを自動取り込みする」と明記されています。
   - 本プロジェクトはすでに Official MCP Registry（`jp.co.sugu-kuru/mcp-houjin-bangou`）へ公開済みのため、再開時の自動取込要件を満たしています。
2. **mcp.so (`https://mcp.so/submit`)**:
   - フォームは公開されていますが、**1 件あたり $39 の買い切り掲載料（決済必須）** のみとなっており、無料登録枠はありません。投資対効果を踏まえ任意対応（`Claude Connectors` / `Cursor Marketplace` / `Antigravity Marketplace` を優先）。

---

## #7 MCP Apps コミュニティ（`ext-apps` / Goose / MCPJam）

### 1. `modelcontextprotocol/ext-apps` Show & Tell 投稿文案
※ `gh api graphql` 実行時、OAuth トークンスコープ上 `CreateDiscussion` 権限が不足していたため、GitHub ログイン済みブラウザから下記リンクを開いてそのまま投稿してください。

- **投稿先 URL**: https://github.com/modelcontextprotocol/ext-apps/discussions/new?category=show-and-tell
- **Title**:
  ```text
  Show and tell: Japan Corporate Number & Invoice Verification MCP App (zero-auth, strict SHA-256 CSP, headless fallback)
  ```
- **Body**:
  ```markdown
  Hi everyone — sharing a production MCP App we built and run at SUGUKURU CO., LTD.: **`@sugukuru/mcp-houjin-bangou`** (v1.4.0, MIT).

  It connects AI clients to Japan's National Tax Agency (NTA) public datasets (5.73M+ corporate records and Qualified Invoice Issuer `T`+13-digit registrations, refreshed monthly from public bulk CSV downloads) for counterparty verification (KYB), accounting master cleanup, and invoice checks.

  ### MCP Apps (`ext-apps`) Architecture Highlights
  - **Single-file shared UI bundle (`dist/ui/mcp-app.html`)**: Built with `@modelcontextprotocol/ext-apps` + `vite-plugin-singlefile`, serving two `ui://` resources:
    - `ui://corporate-card/mcp-app.html` — Interactive audit card for `verify_counterparty`, `lookup_corporate_by_number`, and `lookup_invoice_issuer`, with discrepancy highlights, merger predecessor/successor drill-down, `reference_date` JCT re-check, and 1-click TSV copy.
    - `ui://search-results/mcp-app.html` — Interactive search & batch enrichment table for `search_corporate_by_name` and `enrich_corporate_batch` (up to 20 corporate entities; strictly no bulk `T`-number lookups).
  - **Strict build-time CSP**: `scripts/compute-csp-hashes.ts` injects exact SHA-256 hashes for inline `<style>` and `<script>` blocks into the bundle's CSP `<meta>` tag; zero external network requests from the iframe.
  - **Verified headless fallback**: Non-UI hosts (CLI/SDK/headless agents) receive the same core verification output via `structuredContent` + text summaries.
  - **Compliance & privacy guardrails**: Independent/unofficial service (factual data comparison only, no tax advice), zero query logging, and sole-proprietor PII is never stored or returned (`T`-number checks are strictly single exact-match).

  ### Try It Live (Zero-Auth Streamable HTTP)
  - **Endpoint**: `https://houjin.mcp.sugu-kuru.co.jp/mcp` (no API key or login required)
  - **GitHub**: https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou
  - **Official MCP Registry**: `jp.co.sugu-kuru/mcp-houjin-bangou`
  - **npm**: `@sugukuru/mcp-houjin-bangou`

  Feedback on the `ui://` resource design, CSP workflow, or multi-host rendering compatibility is very welcome!
  ```

### 2. Goose (`aaif-goose/goose`)
- **調査結果**: PR #11923 により、Goose は静的 `documentation/static/servers.json` への新規サードパーティ PR 受付を終了し、**Official MCP Registry（`server.json`）ベースへ移行**しました。`jp.co.sugu-kuru/mcp-houjin-bangou` は既に公開済みです。
- **ユーザー向け設定**: [`examples/goose-config.yaml`](../../examples/goose-config.yaml) を追加しました。

### 3. MCPJam コミュニティ紹介文案
- `@mcpjam/inspector` 上でホスト版 `https://houjin.mcp.sugu-kuru.co.jp/mcp` を開いて UI カードのスクリーンショットを添え、MCPJam Discord / コミュニティで紹介する際に上記と同じ要旨を利用できます。

---

## #8 Awesome リスト & Glama / mcpservers.org

### 1. `mcpservers.org`（`wong2/awesome-mcp-servers` 公式受付）— **提出完了**
- 2026-12-04 に `https://mcpservers.org/ja/submit` へ無料枠（`$0` / 2 週間以内審査）で送信完了。
- 審査承認メールは `info@sugu-kuru.co.jp` 宛てに届きます。

### 2. Glama 掲載 URL（実地確認済み）
- **Glama Server**: https://glama.ai/mcp/servers/SUGUKURU-CO-LTD/mcp-houjin-bangou
- **Glama Connector**: https://glama.ai/mcp/connectors/jp.co.sugu-kuru/mcp-houjin-bangou
  - 稼働状況: **Healthy（24h uptime 100.0%）** / `Streamable HTTP · MCP 2025-11-25` / **TDQS: A (3.9/5.0, 7 tools)**
  - ※ 現在 `unclaimed` のため、Glama にログインして `claim ownership` を実施すると管理権限を取得できます。

### 3. `punkpeye/awesome-mcp-servers` & `punkpeye/awesome-remote-mcp-servers` PR 準備
両リポジトリとも **マージ前にメンテナー／CI がバックリンクを検証** するため、以下の手順を完了してから PR を出してください。

#### A. `punkpeye/awesome-mcp-servers`（ローカル実行可能な OSS 向け）
1. **事前条件**: `README.md` または `https://sugu-kuru.co.jp/mcp/houjin` に `https://glama.ai/mcp/servers/SUGUKURU-CO-LTD/mcp-houjin-bangou` へのバックリンク（Glama バッジ等）を設置。
2. **PR 記載例**（`Finance` セクション等にアルファベット順で挿入）:
   ```markdown
   - [SUGUKURU-CO-LTD/mcp-houjin-bangou](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou) - Look up Japanese Corporate Numbers (13-digit) and verify Qualified Invoice Issuers (T-numbers) using National Tax Agency of Japan public data, with MCP Apps UI cards.
   ```

#### B. `punkpeye/awesome-remote-mcp-servers`（ホスト版リモート URL 向け）
1. **事前条件（必須 2 点）**:
   - 提出する GitHub アカウント（`kabebe`）で `punkpeye/awesome-remote-mcp-servers` に **Star** を付ける。
   - 自社サイトページ（`https://sugu-kuru.co.jp/en/mcp/houjin` 等。GitHub README 不可）に `https://glama.ai/mcp/connectors/jp.co.sugu-kuru/mcp-houjin-bangou` へのリンクを設置し、その URL を PR 本文に明記する。
2. **PR 記載例**（`### 💰 Finance` セクションにアルファベット順で挿入、3 行フォーマット・説明 120 文字以内）:
   ```markdown
   - [Japan Corporate & Invoice Check](https://sugu-kuru.co.jp/en/mcp/houjin) `https://houjin.mcp.sugu-kuru.co.jp/mcp`
     [![Japan Corporate & Invoice Check MCP connector](https://glama.ai/mcp/connectors/jp.co.sugu-kuru/mcp-houjin-bangou/badges/score.svg)](https://glama.ai/mcp/connectors/jp.co.sugu-kuru/mcp-houjin-bangou)
     🔓 - Look up Japanese corporate numbers and verify JCT invoice T-numbers via NTA public data.
   ```

---

## #9 Dify Marketplace & n8n Creator Portal

### 1. Dify Marketplace
1. Dify Studio にログインし、[`examples/dify-mcp-setup.md`](../../examples/dify-mcp-setup.md) の設定で Agent / Chatflow を作成し、`verify_counterparty` の動作を確認する。
2. **Publish → Publish Update → Publish to Marketplace** を選択し、Creator Center で同ファイル内のタイトル・タグライン・説明文を貼り付けて審査提出する。

### 2. n8n Creator Portal
1. [`examples/n8n-invoice-verification-workflow.json`](../../examples/n8n-invoice-verification-workflow.json) を n8n にインポートし、**Execute workflow** で `verify_counterparty` が正常応答することを確認する。
2. [n8n Creator Portal](https://n8n.io/creators/) にログインして同 JSON をアップロードし、テンプレート審査に提出する（クレデンシャル・個人データは含まれていません）。

---

## #11 Zenn / Qiita / note + 10 秒デモ動画

### 1. 技術記事（Zenn / Qiita）
- 原稿＋10 秒 GIF 撮影絵コンテ：[`docs/articles/zenn-v1.4.0-mcp-apps.md`](../articles/zenn-v1.4.0-mcp-apps.md)
- `published: true` に変更して Zenn に公開し、同一原稿（frontmatter 調整）を Qiita にもクロスポスト（canonical URL 指定）すると検索流入を最大化できます。

### 2. `note` 用・非エンジニア（経理・法務・営業）向け紹介コピー
```text
タイトル：請求書の「T番号」と「会社名・住所」の突合、ChatGPTやClaudeに10秒で任せる方法（設定・APIキー不要）

毎月の請求書チェックや取引先登録で、こんな手間はありませんか？
・請求書の会社名が「(株)」「㈱」や旧字体で、マスタと一致しているか分かりにくい
・インボイス登録番号（T+13桁）が「取引日時点で有効か」毎回確認するのが大変
・合併で社名が変わった取引先の承継先をたどるのが面倒

スグクル株式会社が公開した無料の「法人番号・インボイス照会」プラグイン（MCP App）を使うと、ChatGPT や Claude の画面上で、認証やAPIキー設定なしにそのまま確認カードを呼び出せます。

■ できること
1. 請求書1件を丸ごと突合（社名・住所・法人番号・T番号・取引日を1回でチェック）
2. 取引先リスト最大20社をまとめて名寄せ＆1クリックでTSVコピー（Excel/スプレッドシート貼付用）
3. 合併による閉鎖法人の承継先までワンクリックで確認

※ 本ツールは国税庁の公表ダウンロードデータ（月1回更新）に基づく非公式の事実確認ツールです。仕入税額控除の可否などの税務判断は行いません（個別判断は税理士・所轄税務署へご確認ください）。また、個人事業者の氏名・屋号・所在地は保持・表示されません。

▼ すぐ試す（ChatGPT 公開プラグイン / Claude カスタムコネクタ URL）
https://houjin.mcp.sugu-kuru.co.jp/mcp
▼ 詳細・ドキュメント
https://sugu-kuru.co.jp/mcp/houjin
```
