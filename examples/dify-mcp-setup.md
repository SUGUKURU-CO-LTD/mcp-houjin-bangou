# Dify 連携・Dify Marketplace 公開ガイド (`houjin-bangou`)

Dify Studio のネイティブ MCP 連携（Streamable HTTP）を使って、認証不要で日本の法人番号・インボイス確認アシスタントを構築し、そのまま **Dify Marketplace** へ公開するための設定ガイドです。

---

## 1. Dify Studio 側の MCP サーバー接続設定

Dify の **Tools → MCP**（または Agent / Chatflow 内の MCP ツール追加画面）で以下を設定します。

- **Server URL**: `https://houjin.mcp.sugu-kuru.co.jp/mcp`
- **Transport**: Streamable HTTP
- **Authentication**: なし（認証不要）
- **Server Identifier**: `houjin-bangou`

### 利用可能な 7 ツール
- `verify_counterparty`: 社名・住所・13 桁法人番号・`T`+13 桁インボイス番号・取引基準日を 1 ショット突合
- `enrich_corporate_batch`: 最大 20 社の法人マスタ一括名寄せ（法人のみ。T 番号の一括照会は不可）
- `lookup_corporate_by_number`: 13 桁法人番号から正式商号・所在地・閉鎖/承継先法人を取得
- `search_corporate_by_name`: 商号・都道府県コードから法人を検索
- `lookup_invoice_issuer`: `T`+13 桁登録番号の登録状態・複数登録期間・基準日有効性を照会
- `normalize_company_name`: 旧字体 75 字種・前後株・全銀カナ・英語表記等の会社名正規化
- `validate_corporate_number`: 13 桁法人番号のチェックデジットをローカル検証

---

## 2. 推奨システムプロンプト（Agent / Chatflow 用）

```text
あなたは日本の取引先確認（KYB）・請求書インボイス確認を支援するアシスタントです。
利用可能な MCP ツール（houjin-bangou）のみを根拠として回答してください。

必ず守るルール:
1. 請求書や取引先1件の総合確認には verify_counterparty を優先して使用する。
2. 法人リスト（最大20社）の名寄せには enrich_corporate_batch を使用する（T番号の一括照会は行わない）。
3. 回答にはツールが返却した data_as_of（データ基準日）と attribution（出典表記）をそのまま併記する。
4. 仕入税額控除の可否や経過措置などの税務判断は一切行わず、公表データ上の登録事実のみを提示し、個別判断は税理士または所轄税務署へ確認するよう案内する。
5. 個人事業者の氏名・屋号・所在地は保護のためツールから返却されない（null）仕様をそのまま説明する。
6. 未確認の項目や status: "not_found" を「未登録確定」と断定しない（月次更新のため月途中の新規登録等は未反映の可能性がある）。
```

---

## 3. Dify Marketplace 公開用コピー（Publish → Publish to Marketplace）

### 日本語
- **App Name**: `法人番号・インボイス照会アシスタント (mcp-houjin-bangou)`
- **Tagline**: `国税庁公表データをもとに日本の法人番号・インボイス登録番号（T番号）を認証不要で即突合する取引先確認AI`
- **Description**:
  ```text
  日本の会社名・13桁の法人番号・適格請求書発行事業者登録番号（T+13桁）を、国税庁の公表ダウンロードデータ（月次更新）にもとづいて照会・突合するワークフロー／エージェントテンプレートです（提供：スグクル株式会社、非公式MCPサービス）。

  ■ 主な用途
  ・請求書1件の総合突合（社名・住所・法人番号・T番号・取引基準日の事実確認）
  ・最大20社の法人マスタ一括名寄せ（旧字体・前後株・全銀半角カナの表記揺れ補正）
  ・合併による閉鎖法人の承継先法人確認

  ※ 本テンプレートは公表データ上の事実確認専用であり、仕入税額控除等の税務判断は行いません。回答には常にデータ基準日（data_as_of）と出典を表示し、個人事業者の氏名・屋号・所在地は保持・出力しません。
  ```

### English
- **App Name**: `Japan Corporate & Invoice Check (mcp-houjin-bangou)`
- **Tagline**: `Zero-auth Japanese Corporate Number & JCT Invoice (T-number) counterparty verification powered by NTA public data`
- **Description**:
  ```text
  An AI workflow & agent template connecting Dify to the zero-auth hosted MCP server (https://houjin.mcp.sugu-kuru.co.jp/mcp) for Japanese Corporate Number (13-digit 法人番号) and Qualified Invoice Issuer (T+13-digit) factual lookups using monthly National Tax Agency of Japan public bulk downloads (independent service by SUGUKURU CO., LTD.).

  Key Capabilities:
  - 1-shot counterparty verification (`verify_counterparty`) across name, address, corporate number, T-number, and reference_date (with merger lineage tracking).
  - Batch corporate master enrichment (`enrich_corporate_batch`) for up to 20 corporations (corporate data only; no bulk T-number lookups).
  - Deterministic normalization across 75 old/new kanji variants, prefix/suffix entity forms, Zengin half-width kana, and English company names.

  Compliance: Factual verification only (no tax advice); sole-proprietor PII is never stored or returned; always preserves data_as_of and NTA attribution.
  ```
