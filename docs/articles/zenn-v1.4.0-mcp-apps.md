---
title: "テキスト返却だけのMCPから「実務で使えるMCP App」へ ― 法人番号・インボイス照会MCP v1.4.0の設計と10秒デモ"
emoji: "🧾"
type: "tech"
topics: ["mcp", "mcpapps", "claude", "chatgpt", "typescript"]
published: false
---

# テキスト返却だけのMCPから「実務で使えるMCP App」へ

v0.1.0 を公開したとき、[`@sugukuru/mcp-houjin-bangou`](https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou) は国税庁 Web-API に繋ぐ「テキスト返却型 MCP サーバー」でした。

そこから v1.4.0 に至るまでに一番大きく変わったのは、**MCP Apps（`ui://` リソース）によって、AI チャットの中に「経理・法務・営業の実務カード」をそのまま描画できるようになったこと**です。

- **認証不要・即接続（ホスト版 Streamable HTTP）**: `https://houjin.mcp.sugu-kuru.co.jp/mcp`
- **パッケージ / レジストリ**: npm `@sugukuru/mcp-houjin-bangou` / Official MCP Registry `jp.co.sugu-kuru/mcp-houjin-bangou`
- **対応クライアント**: ChatGPT（公開プラグイン Live）、Claude（Custom Connector）、Cursor、VS Code、Google Antigravity、Goose など

> **注意**: 本サービスはスグクル株式会社が独立して開発・運用する非公式の MCP App です。ホスト版は国税庁の法人番号公表サイト・適格請求書発行事業者公表サイトの公開ダウンロードデータ（全件 CSV）を月 1 回取り込んで提供しています。公表事実の確認専用であり、仕入税額控除の可否などの税務判断は行いません。

---

## 1. なぜテキストだけの MCP では実務で足りなかったか

AI に「この請求書の取引先と T 番号を確認して」と頼むと、テキスト返却だけの MCP でも回答は返せます。しかし経理や与信（KYB）の現場では、毎回次の摩擦が起きます。

1. **どこが一致し、どこがズレているかが長文に埋もれる**（社名表記の揺れ、本店住所の旧住居表示、取引日時点の T 番号有効性）
2. **合併・閉鎖法人の承継先をたどるのに何往復もプロンプトを打つ必要がある**
3. **確認した結果を稟議書やスプレッドシートへ貼るために、会話文から手作業でコピペし直す**

v1.4.0 では **MCP Apps（`@modelcontextprotocol/ext-apps`）** を採用し、チャット欄のサンドボックス iframe 内に **2 種類の対話型 UI** を描画するようにしました。

- **`ui://corporate-card/mcp-app.html`**: 取引先突合・法人詳細・インボイス確認カード（差異ハイライト、合併前後の承継法人ドリルダウン、基準日 `reference_date` 再確認、稟議貼付用 TSV コピー）
- **`ui://search-results/mcp-app.html`**: 社名検索・20社一括名寄せテーブル（状態フィルタ、次ページ取得、クリックで詳細カードへ遷移、1 クリック TSV 出力）

---

## 2. クイック接続（認証不要・API キー不要）

ホスト版（`https://houjin.mcp.sugu-kuru.co.jp/mcp`）は認証不要で全 7 ツール・4 プロンプト・2 UI カードが動作します。

- **ChatGPT（公開プラグイン）**: 「Japan Company & Invoice Check」をワンクリックで接続
- **Claude / Claude Desktop**: 設定 → コネクタ → カスタムコネクタ追加で `https://houjin.mcp.sugu-kuru.co.jp/mcp` を登録
- **Claude Code**:
  ```bash
  claude mcp add --transport http houjin-bangou https://houjin.mcp.sugu-kuru.co.jp/mcp
  ```
- **Google Antigravity (AGY)**:
  ```bash
  agy plugin install https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou
  ```
- **Cursor / VS Code**: `.mcp.json` / `.vscode/mcp.json` に `"url": "https://houjin.mcp.sugu-kuru.co.jp/mcp"` を指定
- **Goose**: `examples/goose-config.yaml` を `~/.config/goose/config.yaml` に追記（`type: streamable_http`）

---

## 3. v1.4.0 の主要ツールと日本の表記揺れ対策

全 7 ツールの中でも、実務で最もよく使われるのが次の 2 つです。

### `verify_counterparty`（1 ショット取引先突合）
請求書や契約書 1 件分の **社名・住所・13 桁の法人番号・T+13 桁のインボイス登録番号・取引基準日（`reference_date`）** をまとめて渡し、1 回のツール呼び出しで突合結果を返します。

- **旧字体 75 字種・前株/後株・全銀協半角カナ（`ｶ)ｽｸﾞｸﾙ` 等）・漢数字の街区符号** を決定論的に正規化
- 合併で閉鎖された法人の場合は **承継先法人（`successor_corporate_number`）** まで自動追跡
- インボイス登録番号は **取引基準日時点の複数登録期間履歴** と突合し、事実関係を構造化表示

### `enrich_corporate_batch`（法人マスタ 20 社一括名寄せ）
展示会リストや CRM の取引先リスト（最大 20 社）をまとめて渡し、正式商号・13 桁法人番号・本店所在地を一括補完します。UI カード上では **1 クリックで TSV 出力** でき、そのまま Excel や Google スプレッドシートに貼り付けられます。

※ 個人情報保護方針（後述）により、一括名寄せは**法人番号公表データ（法人のみ）限定**とし、インボイス T 番号の一括照会は提供していません。

---

## 4. MCP Apps 実装の勘所（エンジニア向け）

「実務でそのまま出せる品質」を担保するため、プロトコルとセキュリティ周りも作り込んでいます。

### 1) 単一バンドル + ビルド時 SHA-256 CSP ハッシュ注入
`vite-plugin-singlefile` で UI を 1 枚の HTML（`dist/ui/mcp-app.html`）にバンドルし、`scripts/compute-csp-hashes.ts` で `<style>` と `<script>` の SHA-256 ハッシュをビルド時に計算して `<meta http-equiv="Content-Security-Policy">` へ埋め込んでいます。iframe 内からの外部ネットワーク通信は完全に遮断しています。

### 2) UI 非対応環境へのヘッドレスフォールバック
CLI や自動化エージェントなど `ui://` を描画できないクライアントでも破綻しないよう、全ツールが `content`（テキスト要約）と `structuredContent`（構造化 JSON）を返却します（統合テストで自動検証済み）。

### 3) Zod `.strict()` と静的ツール定義・プロンプトインジェクション対策
- 全ツールの入力スキーマに `.strict()`（`additionalProperties: false`）を適用
- `listChanged: false` かつツール説明文は静的定数のみ（ランタイム改変なし）
- 入力クエリ（社名・法人番号・T 番号）はアプリログに記録しない

### 4) 個人事業者保護・利用規約・税理士法への配慮
- 適格請求書発行事業者のうち **個人事業者** については、氏名・屋号・所在地・国内外区分を DB に保持せず、レスポンスにも返却しません（`verify_counterparty` の入力エコーも `null` にマスク）
- インボイス T 番号は **1 件完全一致のみ**（連番総当たり・一覧作成は不可）
- 全レスポンスにデータ基準日（`data_as_of`）と国税庁利用規約に基づく出典文言（`attribution`）、および公表事実確認専用である旨の注記を同梱

---

## 5. 10 秒デモ動画（GIF）撮影ストーリーボード

Zenn・Qiita・note や SNS・ディレクトリ掲載時に最も伝わる「10 秒ウォークスルー GIF」の構成案です。Claude（Custom Connector 接続済み）または ChatGPT（公開プラグイン）のライトモードで撮影します。

| 時間 | 画面・操作 | 見せたいポイント（キャプション） |
| --- | --- | --- |
| **0:00 - 0:02** | チャット欄に次を貼り付けて送信：<br>「請求書の『(株)スグクル / 鹿児島県霧島市国分中央1-2-32 / T9340001026142』を 2026-10-01 基準で一括突合して」 | API キー設定ゼロ・即実行できる手軽さ |
| **0:02 - 0:05** | `verify_counterparty` が完了し、`ui://corporate-card/mcp-app.html` がチャット内に描画される | テキスト羅列ではなく、一致/差異が一目で分かる監査カード UI |
| **0:05 - 0:08** | カード内の「基準日再確認」または詳細展開をクリックし、続けて「TSV コピー」ボタンをクリック | インタラクティブな UI 操作と、そのままスプレッドシートへ貼れる実務導線 |
| **0:08 - 0:10** | 続けて `3010001200818`（ヤフー株式会社）のカードを表示し、合併承継先（ＬＩＮＥヤフー株式会社）へのリンクをクリック | 合併による閉鎖・承継先追跡まで 1 クリックで完結 |

### 撮影時のチェックポイント
- 個人事業者や実在の非公開取引先データは使わず、公開事例（`スグクル株式会社 9340001026142 / T9340001026142`、合併事例 `3010001200818`）のみを使用する
- カード下部の `data_as_of` と出典表記がフレーム内に収まるようウィンドウ幅を調整する（横幅 1200px〜1400px 推奨）
- 出力は MP4 と 10〜15fps の軽量 GIF（横幅 960px〜1200px）の両方で書き出す

---

## リンク

- GitHub: https://github.com/SUGUKURU-CO-LTD/mcp-houjin-bangou
- 製品紹介・利用規約・プライバシーポリシー: https://sugu-kuru.co.jp/mcp/houjin
- Official MCP Registry: `jp.co.sugu-kuru/mcp-houjin-bangou`
- npm: `@sugukuru/mcp-houjin-bangou`
