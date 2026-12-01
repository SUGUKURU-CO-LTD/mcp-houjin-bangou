# Claude Connectors Directory 提出用コピー（Phase 1 / 2026-12 更新版）

本書は、Claude Connectors Directory 管理画面（`https://claude.ai/directory/manage/japan-corporate-number-invoice-check/edit`）に登録する表示名・一言説明・詳細説明のコピー確定稿およびオペレーター向け更新手順書です。

> [!IMPORTANT]
> **コード識別子・URL スラッグは変更しません（R1 制約）**
> - URL スラッグ: `japan-corporate-number-invoice-check`（変更不可）
> - プロトコル識別子: `server.json`（`jp.co.sugu-kuru/mcp-houjin-bangou` / `Japan Corporate Number & Invoice Check`）、`.well-known/mcp.json`、`src/config/product.ts`、`src/mcp.ts`、`plugin.json`（`houjin-bangou`）は一切変更しません。
> - `corp1/src/content/mcpCatalog.ts` の `claudeDirectoryListed: false` は、Anthropic による審査承認・掲載完了まで `false` のまま維持します。

---

## 1. ディレクトリ登録用コピー（コピペ確定稿）

### 1.1 Display Name（表示名：案1）

```text
法人・取引先・インボイス照会
```

- **実測文字数**: **14 文字**（先頭 12〜15 文字の視覚省略閾値内に収まる日本語メイン表記）

### 1.2 Short Description（一言説明：パターン A / 上限 200 文字）

```text
会社名や法人番号から正式商号・所在地・閉鎖や合併承継を即照会し、請求書のインボイス登録番号(T番号)が取引日に有効かも確認（認証不要）。Look up Japanese companies, 13-digit corporate numbers, merger lineage & JCT invoice T-numbers on a given date via NTA data.
```

- **実測文字数**: **192 文字**（単一行、LF = CRLF = 192 文字 `<= 200`）

### 1.3 Full Description（詳細説明：上限 2,000 文字）

※ ブラウザの `<textarea>` は改行を CRLF（`\r\n`, 2 文字）としてカウントする場合があるため、LF / CRLF 双方で `<= 2,000` 文字（目標 `<= 1,960` CRLF 文字）を満たすよう調整済みです。

```text
法人・取引先・インボイス照会 (Japan Corporate Number & Invoice Check)

日本の会社名（日本語・英語表記・全銀協半角カナ）や13桁の法人番号から正式商号・所在地・指定年月日・直近異動・合併承継先を調べ、インボイス登録番号（T＋13桁）の取引日有効性や複数登録期間、法人の国内外区分を即確認できます。認証不要で、滑らかな遷移の対話型UIからTSVコピーや補足ヘルプ・期間履歴の展開、基準日再確認が行えます。

■ 主な利用シーン
・経理・購買：銀行振込カナ（ｶ)ｽｸﾞｸﾙ等）からの社名消込、請求書T番号の取引日有効性・登録期間・国内外区分確認
・法務・与信（KYB）：法人実在、指定年月日・直近変更区分、閉鎖事由や合併承継先の確認
・営業・情シス（CRM）：旧字体75字種・前後株・全半角・英語商号の表記揺れを正規化し取引先マスタを整備
・海外・英文取引：英語商号・英語所在地での逆引きや、法人の国内外区分（特定国外事業者等）の確認

■ 主な機能（5ツール・4プロンプト・2UIカード）
・社名検索：日本語／英語商号／フリガナ横断検索、都道府県絞り込み、2段階ランキング
・法人番号照会：基本情報・英語表記・指定日／直近異動・閉鎖・承継先を取得
・インボイス確認：T＋13桁の基準日有効性、複数登録期間履歴（展開表示）、法人向け国内外区分を確認
・チェックデジット検証／会社名正規化（全銀カナ展開対応・外部通信なし）

■ 質問例
・「ｶ)ｽｸﾞｸﾙの法人番号・正式所在地・インボイス登録期間を教えて」
・「T9340001026142 は 2026年10月1日時点で有効でしたか？」
・「3010001200818 の直近状態と合併承継先を調べて」

■ ご注意・プライバシー（提供：スグクル株式会社）
・国税庁公表全件データを月1回更新（非公式アプリ）。data_as_ofと出典を表示。
・入力語・番号はアプリログ非記録。個人事業者の氏名・屋号・所在地・国内外区分は保持・返却せず、T番号は1件完全一致のみ。
・公表事実の確認専用であり、仕入税額控除等の税務判断は行いません。

---

[English] Look up Japanese companies (5.73M+) by Japanese/English name, Zengin half-width kana, or 13-digit Corporate Number, inspect assignment/latest change dates & merger lineage, and verify JCT T-numbers across multiple registration periods & foreign business categories (corporations only)—no auth required.

Capabilities (5 Tools, 4 Prompts, 2 MCP Apps UI Views):
• Search by JP/EN name or Zengin kana with variant normalization & prefecture filter
• Retrieve official JP/EN name & address, assignment/change signals & merger successors
• Verify T-numbers on reference_date with timeline disclosure, popover help & smooth view transitions

Privacy (SUGUKURU CO., LTD., independent of NTA): Monthly NTA bulk data with data_as_of; zero query logging; sole-proprietor names/addresses/country never stored or output; single T-number lookup only; factual data only (no tax advice).
```

- **実測文字数（Node.js 検証結果）**:
  - **LF 改行時**: **1,801 文字**（`<= 2,000`）
  - **CRLF 改行時**: **1,836 文字**（`<= 2,000`、余裕 164 文字）

---

## 2. コンプライアンス自己点検

- **禁止表現の非含有**:
  - `国税庁公式` / `公的証明` / `公定証明` / `商業登記簿` を含みません。
  - 仕入税額控除の可否等の税務相談・税務判断（税理士法第 2 条）に該当する表現を含みません。
  - `corp1/scripts/site-checks/terms-config.mjs` の `PROHIBITED_PUBLIC_TERMS` および `PROHIBITED_PUBLIC_PATTERNS` に該当しないことを検証済みです。
- **個人事業者保護（R5）**:
  - 適格請求書発行事業者の国内外区分（`country`）は法人等（`kind === '2'`）のみを対象とし、個人事業者（`kind === '1'`）の氏名・屋号・所在地・国内外区分を保持・出力しないことを明記しています。

---

## 3. オペレーター手動更新手順（Claude Connectors Directory）

> [!NOTE]
> `https://claude.ai/directory/manage/japan-corporate-number-invoice-check/edit` の編集・保存には、Claude Team / Enterprise の **Organization Owner 権限による対話型ブラウザ認証** が必要です（自動化された CI やエージェントからは実行できません）。

### 事前確認（R2 プライバシーポリシー先行反映ゲート）

1. `corp1` リポジトリのプライバシーポリシー同期 PR（`https://sugu-kuru.co.jp/mcp/houjin/privacy` および英語版）が `main` にマージされ、本番反映されていることを確認する。
2. `mcp-houjin-bangou` の Phase 1 リリース（Cloud Run デプロイ・`0007` マイグレーション）が完了し、本番エンドポイント `https://houjin.mcp.sugu-kuru.co.jp/mcp` が正常応答することを確認する。

### 管理画面での貼り付け・保存手順

1. **Organization Owner** アカウントで Claude Web にログインし、管理画面を開く:
   - `https://claude.ai/directory/manage/japan-corporate-number-invoice-check/edit`
2. **Display Name** 欄にセクション `1.1` のテキスト（`法人・取引先・インボイス照会` / 14 文字）を貼り付ける（URL スラッグ `japan-corporate-number-invoice-check` は変更しない）。
3. **Short Description** 欄にセクション `1.2` のテキスト（192 文字）を貼り付ける。
4. **Full Description** 欄にセクション `1.3` のテキスト（LF 1,801 文字 / CRLF 1,836 文字）を貼り付け、フォーム上の文字数カウンタが上限（2,000 文字）以内であることを確認する。
5. 必要に応じて `docs/submission/screenshot-plan.md` に基づく最新スクリーンショットを添付し、内容を保存・提出する（公開済みコネクタの Display Name 変更は Anthropic 側の再審査対象となります）。
6. Anthropic から審査承認・掲載完了の通知を受け取るまで、`corp1/src/content/mcpCatalog.ts` の `claudeDirectoryListed: false` は **変更しない**。承認確認後に別 PR で `true` へ更新する。
