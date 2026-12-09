# Claude Directory 二系統（MCP Connector ＋ Plugin Bundle）提出・審査承認プレイブック（v1.4.0+ 対応版）

本書は、Anthropic Developer Portal（`https://claude.ai/directory/manage`）から **Claude Directory（`claude.ai/directory` — Chat / Cowork / Desktop / Mobile / Claude Code 共通カタログ）** へ最短で審査承認・掲載（`Published`）を獲得するための確定コピーおよびオペレーター向け手順書です。

> [!IMPORTANT]
> **Anthropic 公式仕様（2026 年現行）：必ず「2 系統」とも同一組織から提出・ペアリングします**
> 公式ドキュメント（`https://claude.com/docs/directory/publish`）に基づき、自社ホストのリモート MCP サーバーを持つプロダクトは以下の **2 件を両方とも同一 Claude Organization Owner アカウントから提出** します：
> 1. **Track 1 — `MCP connector`**: リモート MCP エンドポイント `https://houjin.mcp.sugu-kuru.co.jp/mcp` の単体コネクタ登録（ヘルス＆ツール別利用統計ダッシュボード、Suggested Connectors 推薦枠の対象）。
> 2. **Track 2 — `Plugin bundle`**: GitHub リポジトリ `SUGUKURU-CO-LTD/mcp-houjin-bangou` 内の専用プラグインフォルダ **`plugins/houjin-bangou`** の提出（4 種の業務スキル＋`kyb-auditor` サブエージェント＋同一 URL `.mcp.json` を同梱し、Claude Code / Cowork / claude.ai 全環境にアカウント同期配信）。
> - 両方が同一 URL（`https://houjin.mcp.sugu-kuru.co.jp/mcp`）を参照しているため、両方導入したユーザーでもツールが重複せず 1 セットとして統合・ペアリングされます。

> [!IMPORTANT]
> **コード識別子・URL スラッグ不変ルール（R1 制約）**
> - Connector URL スラッグ: `japan-corporate-number-invoice-check`（変更不可）
> - プロトコル識別子: `server.json`（`jp.co.sugu-kuru/mcp-houjin-bangou` / `Japan Corporate Number & Invoice Check`）、`.well-known/mcp.json`、`src/config/product.ts`、`src/mcp.ts`、`plugin.json`（`houjin-bangou`）、`plugins/houjin-bangou/.claude-plugin/plugin.json`（`houjin-bangou`）は変更しません。
> - `corp1/src/content/mcpCatalog.ts` の `claudeDirectoryListed: false` は、Anthropic による審査承認および **`Published`（公開完了）** 確認まで `false` のまま維持します。

---

## 0. 審査停滞・差し戻し（`Changes requested` / `Needs changes`）を防ぐ 6 つの最重要チェックポイント

Claude Directory で「なかなかリスティング・承認されない」主な原因と、本リポジトリでの対策状況は以下のとおりです。提出・更新前に必ず確認してください。

1. **`Approved`（承認済）のまま `Publish` ボタンを押していないケース（最頻出）**:
   - Developer Portal（`https://claude.ai/directory/manage`）のステータスが **`Approved`** になっても、**自動的にディレクトリへ公開（`Published`）はされません**。
   - Owner が対象コネクタ／プラグインの詳細ページを開き、手動で **`Publish`** ボタンを押すことで初めて `Published` になります（※ `Publish` を押す前にフォームを編集して保存すると `Draft` に戻り再審査になるため、編集せず `Publish` を押してください）。
2. **Cloud Run コールドスタートによる初回ハンドシェイク 10 秒タイムアウト**:
   - アイドル後にインスタンスが `0` に縮小していると、Anthropic 自動スキャナや審査員の初回接続時に Cloud Run 起動＋Cloud SQL ソケット確立で 10 秒を超え接続失敗（`Couldn't reach the MCP server`）となる場合があります。
   - **対策済**: `infra/terraform/variables.tf` / `main.tf` で `min_instances = 1` および `startup_cpu_boost = true` を設定済みです。本番 Cloud Run に適用されていることを確認してください。
3. **MCP Apps の `Origin` ヘッダー（`*.claudemcpcontent.com`）とインライン App Icon**:
   - Claude Web / Desktop / iOS の MCP Apps サンドボックスは `https://{hash}.claudemcpcontent.com` オリジンを使用し、また `serverInfo.icons` は `https:` URL をフェッチせず先頭の `data:image/png;base64,...`（64〜128px・10KB 未満）のみを描画します。
   - **対策済**: `src/lib/http-security.ts` で `https://*.claudemcpcontent.com` サブドメインワイルドカードに対応し、`src/config/product.ts` / `src/mcp.ts` で 64x64 インライン PNG アイコン（4.8KB）を先頭配信しています。本番 Cloud Run の `ALLOWED_ORIGINS` に `https://claude.ai,https://claude.com,https://*.claudemcpcontent.com,https://chatgpt.com,https://platform.openai.com` を設定してください。
4. **MCP Apps カルーセル用スクリーンショットの切り抜き規約違反（差し戻し頻出）**:
   - Anthropic 公式仕様（`claude.com/docs/connectors/building/submission`）では、MCP App のスクリーンショットは以下の厳格条件が必須です：
     - **形式・サイズ**: **PNG 形式、横幅 1000px 以上、3〜5 枚**（GIF・動画不可）
     - **切り抜き範囲**: **アプリのレスポンス（UI カード部分）のみを切り抜くこと。ユーザーの入力プロンプト吹き出しを画像内に含めてはならない**（プロンプト文はポータルの **Paired prompt** 欄に別テキストとして入力します）。
5. **Allowed Link URIs に第三者ドメイン（`nta.go.jp` 等）を入れてしまうケース**:
   - ポータルの `Allowed link URIs` には **提出組織（スグクル株式会社）が所有するドメイン（例: `https://sugu-kuru.co.jp`）のみ** 記載可能です。国税庁（`https://www.houjin-bangou.nta.go.jp` 等）の第三者ドメインを入力すると審査で削除・指摘対象となるため、自社ドメイン以外は絶対に入力しないでください（空欄でも外部リンク確認モーダルが出るだけで正常動作します）。
6. **Plugin Bundle でリポジトリルートを指定してしまうケース**:
   - リポジトリルートにはサーバービルド用の `package.json` / `pnpm-lock.yaml` 等があるため、ルートを Plugin Bundle として指定するとロックファイル検査等で `Held for a reviewer`（審査保留）になります。
   - **対策済**: 審査基準（単一ラテン文字体系の `displayName` / `author.name`、256KiB 未満、ロックファイル・未固定 `npx` なし、README 40 語以上＋LICENSE 同梱）を 100% 満たす専用フォルダ **`plugins/houjin-bangou`** を分離構築済みです。必ず **Plugin path に `plugins/houjin-bangou` を指定** してください。

---

## 1. Track 1: MCP Connector 登録用コピー＆手順（`claude.ai/directory/manage`）

### 1.1 Display Name（表示名：上限 100 文字）

```text
法人・取引先・インボイス照会
```

- **実測文字数**: **14 文字**（一覧カードの先頭視覚省略閾値内に収まる日本語メイン表記。URL スラッグ `japan-corporate-number-invoice-check` は変更しない）

### 1.2 One-liner / Short Description（一言説明：上限 200 文字）

```text
会社名や法人番号から正式商号・所在地・閉鎖や合併承継を即照会し、請求書のインボイス登録番号(T番号)が取引日に有効かも確認（認証不要）。Look up Japanese companies, 13-digit corporate numbers, merger lineage & JCT invoice T-numbers on a given date via NTA data.
```

- **実測文字数**: **192 文字**（単一行、LF = CRLF = 192 文字 `<= 200`）

### 1.3 Full Description（詳細説明：上限 2,000 文字）

※ ブラウザの `<textarea>` は改行を CRLF（`\r\n`, 2 文字）としてカウントする場合があるため、LF / CRLF 双方で `<= 2,000` 文字を満たすよう調整済みです。

```text
法人・取引先・インボイス照会 (Japan Corporate Number & Invoice Check)

日本の会社名（日本語・英語表記・全銀協半角カナ）や13桁の法人番号から正式商号・所在地・指定年月日・直近異動・合併承継先を調べ、インボイス登録番号（T＋13桁）の取引日有効性や複数登録期間、法人の国内外区分を即確認できます。認証不要で、滑らかな遷移の対話型UIからTSVコピーや補足ヘルプ・期間履歴の展開、基準日再確認が行えます。

■ 主な利用シーン
・経理・購買：銀行振込カナ（ｶ)ｽｸﾞｸﾙ等）からの社名消込、請求書T番号の取引日有効性・登録期間・国内外区分確認
・法務・与信（KYB）：法人実在、指定年月日・直近変更区分、閉鎖事由や合併承継先の確認
・営業・情シス（CRM）：旧字体75字種・前後株・全半角・英語商号の表記揺れを正規化し取引先マスタを整備
・海外・英文取引：英語商号・英語所在地での逆引きや、法人の国内外区分（特定国外事業者等）の確認

■ 主な機能（7ツール・4プロンプト・2UIカード）
・1ショット取引先突合（verify_counterparty）：社名・住所・法人番号・T番号・取引基準日を一括判定し稟議用TSVコピーを出力
・法人マスタ一括名寄せ（enrich_corporate_batch）：最大20社の法人番号・正式商号・所在地を一括補完＆1クリックTSV出力（T番号一括照会は不可）
・社名検索／法人番号照会：日本語・英語・フリガナ横断検索、指定日／直近異動・閉鎖・合併承継先を取得
・インボイス確認：T＋13桁の基準日有効性、複数登録期間履歴、法人向け国内外区分を確認
・チェックデジット検証／会社名正規化（全銀カナ展開対応・外部通信なし）

■ 質問例
・「請求書の『(株)スグクル / 鹿児島県霧島市国分中央1-2-32 / T9340001026142』を2026-10-01基準で一括突合して」
・「取引先リスト10社の正式商号・法人番号・本店所在地を一括で名寄せして」
・「3010001200818 の直近状態と合併承継先を調べて」

■ ご注意・プライバシー（提供：スグクル株式会社）
・国税庁公表全件データを月1回更新（非公式アプリ）。data_as_ofと出典を表示。
・入力語・番号はアプリログ非記録。個人事業者の氏名・屋号・所在地・国内外区分は保持・返却せず、T番号は1件完全一致のみ（一括照会不可）。
・公表事実の確認専用であり、仕入税額控除等の税務判断は行いません。

---

[English] Verify Japanese counterparties in 1 shot (name, address, 13-digit Corporate Number, JCT T-number & reference_date), enrich up to 20 corporations in batch (Corporate Number data only), or search 5.73M+ entities by JP/EN/Zengin kana—no auth required.

Capabilities (7 Tools, 4 Prompts, 2 MCP Apps UI Views):
• verify_counterparty: 1-shot audit of name/address/number/T-number/date, merger lineage & TSV copy
• enrich_corporate_batch: 20-company batch master enrichment & 1-click TSV export (no bulk T-numbers)
• Search/lookup JP/EN corporate records & single JCT T-number timelines

Privacy (SUGUKURU CO., LTD., independent of NTA): Monthly NTA bulk data with data_as_of; zero query logging; sole-proprietor PII never stored/output; factual data only (no tax advice).
```

### 1.4 MCP Apps カルーセル画像（3〜5枚・横幅 1000px 以上 PNG・プロンプト吹き出し除外）と Paired Prompts

各スクリーンショットは **アプリの UI カード領域のみ（プロンプト文を含めない）** を横幅 `1000px` 以上の PNG で切り抜き、ポータルの各画像に対応する **Paired prompt** 欄へ以下のテキストを個別に貼り付けます：

| # | 画像ファイル（アプリ応答のみ切り抜き・`>= 1000px` PNG） | ポータルに入力する Paired Prompt（別欄テキスト） |
|---|---|---|
| **1** | `counterparty-audit-card.png`（`verify_counterparty` 突合カード） | `請求書の「(株)スグクル / 鹿児島県霧島市国分中央1-2-32 / T9340001026142」を 2026-10-01 基準で一括突合して` |
| **2** | `corporate-card-active.png`（`lookup_corporate_by_number` 法人詳細カード） | `法人番号 9340001026142 の法人基本情報と本店所在地を照会して` |
| **3** | `corporate-card-closed.png`（合併閉鎖法人 → 承継先ドリルダウンカード） | `法人番号 3010001200818 の現在の登記状態と合併承継先法人を調べて` |
| **4** | `invoice-issuer-card.png`（`lookup_invoice_issuer` 基準日判定カード） | `適格請求書発行事業者番号 T9340001026142 が 2026-10-01 時点で有効な登録期間内か確認して` |
| **5** | `search-results-table.png`（`enrich_corporate_batch` / `search_corporate_by_name` 一覧表） | `鹿児島県の「スグクル」を含む法人を検索して一覧表示して` |

### 1.5 ポータル各ステップの設定値チェック表（MCP Connector）

- **Step 1 (Connection)**: `https://houjin.mcp.sugu-kuru.co.jp/mcp`（単一固定 URL。`Users connect to different URLs` はオフ）
- **Step 2 (Tools)**: 全 7 ツールすべてが `Read-only`（`title` あり・`readOnlyHint: true`）として自動同期され、警告フラグが `0` 件であることを確認。
- **Step 3 (Listing)**:
  - Documentation URL: `https://sugu-kuru.co.jp/mcp/houjin`
  - Privacy Policy URL: `https://sugu-kuru.co.jp/mcp/houjin/privacy`
  - Support Contact: `info@sugu-kuru.co.jp`
  - Allowed Link URIs: 空欄または `https://sugu-kuru.co.jp` のみ（※ `nta.go.jp` 等の第三者ドメインは入力禁止）
- **Step 6 (Authentication)**: **No authentication required**（公開データ読み取り専用）
- **Step 7 (Data handling)**: 自社インフラ（Google Cloud SQL / Cloud Run）上で国税庁の公開バルク CSV（公共データ利用規約 第 1.0 版）をホストして配信する自社 API であり、PHI（医療情報）およびスポンサー広告コンテンツは一切含まない旨を選択。
- **Step 8–10**: Custom Connector および MCP Inspector で全 7 ツール実機テスト済みをチェックし、7 項目のコンプライアンス同意にチェックして提出。

---

## 2. Track 2: Plugin Bundle 提出手順（Claude Code / Cowork / claude.ai 統合配信）

1. Claude Organization **Owner** アカウントで `https://claude.ai/directory/manage` にアクセスし、GitHub アカウント（`SUGUKURU-CO-LTD/mcp-houjin-bangou` に push 権限のあるアカウント）を接続する。
2. **Submit new** → **Plugin bundle** を選択する。
3. **Source** ステップで以下を入力する：
   - **Repository**: `SUGUKURU-CO-LTD/mcp-houjin-bangou`
   - **Plugin path**: `plugins/houjin-bangou` （**必須：リポジトリルートではなく必ずこのサブフォルダを指定**）
   - **Branch or tag**: 空欄（デフォルトブランチ `main` を追跡）
4. **Validate** ボタンをクリックし、`Blocking` および `Policy hold` が **0 件** でパスすることを確認する。
5. **Listing details** で `plugins/houjin-bangou/.claude-plugin/plugin.json`（`displayName: "Japan Corporate Number & Invoice Check"`、アイコン、Privacy/Terms/Docs/Support URL）と `plugins/houjin-bangou/README.md` が正しく読み込まれていることを確認する。
6. **Data handling** ステップの回答：
   - *Does the plugin read or store personal data?* → **No**（法人公表データおよび T 番号の登録日付事実のみ。個人事業者の氏名・屋号・住所は DB 非保持・非返却、クエリログ非記録）
   - *Does it send data to services other than its declared connectors?* → **No**（`.mcp.json` で宣言した `https://houjin.mcp.sugu-kuru.co.jp/mcp` のみ）
   - *Retention*: アプリログに入力クエリは記録せず、インフラ標準ログは 30 日で自動削除（プライバシーポリシー第 8 条準拠）
   - *Intended for people under 18?* → **No**
7. **Compliance** で連絡先 `info@sugu-kuru.co.jp` と 4 項目の同意をチェックし、**GitHub push webhook**（および `Auto-publish passing versions`）を有効にして **Submit for review** を押す。
8. 提出完了後、同一組織から提出済みの Track 1（MCP Connector `japan-corporate-number-invoice-check`）とペアリングし、審査通過（`Approved`）後に必ず **`Publish`** ボタンを押して公開（`Published`）を完了させる。

---

## 3. 審査停滞時のエスカレーション窓口と組織 Verified 申請

1. **ステータスの確認（`https://claude.ai/directory/manage`）**:
   - `Approved` で止まっている場合 → 画面上の **`Publish`** ボタンを押すだけで即時またはレビュアー最終反映で公開されます。
   - `Changes requested` / `Needs changes` の場合 → カード上の **`View feedback`** を開いて指摘事項を確認し、修正後に再提出（Plugin Bundle は `main` へマージ後に **`Check for new commits`**）を押します。
   - `In review` / `Scanning` のまま長期停滞（2 週間以上目安）している場合：
     - **MCP Connector 専用窓口**: `mcp-review@anthropic.com` 宛に英語で連絡（記載事項：Listing Name `法人・取引先・インボイス照会` / Slug `japan-corporate-number-invoice-check`、Endpoint `https://houjin.mcp.sugu-kuru.co.jp/mcp`、Submitting Organization `SUGUKURU CO., LTD.`、現在のポータル表示ステータス）。
     - **Plugin Bundle 専用窓口**: ポータル内の対象プラグインメニュー → **Get help / Contact Anthropic**（または `directory@anthropic.com`）。
2. **Organization Verified バッジの申請**:
   - `https://claude.ai/directory/manage` の **Submissions** ページ → **Help and appeals** → **Request verified** から、ドメイン `sugu-kuru.co.jp` 所有証明を添えて組織 Verified ステータスを申請できます（承認されると MCP Apps の Artifacts ページ表示等の Verified 限定機能も解放されます）。

---

## 4. コンプライアンス自己点検

- **禁止表現の非含有**:
  - `国税庁公式` / `公的証明` / `公定証明` / `商業登記簿` を含みません。
  - 仕入税額控除の可否等の税務相談・税務判断（税理士法第 2 条）に該当する表現を含みません。
- **個人事業者保護（R5）**:
  - 適格請求書発行事業者の国内外区分（`country`）は法人等（`kind === '2'`）のみを対象とし、個人事業者（`kind === '1'`）の氏名・屋号・所在地・国内外区分を保持・出力しないことを明記しています。
