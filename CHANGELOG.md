# Changelog

All notable changes to this project will be documented in this file.
本プロジェクトの変更履歴。`Keep a Changelog` 形式、`Semantic Versioning` 準拠。

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- ChatGPT で照会のたびに「ファイルを実体化しますか？」の承認画面が出て、拒否すると照会が失敗する問題に対応。v1.5.0 で追加した A2UI 埋め込みリソース（`content[1]`）を既定で付けないようにした。A2UI 対応ホストでは環境変数 `A2UI_EMBEDDED_RESOURCE=true` で有効にできる。要約テキスト・`structuredContent`・MCP Apps UI は変更なし。

## [1.5.0] - 2026-12-09

### Added

- **Claude Code Plugin Marketplace & Anthropic Directory Plugin Bundle（`plugins/houjin-bangou/`）**:
  - `.claude-plugin/marketplace.json`、`plugins/houjin-bangou/.claude-plugin/plugin.json`（`network.hosts` 宣言付）、`.mcp.json`、4種の業務スキル（`verify-counterparty`, `check-invoice`, `enrich-companies`, `lookup-japan-corporate`）、読み取り専用 `kyb-auditor` サブエージェント（`disallowedTools` 制限付）、およびプロジェクトルート `CLAUDE.md` を追加（`claude plugin validate --strict --profile directory` 全項目クリア）。
- **オプトイン単一プロセス STDIO トランスポート（`--stdio` / `MCP_TRANSPORT=stdio`）**:
  - 既定のステートレス Streamable HTTP を維持したまま、ローカル CLI / `claude_desktop_config.json` / レジストリ検査環境向けに `--stdio` モードを追加（未設定時のオフラインツール起動、`stdin` EOF 検知による `pg.Pool` クリーン終了に対応）。
- **マルチチャネル発見性・MCP Apps 互換性の強化**:
  - Claude MCP Apps 向け 64×64 インライン PNG アイコン（`serverInfo.icons` 先頭 `data:image/png;base64`）、SEP-1649 `/.well-known/mcp/server-card.json`、Glama 所有権検証エンドポイント（`/.well-known/glama.json`, `/mcp/.well-known/glama.json`）、Official MCP Registry `2025-12-11` スキーマでの `stdio` パッケージ併記、`gemini-extension.json`、`smithery.yaml`、および Cloud Run `min_instances = 1` + `startup_cpu_boost` を追加。

### Security

- **RFC 6125 §6.4.3 準拠の単一ラベル・サブドメインワイルドカード Origin 検証**:
  - `src/lib/http-security.ts` にて `https://*.claudemcpcontent.com` 等の単一 DNS ラベルワイルドカードを許可しつつ、多段ネストサブドメイン（`https://evil.nested.claudemcpcontent.com`）や不正フォーマットを厳格に HTTP `403 Forbidden` で拒否。

## [1.4.0] - 2026-12-04

### Added

- **A2UI v1.0（Agent-to-User Interface）宣言的 UI ペイロードの標準サポート**:
  - 対話型照会ツール5種（`lookup_corporate_by_number`, `lookup_invoice_issuer`, `verify_counterparty`, `search_corporate_by_name`, `enrich_corporate_batch`）の成功応答に、既存の要約テキスト（`content[0]`）・構造化出力（`structuredContent`）・MCP Apps HTML UI（`ui://...`）との完全な後方互換性を維持したまま、A2UI v1.0 公式 Basic Catalog（`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`、標準18コンポーネントのみ使用）準拠の宣言的 UI ペイロード（`[createSurface, updateComponents, updateDataModel]`）を `content[1]`（`type: 'resource'`, `mimeType: 'application/a2ui+json'`, `uri: 'a2ui://houjin-bangou/<workflow>/<surfaceId>'`）として併設。
  - 本番 `dependencies` の追加ゼロで Zod 実行時検証・UAX #31 識別子検査・コンポーネント循環グラフ検査・JSON Pointer バインディング検証を実装し、万一の生成例外時も既存レスポンスへ安全にフォールバック。

### Security & Compliance

- **A2UI データモデルにおける個人事業者 PII 非保持・非露出の徹底**:
  - `lookup_invoice_issuer` および `verify_counterparty` の A2UI サーフェス／データモデルにおいても、個人事業者（`individual`）および人格区分不明（`unknown`）の氏名・屋号・所在地・国内外区分を一切含めず、PII 非ログ化を維持。
- **開発依存関係 `minimatch` の脆弱性対応（GHSA-cf2h-pxjq-68xw / GHSA-c859-jr93-m5j4 / GHSA-hqmv-qgp3-jx75）**:
  - ワークスペース `overrides` を `minimatch@11.0.10` へ更新し、`pnpm audit` 全深刻度で脆弱性ゼロを達成。

## [1.3.0] - 2026-12-03

### Added

- **単一取引先の1ショット総合突合ツール `verify_counterparty` ＋ 監査カード UI（`ui://corporate-card/mcp-app.html`）**:
  - 請求書・契約書記載の社名・所在地・法人番号（13桁）・インボイス登録番号（`T`+13桁）・取引基準日（`reference_date`）を1件受け取り、75字種旧字体・前後株・略称・全銀協カナ・登録英語商号、街区符号前の漢数字（`一丁目二番三十二号` 等）・郵便番号・住居表示変更フラグ（`hihyoji=1`）、法人の存続／閉鎖／承継先および合併消滅旧法人（`predecessor_corporation`）、基準日時点のインボイス登録有効性を決定論的に一括判定。
  - MCP Apps UI では差異ハイライト比較テーブル・稟議貼付用 TSV ワンクリックコピー・基準日変更再突合・法人基本カードへの相互遷移に対応。
- **法人マスタ限定バッチ名寄せツール `enrich_corporate_batch`（最大20社）＋ 一括結果 / TSV 出力 UI（`ui://search-results/mcp-app.html`）**:
  - 法人番号公表データ（法人のみ）に限定し、最大20社の社名（略称・旧字体・全銀カナ・英語商号対応）または13桁法人番号を一括照合（ホスト版 DB モードは Stage 1 B-tree `WHERE name IN (...)` 一括解決＋未解決分の Stage 2 トライグラム検索、ローカル Web-API モードは `/4/num` 10件チャンク＋`mode='2'` 部分一致・1 RPS レート制限・中断シグナル保護に対応）。
  - MCP Apps UI では判定ステータス別フィルタリングと Excel / ERP 貼付用 1クリック TSV エクスポートに対応。

### Security & Compliance

- **個人事業者 PII 保護・一括 T番号照会禁止の徹底**:
  - `verify_counterparty` において個人事業者（`kind === '1'`）または人格区分不明事業者の場合は法人検索・商号/住所比較を一切行わず出力の入力エコー（`input.name` / `input.address`）も `null` にマスクし、非法人番号形式の登録番号で法人格キーワードを含まない入力は外部 Web-API 送信および部分一致検索を抑止。
  - `enrich_corporate_batch` ではインボイス登録番号（`T`+13桁）の混入を個別 `invalid_input` として拒否し、全7ツールでクエリ入力値のアプリログ非記録を維持。

## [1.2.0] - 2026-12-02

### Added

- **登録英語商号・英語所在地（`en_name`, `en_address`）の出力および逆引き検索**:
  - `lookup_corporate_by_number` および `search_corporate_by_name`（`db` / `web-api` 両モード）に定款登録英語商号・英語所在地の出力と英語名逆引き検索（`db` モードは `en_name` 部分 GIN 索引 `0007_phase1_en_furigana_indexes.sql`、`web-api` モードは純ラテン入力時 `target='3'` 優先＋`target='1'` フォールバック）を追加。
- **法人ライフサイクル・異動シグナルの公開**:
  - `assignment_date`（法人番号指定年月日）、`change_date`（変更年月日）、`process_code` / `process_label`（処理区分）を `db` / `web-api` 両モードの構造化出力・要約テキスト・UI カードへ追加。
- **全銀協カナ（`ｶ)ｽｸﾞｸﾙ` 等）デコード正規化およびフリガナ横断検索**:
  - `src/domain/normalizer.ts` に全銀協法人格略語（`ｶ)`・`ﾕ)`・`ﾄﾞ)` 等）および半角カナ清音・小書き展開（`decodeZenginKana`）を追加し、`normalize_company_name` および `search_corporate_by_name`（`furigana` 索引横断＋`web-api` 後株フォールバックカーソル対応）へ統合。
- **適格請求書発行事業者の国内外区分（`country`・法人等限定）および複数登録期間（`periods`）出力**:
  - `lookup_invoice_issuer` に昇順の登録期間配列 `periods` と、人格区分が法人等（`kind === '2'`）の場合に限る国内外区分 `country`（`domestic` / `specified_foreign` / `other_foreign`）を追加（個人事業者 `kind === '1'` は多層ゲートにより常に `null`）。
- **MCP Apps UI（SEP-1865）の 2026 年標準インタラクション拡張**:
  - `toolinputpartial` ストリーミング中プレビュー強化、`updateModelContext` 同期拡張、ブラウザネイティブ View Transitions API（`prefers-reduced-motion` 対応・フォーカス復元付）、ネイティブ `popover="auto"` 補足ヘルプ（フォールバック付）、`<details>` 複数登録期間タイムライン、および拡張 TSV マスタ一括コピーを実装。

### Security & Compliance

- **プライバシーポリシー第 4 節の先行同期更新**:
  - `docs/policy/privacy-policy.md`（および英語版・公式サイト）に法人番号指定年月日・英語表記・法人限定の国内外区分を明記し、個人事業者の国内外区分を保持・出力しないことを明文化。
- **本番依存関係 `cross-spawn` の脆弱性対応（GHSA-ghv9-86vm-4v8m）**:
  - `@modelcontextprotocol/sdk` 経由の間接依存 `cross-spawn` を `>=7.1.0` へ更新し、`pnpm audit --prod --audit-level=high` 検出ゼロを維持。

## [1.1.4] - 2026-11-30

### Security

- **`Origin` ヘッダー検証の RFC 6454 厳格化（パス・クエリ・フラグメント・ユーザー情報偽装の拒否）**:
  - `src/lib/http-security.ts` の `normalizeOrigin` でパス・クエリ・フラグメント・ユーザー情報（`https://claude.ai/evil`、`https://attacker@claude.ai` 等）および空白を含む文字列を空文字として拒否し、`createOriginValidationMiddleware` および `src/server.ts` の `/mcp` CORS 検証では末尾スラッシュ付き `Origin` ヘッダーも含め厳格に HTTP `403 Forbidden` を返すよう修正（不正 Origin の `Access-Control-Allow-Origin` 反響を防止）。
- **Unicode Bidi 制御文字・不可視フィラー文字および `completion/complete` 入力のサニタイズ強化**:
  - `src/domain/normalizer.ts` の `sanitizeCompanyNameInput` / `normalizeCompanyName` にて Bidi 制御文字（`\u202E` RLO・`\u200E`・`\u200F`・`\u202A`〜`\u202E`・`\u2066`〜`\u2069`・`\u061C`）および不可視フィラー文字（`\u180E`・`\u2061`〜`\u2064`・`\u3164`・`\u115F`・`\u1160`・`\uFFA0`）を除去し、これらのみの入力を `INVALID_INPUT` として拒否。
  - `src/completion/handler.ts` に文字数上限（企業名 `200` 文字・リスト `2,000` 文字）および `sanitizeCompanyNameInput` 検証を適用。

### Fixed

- **`normalize_company_name` における法人種別単独入力の二重付与バグ修正**:
  - `src/tools/normalize-company-name.ts` にて `extracted_core_name` が空となる法人種別単独入力（`"株式会社"`・`"(株)"`・`"株式會社"`・`"合同会社"` 等）が `"株式会社株式会社"` や `"株式会社(株)"` に二重展開される不具合を修正し、正式法人格単体（例: `"株式会社"`）へ正しく正規化。
- **改行・タブを含む企業名入力の空白正規化**:
  - `src/domain/normalizer.ts` の `sanitizeCompanyNameInput` / `normalizeCompanyName` にて `\r`・`\n`・`\t`・`\u2028`・`\u2029` を単一の半角空白へ正規化し、複数行コピー由来の `"トヨタ\n自動車"` 等が `search_corporate_by_name` や `normalize_company_name` で正常にヒット・正規化されるよう修正。
- **MCP Apps UI 再描画時のコピー通知タイマー解放**:
  - `src/ui/views.ts` の `renderCurrentState` 先頭で `clearTimers()` を呼び出し、フィルタ切替や表示モード切替時にデタッチ済みコピーボタンの遅延タイマーが残存しないよう改善。

## [1.1.3] - 2026-11-30

### Security

- **制御文字・不可視文字入力の事前検証および `NtaClient` エラー応答からの `NTA_APPLICATION_ID` 秘匿**:
  - `src/domain/normalizer.ts` に `hasDisallowedControlChar` / `sanitizeCompanyNameInput` を追加し、`search_corporate_by_name`・`normalize_company_name`・`DbCorporateDataProvider.searchByName` の入口で C0/C1 制御文字（PostgreSQL UTF-8 例外の原因となる NUL バイト `\x00` 等）や空白・ゼロ幅文字（`\u200B`〜`\u200D` / `\u2060` / `\uFEFF` / `\u00AD`）・異体字セレクタ（`\uFE00`〜`\uFE0F` / IVS）のみの実質空文字入力を `INVALID_INPUT` として安全に拒否。
  - `src/api/nta-client.ts` の非 2xx HTTP エラー応答ボディに対して `redactSensitiveQuerySecrets(body, [config.applicationId])` を適用し、上流エラーメッセージに `NTA_APPLICATION_ID` が反響された場合の漏洩を防止。
- **IP レートリミッターのメモリ有界化と `/.well-known/openai-apps-challenge` のセキュリティヘッダ適用**:
  - `src/lib/http-security.ts` の `IpRateLimiter` にバケット数上限（`maxBuckets`、既定 `10,000`）と O(1) FIFO 退避および期限切れ掃除のスロットリング（`cleanupMinIntervalMs`）を導入し、分散 IP フラッド下でのメモリ枯渇を防止。
  - `src/server.ts` にて `/.well-known/openai-apps-challenge` ルートを `helmet()` 適用後へ移動してセキュリティヘッダと公開 CORS を両立させ、チャレンジトークンの前後空白トリム、`/mcp` CORS の `methods: ['POST', 'OPTIONS']` 明示、および `res.on('close')` での `transport.close()` / `mcpServer.close()` の安全なエラー握りつぶし（未処理 Rejection 防止）を実装。

### Fixed

- **MCP Apps UI クリップボード明示許可制・`execCommand` 完全廃止・非同期競合ガード強化（PR #159・PR #160 含む）**:
  - `src/ui/clipboard.ts` にてホスト capability `clipboardWrite` の `null` / `false` 明示拒否対応、ブラウザ Permissions Policy の明示許可（`isClipboardAllowedByPolicy`：`allowsFeature('clipboard-write') === true`）必須化、レガシー `document.execCommand('copy')` フォールバックの完全廃止、`executeCopyInteraction` への DOM 接続確認（`triggerButton.isConnected`）および `Document` 単位のシーケンス番号による連続クリック競合ガードを追加（併せて `.manual-copy-input` に最小タップターゲット高さを適用）。
  - `src/resources/ui-resources.ts` の `SHARED_UI_META` から外部ドメイン不要のため `_meta.ui.csp` キー自体を省略（配信 HTML 内の SHA-256 `<meta http-equiv="Content-Security-Policy">` および OpenAI 向け `openai/widgetCSP` は維持）。
  - `src/ui/views.ts` にて `requestDisplayMode` のシーケンス番号ガード（`onhostcontextchanged` / `onteardown` 時の無効化）、「戻る」／「前ページ」／ローディング表示時の進行中リクエスト中断（`abortInFlight`）とタイマー解除、`requestAnimationFrame`・`openLink` 完了時の `isConnected` 確認、インラインインボイス照会時の `currentState !== corpState` 陳腐化チェック、異常応答時の既定エラー ViewModel フォールバック、フォーカス復元セレクタの `try/catch` 保護、および非検索リトライ時の `pendingSearchContext` 初期化を実装。
- **DB Stage 2 タイムアウト時の `total_count` 整合性修正**:
  - `src/repository/corporate-repository.ts` にて、Stage 1 のみ返却し Stage 2 がタイムアウトした場合に残件不明であることを示すため `total_count: null` を返すよう修正。

### Added

- **MCP Apps UI ビューおよび回帰テストスイートの拡充**:
  - `tests/unit/ui-views.test.ts` を新設し、法人カード・インボイスカード・検索結果一覧・ページ送り・履歴ナビゲーション・表示モード切替・非同期競合パスを網羅的に検証。併せて `normalizer`・`corporate-repository`・`nta-client`・`http-security`・`openai-apps-challenge`・`ui-clipboard`・統合ツールの回帰テストを追加。

## [1.1.2] - 2026-11-30

### Fixed

- **Claude サンドボックス iframe でのクリップボード偽成功バグ修正＆インライン手動コピーパネル導入**:
  - `src/ui/clipboard.ts` および `src/ui/views.ts` にてホスト capability（`app.getHostCapabilities()?.sandbox?.permissions?.clipboardWrite`）およびブラウザ Permissions Policy（`document.permissionsPolicy?.allowsFeature?.('clipboard-write')`）を事前確認し、`navigator.clipboard.writeText()` が `NotAllowedError` / `SecurityError` 等で拒否された場合（またはホスト・ポリシーにより制限されている場合）に `document.execCommand('copy')` へフォールバックせず、「コピーしました」を偽表示しないよう修正。
  - 自動コピーが制限された環境では、CSP 安全な DOM API のみで構築されたアクセシブルなインライン手動コピーパネル（単一行番号は `<input type="text" readonly>`、マスタ登録用 TSV 等の複数行テキストは `<textarea readonly>`、事前全選択済み・日本語案内・`Escape` / 「閉じる」ボタン対応・WCAG AA コントラスト対応）を自動表示し、ユーザーが `Ctrl+C` / `⌘C` で確実にコピーできるよう改善。
- **MCP Apps UI リソースメタデータ `_meta.ui.csp` の空配列キー省略（Claude 外部コンテンツ警告対策）**:
  - `src/resources/ui-resources.ts` の `SHARED_UI_META.csp` を `{}` とし、`frameDomains: []` 等の明示的な空配列キーを省略（`@modelcontextprotocol/ext-apps` の `McpUiResourceCsp` 仕様に従い省略時は deny-all 既定を維持）。`'openai/widgetCSP'`（`{ connect_domains: [], resource_domains: [] }`）、`permissions: { clipboardWrite: {} }`、`prefersBorder: false`、および配信 HTML 内の air-gapped SHA-256 `<meta http-equiv="Content-Security-Policy">` は引き続き保持。
- **`OPTIONS /.well-known/openai-apps-challenge` の CORS プリフライト対応**:
  - `src/server.ts` にて `publicDiscoveryCors` をルート定義前に移動し、`app.options('/.well-known/openai-apps-challenge', publicDiscoveryCors)` を追加。`/health`・`/.well-known/mcp.json`・`/.well-known/ai-catalog.json` と一貫して `204` + `Access-Control-Allow-Origin: *` を返すよう修正。

### Changed

- **スクリーンショット・デモ撮影手順の補足**:
  - `docs/submission/screenshot-plan.md` に、全国に商号「スグクル」の登記中法人が 3 社存在すること（公開データ準拠の中立ランキング維持）を明記し、鹿児島本社（`9340001026142`）を対象とするデモ・撮影時は `鹿児島県`（`prefecture: "46"`）または法人番号 `9340001026142` を指定する手順を追記。

## [1.1.1] - 2026-11-30

### Added

- **OpenAI ChatGPT Apps 互換 UI リソースメタデータ**:
  - `src/resources/ui-resources.ts` の `registerAppResource` 登録情報および `resources/read` 応答（`contents[0]._meta`）に、従来の `_meta.ui` と併せて `'openai/widgetCSP'`（`{ connect_domains: [], resource_domains: [] }`）、`'openai/widgetPrefersBorder': false`、`'openai/widgetDescription'` を追加。
- **日英バイリンガル ツール説明文**:
  - 全 5 ツール（`lookup_corporate_by_number` / `search_corporate_by_name` / `lookup_invoice_issuer` / `validate_corporate_number` / `normalize_company_name`）の `description` に簡潔な英語 1 文要約を併記し、英語圏クライアントおよび Claude / OpenAI ディレクトリ審査での視認性・発見性を向上。

### Changed

- **573 万件規模データベースでの `search_corporate_by_name` Stage 2 クエリ最適化（PR #149）**:
  - ホスト版 PostgreSQL の 2 段階検索（Stage 2）において、多バリアント表記ゆれ検索時に `pg_trgm` / パターンインデックススキャンを安定して選択するようクエリプランを最適化し、Stage 1 完全一致優先順位を保持したまま応答速度を改善。
- **提出資料・ドキュメント最新化**:
  - `docs/submission/screenshot-plan.md` を現行 `v1.1` アーキテクチャ（単一バンドル `dist/ui/mcp-app.html`、`lookup_invoice_issuer` の UI カード対応、閉鎖→承継先法人シナリオ `3010001200818` ヤフー株式会社 → `4010401039979` ＬＩＮＥヤフー株式会社、Claude Custom Connector / `mcp-remote` 設定例、OpenAI Video Walkthrough ＆ 審査テストケース正常5・異常3）へ刷新。
- **依存関係およびリリースワークフローの最新化**:
  - Dependabot による開発依存パッケージ（`@typescript-eslint/parser` `8.72.2`、`prettier` `3.10.1`、`eslint` `10.15.0`、`vite` `8.3.8`）および GitHub Actions ワークフロー（`softprops/action-gh-release` `3.0.3` → `3.0.4`）を更新。

## [1.1.0] - 2026-11-21

### Added

- **フラッグシップ MCP Apps UI（`@modelcontextprotocol/ext-apps` v1.7）の拡張と相互ナビゲーション**:
  - `lookup_invoice_issuer` に `_meta.ui.resourceUri = "ui://corporate-card/mcp-app.html"`（`registerAppTool`, `visibility: ['model', 'app']`）を接続し、単体およびインラインのインボイス登録確認カード表示に対応。また照会3ツールすべてに ChatGPT 互換の `_meta['openai/outputTemplate']` を併記。
  - 法人基本情報カードに Excel / スプレッドシート / ERP へそのまま貼り付けられる**「マスタ登録用に一括コピー」**ボタンを追加し、「類似商号を検索」で主要法人格を自動除去してコア商号で検索するよう改善。
  - 法人基本情報カードからのワンクリック・インボイス照合、基準日（`reference_date`）ピッカーによる時点再確認、検索結果テーブル（`ui://search-results/mcp-app.html`）の状態フィルタピル（0件時リセット維持）・`next_cursor` 単体からの検索条件復元＆インタラクティブページ送り・履歴スタック「戻る」ナビゲーション・`updateModelContext` 同期を実装。
  - WCAG 2.2 AA ライト/ダーク両対応コントラスト（`color-scheme` 明示）、OS 文字サイズ拡大追従（`<meta name="text-scale" content="scale" />`・`rem`/`em` 化・`75vh` 廃止）、単一共通バンドル化によるパッケージサイズ約 `500 KB` 軽量化、および SHA-256 CSP ハッシュ厳格注入を整備。
- **経理・購買実務向けプロンプト `invoice-verification-check` の新設**:
  - 受領した請求書・領収書の `T`+13桁登録番号・取引年月日・発行元法人名から、基準日時点のインボイス登録事実と法人の存続・合併承継・社名一致を一括確認する第4の標準プロンプトを追加。
- **承継先法人番号（`successor_corporate_number`）の出力と UI ドリルダウン**:
  - 吸収合併等で閉鎖された法人を `lookup_corporate_by_number` で照会した際、公表データに承継先法人番号がある場合は `corporation.successor_corporate_number` および要約テキストで返却し、MCP Apps UI からワンクリックで承継先法人カードへ遷移可能に改善。
- **ディスカバリエンドポイント・アイコン・エージェントルール・改行コード統制の追加**:
  - SEP-2127 Server Card（`/.well-known/mcp.json`）に加え、`/.well-known/ai-catalog.json` エンドポイントおよび `McpServer` / `server.json` / Server Card への `icons` メタデータを追加し、マニフェスト整合性テスト（`manifest-consistency.test.ts`）を導入。
  - Google Antigravity プラグインローダーが自動認識するプレーン Markdown ルール（`rules/AGENTS.md`）および Windows 環境での `CRLF` 混入を防ぐ `.gitattributes`（`eol=lf`）を追加。

### Changed

- **MCP プロトコル・公式 SDK 互換性・Streamable HTTP 準拠強化**:
  - `isError: true` のツールエラー応答で `structuredContent` を省略し `_meta.error` + `[CODE]` テキストで返すよう修正（公式 `@modelcontextprotocol/sdk` の `Client.callTool()` における AJV `outputSchema` 検証クラッシュを解消）。
  - 全 5 ツールの `inputSchema` に `.strict()`（`"additionalProperties": false`）を適用し、未定義プロパティの注入を拒否。
  - `/mcp` の非許可 HTTP メソッド応答（`405`）への `Allow: POST, OPTIONS` ヘッダー付与、不正 JSON（`400` / `-32700`）・64KB 超過ボディ（`413` / `-32000`）・バッチ対応 IP レート制限（`429` + `Retry-After`）の JSON-RPC エラー応答化、CORS 公開ヘッダー（`MCP-Protocol-Version`, `Mcp-Session-Id`, `Retry-After`）、モード別デフォルト待受ホスト（`web-api`: `127.0.0.1`, `db`: `0.0.0.0`）、および `SIGTERM`/`SIGINT` グレースフルシャットダウンを実装。
  - W3C TraceContext（`SEP-414`）伝搬、`search_corporate_by_name` カーソルへの検索条件（`queryKey` + `data_as_of`）バインドと整数オフセット上限検証、および全 3 種 MCP Prompts のホスト版（DB）・ローカル版（Web-API）両対応ガイダンスを整備。
- **国税庁仕様準拠・ドメイン正規化・PostgreSQL マイグレーション `0006`**:
  - Drizzle マイグレーション `0006`（`drizzle/0006_nullable_invoice_reg_date.sql`）を追加し、国税庁インボイス公表 CSV 仕様に合わせて `invoice_issuers` / `invoice_issuers_staging` の `registration_date` を NULL 許容化。
  - `lookup_invoice_issuer` で個人事業者の登録番号（`T`+13桁で法人番号モジュラス9に従わない番号）を許容する形式検証、実在しない暦日（`2026-02-31` 等）の厳格検証（`isValidCalendarDate`）、および `reference_date > data_as_of` 時のスナップショット基準日注記を整備。
  - ホスト版 DB の `search_corporate_by_name` に完全一致・存続法人優先の2段階ランキングを導入し、半角/全角 ASCII 英数字および半角/全角スペース（`Apple Japan` ⇔ `Ａｐｐｌｅ　Ｊａｐａｎ`）、主要旧字体・小書きカナ双方向（`野村証券` ⇔ `野村證券`、`キャノン` ⇔ `キヤノン`、`富士フィルム` ⇔ `富士フイルム`）、ひらがな→カタカナ併記（`すぐくる` → `スグクル`）に対応。
  - `normalize_company_name` の旧字体辞書を `normalizer.ts`（全75字）に一本化し、略称（`(株)` / `㈱` / `(有)` 等）の正式法人格展開、医療法人・学校法人・社会福祉法人・宗教法人・士業法人等の法人種別対応、および異体字セレクタ（IVS）・長音符正規化を強化。
  - npm パッケージ（`package.json` `"files"`）に `"drizzle/*.sql"` と `"drizzle/meta/_journal.json"` を同梱してセルフホスト時の `npm run db:migrate` に対応し、`server.json` に `DATABASE_URL`、`scripts/ops.sh` に `migrate` サブコマンドを追加。また Origin 拒否ミドルウェアを `/mcp` 限定として公開ディスカバリエンドポイントのブラウザ参照性を改善し、`plugin.json` から公的誤認を招く「公式」表記を削除。
- **依存関係管理・サプライチェーン保護とドキュメント刷新**:
  - `package.json` の非推奨 `pnpm.overrides` を `pnpm-workspace.yaml`（`overrides` / `onlyBuiltDependencies` / `allowBuilds` / `minimumReleaseAge: 20160`）に移行し、`pnpm@10.34.7` で本番・開発依存とも `pnpm audit` 脆弱性 0 件を達成。
  - `server.json`（MCP Registry `2025-12-11`）、`plugin.json`、`mcp_config.json`、`.cursor-plugin/plugin.json` を最新スキーマへ整合し、`prepublishOnly` の実行順序を `build` → `test` に修正、`lint` / `format:check` の対象を `scripts`・`benchmarks` まで拡大、日英 README・`docs/`・`SKILL.md` を全面同期。

### Security

- DB リポジトリ例外時の SQL 文・バインドパラメータ（`\nparams:` に含まれる法人番号・T番号・検索語）および `NTA_APPLICATION_ID` のクライアント応答・ログへの漏洩を再帰的サニタイズ（`sanitizeLogData` / `formatErrorWithCause`）で防止し、クエリタイムアウト（PostgreSQL `57014`）を `DATA_UNAVAILABLE` に統一。
- 法人番号・インボイス公表データの処理区分 `99`（削除）レコードの照会除外およびインボイス人格区分許可リスト（`kind === '2'` のみ商号・所在地を開示し個人事業者の PII を完全遮断）を厳格化。

## [1.0.2] - 2026-11-18

### Security

- 本番依存・npm配布パッケージの既知の脆弱性を解消（`pnpm audit --prod` 0件を達成）：
  - `hono@4` を `4.13.16` に固定（GHSA-4h7h-rv7c-7m2v, GHSA-3gg2-335m-rxc6）
  - `@hono/node-server@2` を `2.1.6` に固定（GHSA-qv5m-9pm6-hqp3, GHSA-jpvv-r467-5p4w）
  - 両パッケージとも 2026-11-01 / 2026-11-02 公開であり、14日公開遅延ルール（`minimumReleaseAge: 20160`）を完全充足

### Added

- Google Antigravity および Cursor IDE 向けプラグインマニフェストと自動設定ファイルの追加：
  - `plugin.json` (Agent Plugins 1.0.0 標準マニフェスト)
  - `mcp_config.json` (Google Antigravity MCP 設定)
  - `mcp.json` (Agent Plugins MCP 設定)
  - `.cursor/mcp.json` および `.mcp.json` (Cursor IDE 設定)
  - `.cursor/rules/houjin-bangou.mdc` および `rules/houjin-bangou.mdc` (Cursor 取引先照合・インボイス検証ルール)
  - `.cursor-plugin/plugin.json` (Cursor Marketplace プラグイン定義)
  - `skills/lookup-japan-corporate/SKILL.md` (Antigravity & Cursor スキル定義)
  - `assets/logo.svg` および `assets/logo.png` (512x512 高解像度公式ロゴバッジ)

## [1.0.1] - 2026-11-13

### Security

- 依存ライブラリの既知の脆弱性に対処：
  - `body-parser@1` を `1.20.9`、`body-parser@2` を `2.4.0` に固定（GHSA-27r3-jxmh-p828）
  - `fast-uri@3` を `3.1.9` に固定（GHSA-w74x-v6f9-j3xg, GHSA-wjr9-j795-jxcr, GHSA-333x-w4r6-6crp, GHSA-xhq7-xmqj-769h）
  - `qs@6` を `6.16.1` に固定（GHSA-6pq8-jhm2-2vcw、※14日公開遅延ルールを遵守するため 10/27 公開の 6.16.2 ではなく 10/14 公開の 6.16.1 を指定）
  - `zod` を `^4.6.7` に更新（GHSA-mrhx-c7xc-m3w5）

### Changed

- 本番依存の更新：`express` を `5.3.0`、`@modelcontextprotocol/sdk` を `1.32.2`、`drizzle-orm` を `0.45.4` に更新
- パッケージマネージャーを `pnpm@10.34.7` に更新し、`pnpm-workspace.yaml` に `minimumReleaseAge: 20160`（14日公開遅延ルール）を設定して全依存（孫依存を含む）に適用

### Removed

- 未使用の依存関係を削除：
  - `dompurify`: コードベースで使用されていないため削除（GHSA-cg2g-xh64-v4q7, GHSA-mrv2-3pqr-j5jr, GHSA-c6gr-qvv4-5v3f の解消を含む）
  - `pino-http`: コードベースで使用されていないため削除

### Fixed

- Server Card（`/.well-known/mcp.json`）の `attribution` をホスト版（ダウンロードデータ）とセルフホスト版（Web-API）に分離し、インボイス公表データの出典表示を追記

## [1.0.0] - 2026-10-19

### Added

- **Qualified Invoice Issuer lookup tool (`lookup_invoice_issuer`)**:
  - Looks up invoice registration numbers (`T` + 13 digits) with optional `reference_date` (`YYYY-MM-DD`) factual period check (`was_registered_on_reference_date: boolean | null`).
  - Protects sole proprietors by never storing or returning personal names, trade names, or addresses.
- **ChatGPT Apps ドメイン確認エンドポイント (`GET /.well-known/openai-apps-challenge`)**:
  - 環境変数 `OPENAI_APPS_CHALLENGE_TOKEN` の値をそのまま `text/plain` で返却（未設定時は `404`）。
  - クローラーからの検証リクエストを確実に受けるため、`/mcp` の Origin 検証対象外として実装。
  - Terraform (`infra/terraform/variables.tf`, `infra/terraform/main.tf`) に `openai_apps_challenge_token` 変数および Cloud Run サービス環境変数を追加。`.env.example` にコメント例を追加。
- **PostgreSQL 16 (`pg_trgm`) backend & monthly bulk CSV ingestion for Hosted Edition**:
  - Ingestion CLI (`src/ingest/cli.ts`, `src/ingest/importer.ts`, `src/ingest/parser.ts`) supporting streaming CSV ingestion from directory (`--dir`), atomic staging table swap, row-count threshold guards (`INGEST_MIN_RECORD_COUNT`), and process code `99` (deletion) handling.
  - Provider architecture: `DbCorporateDataProvider` and `DbInvoiceDataProvider` for PostgreSQL backend (`DATA_SOURCE=db`), and `createNtaClient` for NTA Web-API backend (`DATA_SOURCE=web-api`).
- **Infrastructure as Code & Cloud Operations**:
  - Terraform configuration for Hosted Edition (`infra/terraform/`): Cloud Run services (`houjin-bangou-mcp`), Cloud Run Jobs (`houjin-bangou-ingest-corporate`, `houjin-bangou-ingest-invoice`), Cloud SQL for PostgreSQL 16 (`pg_trgm`, `ENTERPRISE` edition), Cloud DNS zone (`mcp.sugu-kuru.co.jp`), Cloud Load Balancing, Cloud Armor rate limiting, and Cloud Monitoring alert policies.
  - Deployment runbook (`docs/deployment/hosted.md`).
- **HTTP Transport Security & Database Privilege Separation**:
  - `Origin` header allowlist middleware (`ALLOWED_ORIGINS`) with DNS rebinding protection and no-Origin allowance for non-browser CLI/Server-to-Server clients.
  - Per-IP in-memory rate limiting (`RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX_REQUESTS`, default 60 requests / 60 seconds) for `/mcp` with `TRUST_PROXY` support for Cloud Run.
  - 3-role PostgreSQL privilege separation (`houjin_admin`, `houjin_ingest`, `houjin_reader`) documented in `docs/deployment/db-roles.sql` and `docs/deployment/db-roles.md`.
- **MCP Apps UI (`@modelcontextprotocol/ext-apps` v1.7) & Snapshot Tests**:
  - Interactive UI views (`ui://corporate-card/mcp-app.html` and `ui://search-results/mcp-app.html`) supporting `lookup_corporate_by_number` and `search_corporate_by_name`.
  - Contract snapshot tests locking `tools/list`, `prompts/list`, and `resources/list` outputs (`tests/integration/mcp-contract-snapshot.test.ts`), plus headless fallback tests (`tests/integration/ui-fallback-and-headless.test.ts`).
- **MCP Registry Metadata (`server.json`)**:
  - Root `server.json` configured for official MCP Registry submission with `streamable-http` transport and remote endpoint (`https://houjin.mcp.sugu-kuru.co.jp/mcp`).

### Changed (Breaking Changes from v0.2.0)

- **Tool set updated to frozen specification v1.8**:
  - Removed `get_attribution` tool (attribution is embedded in every data tool's `structuredContent.attribution` and text footer).
  - `lookup_corporate_by_number` now accepts a single 13-digit `corporate_number` (instead of up to 10 comma-separated numbers). Outputs `corporation` (`corporate_number`, `name`, `name_kana`, `legal_type`, `location`, `post_code`, `update_date`, `status`, `close_date`, `close_cause`, `address_may_be_outdated`), `data_as_of`, and `attribution`.
  - `search_corporate_by_name` input/output schema updated: accepts `name`, optional `prefecture` (01-47), `cursor`, and `limit` (1-20, default 10); outputs `results` (with `corporate_number`, `name`, `legal_type`, `location`, `update_date`, `status`, `address_may_be_outdated`), `total_count`, `next_cursor`, `data_as_of`, and `attribution`.
  - `validate_corporate_number` accepts 13-digit `corporate_number` and outputs `is_valid_format`, `is_valid_check_digit`, and `error_reason`.
  - `normalize_company_name` accepts `raw_name` and outputs `normalized_name`, `legal_type`, and `search_query_optimized`.
  - Tool annotations aligned with v1.8 (ChatGPT Directory criteria): `readOnlyHint: true` and `destructiveHint: false` across all tools; `openWorldHint` is `true` for all 3 query tools (`lookup_corporate_by_number`, `search_corporate_by_name`, `lookup_invoice_issuer`) in both Hosted and Local modes, and `false` for pure local calculation tools (`validate_corporate_number`, `normalize_company_name`).
  - `lookup_invoice_issuer` title aligned to `Look up Registered Invoice Issuer by T-number`.
- **Prompts & Resources**:
  - Renamed prompt `business-card-to-database` to `company-master-record` and removed personal contact arguments to avoid accepting PII.
  - Removed `attribution://houjin-bangou` static resource, `corp://{corporate_number}` resource template, and MCP `logging` capability to keep the surface area minimal and read-only.
- **Policy & Documentation**:
  - Updated `docs/policy/privacy-policy.md` and `docs/policy/terms-of-service.md` to reflect the hosted database architecture, monthly update cycle, sole proprietor data handling, unified office address (`〒899-4332 鹿児島県霧島市国分中央１丁目２−３２ ポーラビル３階`), company name (`スグクル株式会社` / `SUGUKURU CO., LTD.`), and unified contact address (`info@sugu-kuru.co.jp`).
  - `lookup_invoice_issuer` のツール説明文およびサーバー初期化時の `instructions` に、利用限界（登録番号を1件ずつ確認する用途であり、範囲照会や一覧作成には使わない旨）と仕入税額控除に関する案内（登録事実のみを回答し、控除可否は税理士・税務署への確認を促す旨）を追記（PR 111）。

### Fixed

- ホスト版の照会結果要約テキストにおいて、`attribution` の値が「出典：」で始まる場合に「出典: 出典：...」と見出しが二重に出力される不具合を修正（`formatAttributionLine` の導入）。

## [0.2.0] - 2026-05-10

### Added (v0.1.1 quality hardening)

- `fast-check` property-based tests
  - `tests/unit/check-digit.property.test.ts`: 5 properties, 4000 generated cases
  - `tests/unit/invoice-number.property.test.ts`: 4 properties, 2500 generated cases
  - `tests/unit/normalizer.property.test.ts`: 5 properties, 5000 generated cases
- `tinybench` benchmark suite (`pnpm bench`)
  - check digit validation
  - invoice number normalization
  - company name normalization
  - NTA CSV parser
- v0.2.0 UI Resources preparation
  - `src/ui/corporate-card/`
  - `src/ui/search-results/`
  - Vite single-file build (`pnpm build:ui`)
  - CSP hash injection (`pnpm build:csp`)
  - `ui://corporate-card/mcp-app.html` and `ui://search-results/mcp-app.html` registered as resources
  - `lookup_corporate_by_number` and `search_corporate_by_name` expose `_meta.ui.resourceUri`
- Release readiness audit fixes
  - Server Card and runtime `initialize` capability alignment (`listChanged=true`)
  - npm Trusted Publishing / GitHub OIDC (removed `NPM_TOKEN` dependency)
  - CycloneDX SBOM workflow

### Verified

- 2026-05-10: NTA live smoke passed with approved application ID
  - local validation: `7000012050002` OK
  - `/4/num`: count=1, first=`7000012050002 国税庁`
  - `/4/name`: count=2, divide=1/1
  - result: `NTA live smoke: OK`

### Added (v0.3.0 準備層)

- `src/domain/invoice-number.ts`: T番号 (T+13桁) Branded type + 正規化検証 (全角/半角/ハイフン/小文字T 対応)
- `src/domain/invoice-codes.ts`: 事業者処理区分 (01/02/03/04/99) + 人格区分 (1/2) + 国内外区分 (1/2/3) + 応答形式 (01/11/21) の辞書
- `tests/unit/invoice-number.test.ts`: 18 ケース
- `docs/adr/0012-invoice-api-integration.md`: 適格請求書発行事業者 Web-API 統合計画 (Ver.1.0 仕様差異マトリクス含む)

## [0.1.0] - 2026-04-29

### Added

- **MCP 公式 7 機能すべて活性化** (Tools / Prompts / Resources / Resource Templates / Completion / Logging / Pagination)
- 5 MCP Tools
  - `lookup_corporate_by_number` (T1): 13桁の法人番号で検索 (国税庁 `/4/num` API、最大10件)
  - `search_corporate_by_name` (T2): 法人名で検索 (国税庁 `/4/name` API、ページング対応)
  - `validate_corporate_number` (T3): チェックデジット検証 (ローカル計算、API 不要)
  - `get_attribution` (T6): 政府標準出典文（公共データ利用規約 第1.0版 + Web-API 機能利用規約 別添1 第6条）
  - `normalize_company_name` (T7): 国税庁 `target=1` 未対応の7パターン表記揺れ補完
- 3 MCP Prompts (v0.2.0 予定から前倒し、ADR-0011)
  - `business-card-to-database`: 名刺OCR → 正規化 → NTA照会 → CRM レコード
  - `sales-list-enrichment`: 営業リスト一括 enrichment
  - `customer-master-dedup`: 顧客マスタ重複検知・名寄せ
- MCP Resources + Resource Templates (`corp://{corporate_number}`, `attribution://houjin-bangou`)
- MCP Completion (`completion/complete` で会社名の auto-complete、T7 駆動 + Prompt 引数の enum 補完)
- MCP Logging (`notifications/message`、RFC 5424 severity、機密情報自動 redact)
- MCP Pagination (opaque cursor、国税庁 `divide`/`divideSize` との変換)
- Server Card at `/.well-known/mcp.json` (SEP-2127 Draft 先行実装)
- Streamable HTTP transport (stateless mode)
- Zod strict schema + `attribution` 必須化 + "When NOT to use" description
- プロンプトインジェクション防御層 (Rug Pull / Tool Shadowing / Tool Poisoning、6 層)
- OpenTelemetry W3C TraceContext 対応 (SEP-414 準備層)
- Application ID redaction + rate limiter (1 RPS + exponential backoff 30s→1m→5m→30m)
- GitHub Actions: ci / release / codeql / dependency-review / api-health-check (週次 keepalive)
- 旧字体→新字体 辞書 45+ パターン (髙/齋/﨑/邉/澤/國/團/寳/應/靑/權/氣/專/單/學/樂/...)
- 3 Prompts 用の動作テストと Completion 補完テスト

### Attribution / 出典

- 国税庁 法人番号 Web-API 機能 Ver.4.0 (政府標準利用規約 = 公共データ利用規約 第1.0版)
- 国税庁法人番号公表サイト (https://www.houjin-bangou.nta.go.jp/)
