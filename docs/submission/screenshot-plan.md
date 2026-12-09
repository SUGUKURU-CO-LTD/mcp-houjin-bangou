# スクリーンショット・デモ動画撮影計画書 (Screenshot & Walkthrough Plan)

本書は、Claude Connectors Directory (`claude.ai/directory/manage`) および OpenAI ChatGPT Apps Directory (`platform.openai.com/apps-manage`) への提出、ならびに公開リポジトリ（README・ドキュメント）掲載用のスクリーンショットおよび動画ウォークスルー撮影手順書です。
実際の撮影作業は人間（担当者）が実機環境にて実施します。

---

## 1. 前提知識と基本方針

### 1.1 クライアントと MCP Apps UI の対応状況（v1.1 アーキテクチャ）
- **本 MCP サーバーは、MCP Apps UI（`ui://...` リソース）に対応したクライアントにおいて、単一ファイル共有バンドル（`dist/ui/mcp-app.html`）から生成される 2 つのインタラクティブ UI リソースを提供します。**
  - `ui://corporate-card/mcp-app.html`: `lookup_corporate_by_number`（法人詳細カード）、`lookup_invoice_issuer`（適格請求書発行事業者カード）、および `verify_counterparty`（1ショット取引先突合監査カード）に対応。法人カードからのワンクリック・インボイス照合、基準日（`reference_date`）再確認、合併時の承継先法人ドリルダウン、取引先マスタ用 TSV 一括コピー機能を備えます。
  - `ui://search-results/mcp-app.html`: `search_corporate_by_name`（法人名検索結果テーブル）および `enrich_corporate_batch`（最大 20 社の法人マスタ一括名寄せ一覧表）に対応。状態フィルタ、1クリック TSV 出力、カーソルによる次ページ取得、クリックによる詳細カード遷移・戻るナビゲーションを備えます。
- 同時に、UI を表示できないクライアント（CLI、ターミナル、SDK によるスクリプト連携等）であっても、`content`（要約テキスト）と `structuredContent`（構造化 JSON）のみで各ツールの主たる目的が確実に果たせるヘッドレスフォールバック設計を実証済みです（`tests/integration/ui-fallback-and-headless.test.ts` で検証）。

### 1.2 提出資料としての目的とディレクトリ別フォーマット要件（重要）
1. **Claude Connectors Directory (`claude.ai/directory/manage`) カルーセル画像審査用**:
   - **厳格な公式切り抜き基準（`claude.com/docs/connectors/building/submission` 準拠）**:
     - **フォーマット**: PNG のみ（GIF や動画は不可）
     - **解像度**: **横幅 1000px 以上** 必須
     - **枚数**: **3〜5 枚**
     - **切り抜き範囲（最重要）**: **アプリの UI レスポンス（カード／テーブル描画領域）のみを切り抜くこと。ユーザーの入力プロンプト吹き出しを画像内に含めてはならない**（プロンプト文はポータルの **Paired prompt** 欄に別テキストとして登録します。プロンプト吹き出し入りのチャット全体キャプチャは `Changes requested` の原因になります）。
2. **OpenAI ChatGPT Apps Directory 審査用**:
   - ツール呼び出し結果としてインタラクティブ UI が安全（厳格な SHA-256 CSP Hash 適用・外部通信遮断・`openai/widgetCSP` 宣言）に描画されること、およびエンドツーエンドの動画ウォークスルー（1〜2 分）を審査員に示す。
3. **README / 利用者向けガイド用**:
   - 導入検討者が一目で機能と利用価値を把握できる視覚的証跡を提供する。

---

## 2. 撮影対象の画面とシナリオ

以下の 6 点（Claude / OpenAI ディレクトリ提出は最低 3〜5 枚を厳選）を撮影対象とします。

| # | 画面種別 | 対象機能・ツール | 使用データ / シナリオ | 撮影環境 | ファイル名（保存先） |
|---|---|---|---|---|---|
| **1** | 法人詳細カード (Active) | `lookup_corporate_by_number` (`ui://corporate-card/mcp-app.html`) | スグクル株式会社 (`9340001026142`)。マスタ用一括コピー・インボイス照合ボタン表示 | Claude または ChatGPT | `corporate-card-active.png` |
| **2** | 法人詳細カード (Closed → 承継先) | `lookup_corporate_by_number` (`ui://corporate-card/mcp-app.html`) | 合併による閉鎖法人：ヤフー株式会社 (`3010001200818`) → 承継先 ＬＩＮＥヤフー株式会社 (`4010401039979`) へのドリルダウン表示 | Claude または ChatGPT | `corporate-card-closed.png` |
| **3** | 法人名検索結果テーブル | `search_corporate_by_name` (`ui://search-results/mcp-app.html`) | 商号「スグクル」（全国に登記中 3 社が存在するため、鹿児島本社 `9340001026142` を確定表示したい場合は `鹿児島県` / `prefecture: "46"` を併記）または表記ゆれ「Apple Japan」「野村証券」等の検索結果一覧 | Claude または ChatGPT | `search-results-table.png` |
| **4** | インボイス確認カード (UI カード) | `lookup_invoice_issuer` (`ui://corporate-card/mcp-app.html`) | 登録番号 `T9340001026142`（法人・登録有効、基準日 `reference_date` 指定あり）のインタラクティブカードおよび税務免責事項 | Claude または ChatGPT | `invoice-issuer-card.png` |
| **5** | エージェント対話ワークフロー | Prompt `company-master-record` または `invoice-verification-check` | 商号・T番号入力から正規化・検索・法人詳細・インボイス照合までの一連の対話 | Claude または ChatGPT | `chat-master-workflow.png` |
| **6** | UI 非対応環境フォールバック | 全ツール（CLI / ヘッドレス） | ターミナルまたは MCP Inspector のテキスト / `structuredContent` JSON 出力 | ターミナル (CLI) / Inspector | `headless-fallback-cli.png` |

---

## 3. 撮影の推奨環境・前提設定

### 3.1 推奨環境
- **OS**: macOS (Retina ディスプレイ推奨、2x 解像度) または Windows 高 DPI ディスプレイ
- **MCP クライアント**:
  - Claude Web (`claude.ai`) / Claude Desktop (最新版、Custom Connector 対応)
  - ChatGPT (Developer Mode 有効化済、UI iframe 描画および `<meta>` CSP 挙動の実機確認を兼ねる)
  - 補助: MCP Inspector (`npx @modelcontextprotocol/inspector`)
- **ブラウザ（補助プレビュー用）**: Google Chrome 最新版 または Safari 最新版

### 3.2 ディスプレイとスタイル基準
- **解像度**: Retina 2x 推奨（横幅 1200px 〜 1600px 程度にウィンドウを調整）
- **カラーテーマ**:
  - 原則 **ライトモード（Light Mode）** をメインとする（公式ディレクトリカタログで視認性が高いため）。
  - 必要に応じてダークモード（Dark Mode）も 1〜2 点撮影可能（`color-scheme: light dark` および `:root[data-theme='dark']` に対応済み）。
- **言語設定**: 日本語 UI（英語審査員向け補足がある場合はキャプションを日英併記）
- **フォント**: システム標準日本語フォント（Hiragino Sans / Yu Gothic UI / Noto Sans JP）で美しくレンダリングされていること。

---

## 4. 撮影手順（ステップ・バイ・ステップ）

### ステップ 1: 本番エンドポイント確認（またはローカル事前ビルド）
本番ホスト版（`https://houjin.mcp.sugu-kuru.co.jp/mcp`）を使用して撮影することを推奨します（573 万件の法人データ＋インボイス公表データが最新同期済みのため、`lookup_invoice_issuer`・`verify_counterparty`・`enrich_corporate_batch` を含む全 7 ツールが動作します）。

ローカル環境でアセットを事前検証・再ビルドする場合は以下を実行します：

```bash
# サーバーコード、単一 UI バンドル (singlefile)、SHA-256 CSP ハッシュ注入を一括ビルド
pnpm build
```

単一ファイル共有バンドル `dist/ui/mcp-app.html` が生成され、`<meta http-equiv="Content-Security-Policy">` に `<style>` / `<script>` の SHA-256 ハッシュが正しく注入されていることを確認します。

### ステップ 2: 撮影環境の接続・起動

#### パターン A: Claude Web / Claude Desktop 実機環境での撮影（最優先推奨）
1. **推奨接続方法（Custom Connector）**:
   - Claude の **Settings → Connectors**（または **設定 → コネクタ**）→ **Add Custom Connector** を開きます。
   - Server URL に `https://houjin.mcp.sugu-kuru.co.jp/mcp` を入力します（認証なし・OAuth 不要）。
   - ※ Claude Directory への提出自体は、Claude Team / Enterprise の **Organization Owner** 権限アカウントから実施してください。
2. **代替接続方法（`claude_desktop_config.json` を使う場合）**:
   - `claude_desktop_config.json` は bare な `"url"` フィールド単体ではなくローカル `"command"` エントリを要求するため、`mcp-remote` ブリッジ経由で接続します：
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
   ※ローカル開発サーバー（`pnpm build && pnpm start`）を使う場合は URL を `http://localhost:3001/mcp` に差し替えてください。
3. ツール一覧に全 7 ツール（`lookup_corporate_by_number`, `search_corporate_by_name`, `lookup_invoice_issuer`, `verify_counterparty`, `enrich_corporate_batch`, `validate_corporate_number`, `normalize_company_name`）が表示されることを確認します。
4. チャット欄で以下を実行してキャプチャします：
   - **画面 1（Active カード）**:
     > 「法人番号 9340001026142 の法人情報を照会してください。」
     - 表示された `corporate-card` の iframe を収めてキャプチャ。「法人番号をコピー」「マスタ登録用に一括コピー」「インボイス登録を確認」「類似商号を検索」ボタンが確認できること。
   - **画面 2（Closed → 承継先カード）**:
     > 「法人番号 3010001200818 の法人情報を照会してください。」
     - ヤフー株式会社（閉鎖・合併による解散等）のカードに承継先法人番号 `4010401039979` および「承継先法人を照会 →」ボタンが表示されている状態（またはクリック後に ＬＩＮＥヤフー株式会社 へ遷移した状態）をキャプチャ。
   - **画面 3（検索結果テーブル）**:
     > 「法人名『スグクル』で法人を検索してください。」（または鹿児島本社 `9340001026142` のみを確定表示する場合は「鹿児島県の法人名『スグクル』を検索してください（`prefecture: "46"`）」）
     - ※全国に商号に「スグクル」を含む登記中法人が 3 社存在し、本サーバーの検索ランキングは公開データ準拠の中立設計（特定企業の優遇なし）としています。鹿児島本社（`9340001026142`）を確実に特定したいデモ・撮影では `鹿児島県`（`prefecture: "46"`）または法人番号 `9340001026142` を明示してください。
     - 表示された `search-results` テーブル、状態フィルタピル、ページネーション表示、フッターの出典表示が美しく収まるようにキャプチャ。
   - **画面 4（インボイス確認カード）**:
     > 「適格請求書発行事業者番号 T9340001026142 が 2026-10-01 時点で有効か確認してください。」
     - `lookup_invoice_issuer` が `ui://corporate-card/mcp-app.html` でカード描画され、登録状態・基準日判定・基準日ピッカー・法人詳細リンク・出典および税務免責事項が表示されていることをキャプチャ。
   - **画面 5（対話ワークフロー）**:
     > プロンプト `company-master-record` または `invoice-verification-check` を選択し、「スグクル株式会社（鹿児島県 / `9340001026142`）」／`T9340001026142` で実行。

#### パターン B: ChatGPT (Developer Mode) 実機環境での検証・撮影
1. ChatGPT の **Settings → Apps & Connectors**（Developer Mode 有効）から `https://houjin.mcp.sugu-kuru.co.jp/mcp` を登録します（認証なし）。
2. 上記の画面 1〜4 を実行し、特に配信 HTML 内の `<meta http-equiv="Content-Security-Policy">` および `openai/widgetCSP` が ChatGPT サンドボックス iframe と競合せず正常描画されることを DevTools Console で必ず確認します。

#### パターン C: MCP Inspector での撮影（補助・精密撮影）
1. MCP Inspector の Web UI を起動します：
   ```bash
   npx @modelcontextprotocol/inspector
   ```
2. ブラウザで Inspector（既定 `http://localhost:6274`）を開き、接続設定パネルで **Transport Type: `Streamable HTTP`** を選択して URL を入力・接続します：
   - ホスト版: `https://houjin.mcp.sugu-kuru.co.jp/mcp`
   - ローカル開発版（別ターミナルで `pnpm start` 起動後）: `http://localhost:3001/mcp`
   ※ブラウザ直結モードで `Origin` 拒否が発生する場合は Inspector のローカルプロキシ経由で接続するか、セルフホスト側の `ALLOWED_ORIGINS` に `http://localhost:6274` を一時追加してください。
3. CLI ワンショット検証（画面 6 のヘッドレス確認等）を行う場合は `--cli` と `--transport http` を指定します：
   ```bash
   npx @modelcontextprotocol/inspector --cli https://houjin.mcp.sugu-kuru.co.jp/mcp --transport http --method tools/list
   ```

#### パターン D: 静的プレビュー (`docs/assets/ui-preview.html`) による撮影（予備）
実機ホスト接続なしで UI コンポーネント単体の見栄えを確認したい場合は、同梱の `docs/assets/ui-preview.html` をブラウザで開きます。

---

## 5. OpenAI ChatGPT Apps 審査用 Video Walkthrough ＆ テストケース

OpenAI ChatGPT Apps Directory の審査では、**エンドツーエンドの短い操作動画（Video Walkthrough、1〜2 分目安）** と **テストケース（正常系 5 件・異常系 3 件）** の提出が必要です。

### 5.1 Video Walkthrough 収録構成（目安 90〜120 秒）
1. **接続確認（0:00〜0:15）**: ChatGPT Apps & Connectors で `https://houjin.mcp.sugu-kuru.co.jp/mcp` が接続済み（認証不要・Read-Only）であることを表示。
2. **法人名検索 → 詳細カード遷移（0:15〜0:45）**: 「Apple Japan または 鹿児島県のスグクル株式会社（`prefecture: "46"` / 法人番号 `9340001026142`）の法人番号を調べて」→ `search_corporate_by_name` のテーブル描画 → 行クリックで `lookup_corporate_by_number` カードへ遷移 → 「マスタ登録用に一括コピー」実行。
3. **合併承継先ドリルダウン（0:45〜1:05）**: 「法人番号 3010001200818 を照会して」→ 閉鎖法人（ヤフー株式会社）カードから承継先 `4010401039979`（ＬＩＮＥヤフー株式会社）へワンクリック遷移。
4. **インボイス登録・基準日判定（1:05〜1:35）**: 「T9340001026142 が 2026-10-01 時点で適格請求書発行事業者として登録されていたか確認して」→ `lookup_invoice_issuer` カード表示（出典・税務免責事項が明示されていることを確認）。
5. **エラー耐性の簡易デモ（1:35〜1:50）**: 不正なチェックデジット（例: `1111111111111`）を投げ、安全に構造化エラーで案内されることを確認。

### 5.2 審査提出用テストケース（正常系 5 件・異常系 3 件）

#### 正常系（Positive Test Cases — 5 件）
| # | ツール | 入力プロンプト / 引数例 | 期待される結果 |
|---|---|---|---|
| **P1** | `lookup_corporate_by_number` | `corporate_number: "9340001026142"`（スグクル株式会社） | `status: "active"`、商号・本店所在地・郵便番号・`data_as_of`・国税庁出典表記が返却され、法人カード UI が描画される。 |
| **P2** | `lookup_corporate_by_number` | `corporate_number: "3010001200818"`（ヤフー株式会社・閉鎖） | `status: "closed"`、`close_cause: "合併による解散等"` および `successor_corporate_number: "4010401039979"` が返却され、カード上の「承継先法人を照会 →」から ＬＩＮＥヤフー株式会社 へ遷移できる。 |
| **P3** | `search_corporate_by_name` | `name: "Apple Japan"` または `name: "野村証券"`、`limit: 10` | 表記ゆれ（全角英数字・旧字体「野村證券」等）を吸収して該当法人が上位返却され、検索結果テーブル UI が描画される。 |
| **P4** | `lookup_invoice_issuer` | `registration_number: "T9340001026142"`, `reference_date: "2026-10-01"` | `status: "registered"`, `was_registered_on_reference_date: true`、出典および税務免責事項が返却され、インボイスカード UI が描画される。 |
| **P5** | `normalize_company_name` / `validate_corporate_number` | `raw_name: "（株）髙橋商事"` ／ `corporate_number: "9340001026142"` | 外部通信なしで正規化結果（`株式会社高橋商事`、`legal_type: "株式会社"`）およびチェックデジット検証結果（`is_valid_check_digit: true`）が即座に返却される。 |

#### 異常系（Negative / Edge Test Cases — 3 件）
| # | ツール | 入力プロンプト / 引数例 | 期待される結果 |
|---|---|---|---|
| **N1** | `lookup_corporate_by_number` | `corporate_number: "1111111111111"`（チェックデジット不正） | `isError: true`、`[INVALID_INPUT]`（チェックデジット不一致）を安全に返却し、DB/API へ不要な負荷をかけない。 |
| **N2** | `lookup_invoice_issuer` | `registration_number: "T9340001026142"`, `reference_date: "2026-02-31"`（実在しない暦日） | `isError: true`、`[INVALID_INPUT]`（実在しない日付）を返却する。 |
| **N3** | `lookup_invoice_issuer` | `registration_number: "T9999999999999"`（公表データに該当なし） | エラーではなく正常応答で `status: "not_found"`, `business_type: "unknown"` を返し、「未登録を確定するものではない」旨・出典・税務免責事項を明示する。 |

---

## 6. 画像・動画の保存と配置先

撮影した画像ファイルは以下のディレクトリに配置します（動画ファイルは容量が大きいためリポジトリへ直接コミットせず、提出ポータルへ直接アップロードしてください）：

```text
docs/assets/screenshots/
├── corporate-card-active.png     # 法人詳細カード (Active)
├── corporate-card-closed.png     # 法人詳細カード (Closed → 承継先)
├── search-results-table.png      # 法人名検索結果テーブル
├── invoice-issuer-card.png       # インボイス確認カード (UI カード)
├── chat-master-workflow.png      # エージェント対話ワークフロー
└── headless-fallback-cli.png     # UI非対応環境 (CLI / ターミナル)
```

- **フォーマット**: PNG（可逆圧縮、24-bit RGB または 32-bit RGBA）
- **ファイルサイズ目安**: 1枚あたり 300KB 〜 1.5MB 程度（必要に応じて `pngquant` 等で最適化）

---

## 7. 個人情報（PII）・セキュリティ点検チェックリスト

スクリーンショット・動画を公開・提出する前に、人間オペレーターは以下の項目を点検してください：

- [ ] **個人情報の非混入**: 個人の氏名、個人事業者の屋号以外の個人情報、個人の電話番号、私用メールアドレス、個人の銀行口座番号等が画面に写り込んでいないこと。
- [ ] **認証情報の非混入**: API キー、Database パスワード、アクセストークン、シークレット環境変数が画面内に露出していないこと。
- [ ] **公的誤認の排除**: 「公的証明」「登記完了」「国税庁公式アプリ」などの誤解を招く独自ラベルが表示されていないこと。
- [ ] **出典表記の明瞭性**: フッター部分に国税庁利用規約に準拠した所定の出典表記（「出典：国税庁法人番号公表サイト...」「出典：国税庁適格請求書発行事業者公表サイト...」）が正確に表示されていること。
- [ ] **税務免責事項**: インボイス関連の表示において「税理士法第2条に定める税務相談・仕入税額控除の可否等の税務上の判断は行いません」の免責事項が確認できること。
