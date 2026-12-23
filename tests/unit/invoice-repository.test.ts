/**
 * Unit tests for DbInvoiceDataProvider
 *
 * 根拠 / Source:
 *   docs/plan/corp-check-interface-v1.md §1.3, §3.1, §4, §6.1, §6.2 (v1.6 凍結仕様)
 *   実装指示書v1 §5(B5):
 *     - インボイス公表データの登録番号 (T+13桁) から公表事実（登録状態、登録日、取消・失効日、法人等の名称・所在地）を確認
 *     - 個人事業者の場合は氏名・屋号・所在地を返却しない
 *     - not_found は status: not_found で返し、エラーコード NOT_FOUND は使用しない
 *     - 税理士法に配慮し、税務免責事項 (tax_disclaimer) を必須で返却
 */

import { describe, it, expect } from 'vitest';
import { DbInvoiceDataProvider } from '../../src/repository/invoice-repository.js';
import type { DbClient } from '../../src/db/client.js';
import {
  NTA_INVOICE_HOST_ATTRIBUTION,
  INVOICE_TAX_DISCLAIMER,
} from '../../src/lib/tool-response.js';

describe('DbInvoiceDataProvider unit tests', () => {
  const currentDataAsOf = '2026-10-01';

  function createMockDb(options: {
    activeVersion?: { id: number; dataAsOf: string } | null;
    rows?: Array<Record<string, unknown>>;
    throwError?: boolean;
  }): DbClient {
    return {
      select: (fields?: unknown) => ({
        from: (_table?: unknown) => ({
          where: () => {
            if (options.throwError) {
              return {
                orderBy: () => ({
                  limit: () => Promise.reject(new Error('Simulated DB error')),
                }),
              };
            }

            // datasetVersions の問い合わせ判定 (fields に dataAsOf があるか、または orderBy / limit を持つチェーン)
            if (fields && typeof fields === 'object' && 'dataAsOf' in fields) {
              return {
                orderBy: () => ({
                  limit: () =>
                    Promise.resolve(
                      options.activeVersion !== undefined
                        ? options.activeVersion
                          ? [options.activeVersion]
                          : []
                        : [{ id: 1, dataAsOf: currentDataAsOf }],
                    ),
                }),
              };
            }

            // invoiceIssuers テーブルの問い合わせ
            return Promise.resolve(options.rows ?? []);
          },
        }),
      }),
    } as unknown as DbClient;
  }

  describe('getActiveVersion / データセットバージョンの確認', () => {
    it('アクティブなデータセットバージョンがない場合、DATA_UNAVAILABLE を返すこと', async () => {
      const mockDb = createMockDb({ activeVersion: null });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T9340001026142');
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('DATA_UNAVAILABLE');
        expect(result.error.message).toContain('Active invoice dataset not found');
      }
    });

    it('DB問い合わせで例外が発生した場合、SQLやT番号を漏洩せず固定文の INTERNAL_ERROR を返し、サニタイズ済みJSONログを出力すること', async () => {
      const stderrLogs: string[] = [];
      const origWrite = process.stderr.write;
      process.stderr.write = ((chunk: unknown) => {
        stderrLogs.push(String(chunk));
        return true;
      }) as typeof process.stderr.write;

      try {
        const drizzleLikeError = new Error(
          'Failed query: select * from "invoice_issuers" where "registration_number" = $1\nparams: T9340001026142',
        );
        const mockDb = {
          select: () => ({
            from: () => ({
              where: () => ({
                orderBy: () => ({
                  limit: () => Promise.reject(drizzleLikeError),
                }),
              }),
            }),
          }),
        } as unknown as DbClient;

        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T9340001026142');
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe('INTERNAL_ERROR');
          expect(result.error.message).toBe(
            'データベースで予期しないエラーが発生しました。時間をおいて再試行してください。',
          );
          expect(result.error.message).not.toContain('invoice_issuers');
          expect(result.error.message).not.toContain('T9340001026142');
        }

        const allStderr = stderrLogs.join('');
        expect(allStderr).toContain('"logger":"invoice_repository"');
        expect(allStderr).not.toContain('params:');
        expect(allStderr).not.toContain('T9340001026142');
      } finally {
        process.stderr.write = origWrite;
      }
    });

    it('PostgreSQL タイムアウト (57014) 発生時は DATA_UNAVAILABLE を返すこと', async () => {
      const timeoutErr = Object.assign(new Error('canceling statement due to statement timeout'), {
        code: '57014',
      });
      const mockDb = {
        select: () => ({
          from: () => ({
            where: () => ({
              orderBy: () => ({
                limit: () => Promise.reject(timeoutErr),
              }),
            }),
          }),
        }),
      } as unknown as DbClient;

      const provider = new DbInvoiceDataProvider(mockDb);
      const result = await provider.lookupByRegistrationNumber('T9340001026142');
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('DATA_UNAVAILABLE');
        expect(result.error.message).toContain('上限時間を超過しました');
      }
    });
  });

  describe('レコードが存在しない場合 (not_found)', () => {
    it('status: not_found, business_type: unknown で正常結果を返すこと', async () => {
      const mockDb = createMockDb({ rows: [] });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T9999999999999');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.status).toBe('not_found');
        expect(result.value.business_type).toBe('unknown');
        expect(result.value.country).toBeNull();
        expect(result.value.periods).toEqual([]);
        expect(result.value.corporate_name).toBeNull();
        expect(result.value.location).toBeNull();
        expect(result.value.registration_date).toBeNull();
        expect(result.value.cancellation_date).toBeNull();
        expect(result.value.expiration_date).toBeNull();
        expect(result.value.was_registered_on_reference_date).toBeNull();
        expect(result.value.data_as_of).toBe(currentDataAsOf);
        expect(result.value.attribution).toBe(NTA_INVOICE_HOST_ATTRIBUTION);
        expect(result.value.tax_disclaimer).toBe(INVOICE_TAX_DISCLAIMER);
      }
    });

    it('基準日指定がある場合でも、not_found のときは was_registered_on_reference_date: null を返すこと', async () => {
      const mockDb = createMockDb({ rows: [] });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T9999999999999', '2024-01-01');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.was_registered_on_reference_date).toBeNull();
      }
    });
  });

  describe('登録事業者のステータス・区分判定', () => {
    it('法人 (kind=2, 有効): status: registered, business_type: corporation を返すこと', async () => {
      const mockRows = [
        {
          registrationNumber: 'T9340001026142',
          process: '01',
          correct: '0',
          kind: '2',
          country: '1',
          latest: '1',
          registrationDate: '2023-10-01',
          updateDate: '2023-10-01',
          disposeDate: null,
          expireDate: null,
          cancelDate: null,
          legalName: 'スグクル株式会社',
          tradeName: null,
          kana: 'スグクルカブシキガイシャ',
          addressPrefecture: '鹿児島県',
          addressCity: '霧島市',
          addressDetail: '国分中央１丁目２−３２',
          headOfficeAddress: '鹿児島県霧島市国分中央１丁目２−３２',
          declaredAddress: null,
          domesticOfficeAddress: null,
        },
      ];

      const mockDb = createMockDb({ rows: mockRows });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T9340001026142');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.status).toBe('registered');
        expect(result.value.business_type).toBe('corporation');
        expect(result.value.corporate_name).toBe('スグクル株式会社');
        expect(result.value.location).toBe('鹿児島県霧島市国分中央１丁目２−３２');
        expect(result.value.registration_date).toBe('2023-10-01');
        expect(result.value.cancellation_date).toBeNull();
        expect(result.value.expiration_date).toBeNull();
      }
    });

    it('人格のない社団等 (kind=2, headOfficeAddress なし, declaredAddress あり): business_type: other となること', async () => {
      const mockRows = [
        {
          registrationNumber: 'T8000000000000',
          kind: '2',
          latest: '1',
          registrationDate: '2023-10-01',
          legalName: '某任意団体',
          headOfficeAddress: null,
          declaredAddress: '東京都千代田区霞が関１丁目',
          cancelDate: null,
          expireDate: null,
        },
      ];

      const mockDb = createMockDb({ rows: mockRows });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T8000000000000');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.status).toBe('registered');
        expect(result.value.business_type).toBe('other');
        expect(result.value.corporate_name).toBe('某任意団体');
        expect(result.value.location).toBe('東京都千代田区霞が関１丁目');
      }
    });

    it('個人事業者 (kind=1): 氏名・所在地が null になること（個人情報保護）', async () => {
      const mockRows = [
        {
          registrationNumber: 'T1000000000001',
          kind: '1',
          latest: '1',
          registrationDate: '2023-10-01',
          legalName: '山田 太郎',
          headOfficeAddress: '東京都世田谷区',
          cancelDate: null,
          expireDate: null,
        },
      ];

      const mockDb = createMockDb({ rows: mockRows });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T1000000000001');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.status).toBe('registered');
        expect(result.value.business_type).toBe('individual');
        expect(result.value.corporate_name).toBeNull();
        expect(result.value.location).toBeNull();
        expect(result.value.registration_date).toBe('2023-10-01');
      }
    });

    it('取消 (cancelDate あり): status: cancelled を返すこと', async () => {
      const mockRows = [
        {
          registrationNumber: 'T2000000000002',
          kind: '2',
          latest: '1',
          registrationDate: '2023-10-01',
          cancelDate: '2024-03-31',
          expireDate: null,
          legalName: '取消企業',
          headOfficeAddress: '東京都千代田区',
        },
      ];

      const mockDb = createMockDb({ rows: mockRows });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T2000000000002');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.status).toBe('cancelled');
        expect(result.value.cancellation_date).toBe('2024-03-31');
      }
    });

    it('失効 (expireDate あり): status: expired を返すこと', async () => {
      const mockRows = [
        {
          registrationNumber: 'T3000000000003',
          kind: '2',
          latest: '1',
          registrationDate: '2023-10-01',
          cancelDate: null,
          expireDate: '2024-06-30',
          legalName: '失効企業',
          headOfficeAddress: '東京都港区',
        },
      ];

      const mockDb = createMockDb({ rows: mockRows });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T3000000000003');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.status).toBe('expired');
        expect(result.value.expiration_date).toBe('2024-06-30');
      }
    });

    it('複数履歴レコードが存在する場合、latest = "1" の行で判定されること', async () => {
      const mockRows = [
        {
          registrationNumber: 'T4000000000004',
          kind: '2',
          latest: '0',
          registrationDate: '2023-10-01',
          cancelDate: null,
          expireDate: null,
          legalName: '旧社名株式会社',
          headOfficeAddress: '東京都千代田区',
        },
        {
          registrationNumber: 'T4000000000004',
          kind: '2',
          latest: '1',
          registrationDate: '2023-10-01',
          cancelDate: null,
          expireDate: null,
          legalName: '新社名株式会社',
          headOfficeAddress: '東京都中央区',
        },
      ];

      const mockDb = createMockDb({ rows: mockRows });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T4000000000004');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.corporate_name).toBe('新社名株式会社');
        expect(result.value.location).toBe('東京都中央区');
      }
    });
  });

  describe('基準日 (reference_date) の有効性判定', () => {
    const row = {
      registrationNumber: 'T5000000000005',
      kind: '2',
      latest: '1',
      registrationDate: '2023-10-01',
      cancelDate: '2024-05-01',
      expireDate: null,
      legalName: '判定テスト企業',
      headOfficeAddress: '東京都千代田区',
    };

    it('登録日より前の基準日の場合: false', async () => {
      const mockDb = createMockDb({ rows: [row] });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T5000000000005', '2023-09-30');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.was_registered_on_reference_date).toBe(false);
      }
    });

    it('登録日当日の場合: true', async () => {
      const mockDb = createMockDb({ rows: [row] });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T5000000000005', '2023-10-01');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.was_registered_on_reference_date).toBe(true);
      }
    });

    it('登録期間中の場合: true', async () => {
      const mockDb = createMockDb({ rows: [row] });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T5000000000005', '2024-04-30');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.was_registered_on_reference_date).toBe(true);
      }
    });

    it('取消日当日の場合: false（取消日前までが有効）', async () => {
      const mockDb = createMockDb({ rows: [row] });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T5000000000005', '2024-05-01');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.was_registered_on_reference_date).toBe(false);
      }
    });

    it('取消日より後の場合: false', async () => {
      const mockDb = createMockDb({ rows: [row] });
      const provider = new DbInvoiceDataProvider(mockDb);

      const result = await provider.lookupByRegistrationNumber('T5000000000005', '2024-05-02');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.was_registered_on_reference_date).toBe(false);
      }
    });

    describe('再登録（取消後に同一登録番号で再登録）の基準日判定', () => {
      // 登録期間1: 2023-10-01 〜 2024-03-31 (cancelDate)
      // 登録期間2: 2024-10-01 〜 継続中 (cancelDate なし)
      const reRegisteredRows = [
        {
          registrationNumber: 'T6000000000006',
          sequenceNumber: '1',
          kind: '2',
          latest: '0',
          registrationDate: '2023-10-01',
          cancelDate: '2024-03-31',
          expireDate: null,
          legalName: '再登録企業',
          headOfficeAddress: '東京都港区',
        },
        {
          registrationNumber: 'T6000000000006',
          sequenceNumber: '2',
          kind: '2',
          latest: '1',
          registrationDate: '2024-10-01',
          cancelDate: null,
          expireDate: null,
          legalName: '再登録企業',
          headOfficeAddress: '東京都港区',
        },
      ];

      it('前の登録期間中の日付の場合: true を返すこと', async () => {
        const mockDb = createMockDb({ rows: reRegisteredRows });
        const provider = new DbInvoiceDataProvider(mockDb);

        const result = await provider.lookupByRegistrationNumber('T6000000000006', '2023-12-01');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.was_registered_on_reference_date).toBe(true);
        }
      });

      it('取消〜再登録の間の未登録期間の日付の場合: false を返すこと', async () => {
        const mockDb = createMockDb({ rows: reRegisteredRows });
        const provider = new DbInvoiceDataProvider(mockDb);

        const result = await provider.lookupByRegistrationNumber('T6000000000006', '2024-06-01');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.was_registered_on_reference_date).toBe(false);
        }
      });

      it('再登録後の期間中の日付の場合: true を返すこと', async () => {
        const mockDb = createMockDb({ rows: reRegisteredRows });
        const provider = new DbInvoiceDataProvider(mockDb);

        const result = await provider.lookupByRegistrationNumber('T6000000000006', '2024-11-01');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.was_registered_on_reference_date).toBe(true);
        }
      });
    });

    describe('登録年月日が空の行・一連番号の並び順の挙動', () => {
      it('登録年月日が空の行の場合、was_registered_on_reference_date: null を返すこと', async () => {
        const mockDb = createMockDb({
          rows: [
            {
              registrationNumber: 'T7000000000007',
              sequenceNumber: '1',
              kind: '2',
              latest: '1',
              registrationDate: '',
              cancelDate: null,
              expireDate: null,
              legalName: '登録日未定企業',
              headOfficeAddress: '東京都新宿区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);

        const result = await provider.lookupByRegistrationNumber('T7000000000007', '2024-01-01');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.registration_date).toBeNull();
          expect(result.value.was_registered_on_reference_date).toBeNull();
        }
      });

      it('一連番号が 10 以上ある場合、数値順で正しく最新行が判定されること', async () => {
        const rows = [
          {
            registrationNumber: 'T8000000000008',
            sequenceNumber: '10',
            kind: '2',
            latest: '0',
            registrationDate: '2023-10-01',
            cancelDate: null,
            expireDate: null,
            legalName: '10番目の社名',
            headOfficeAddress: '東京都千代田区',
          },
          {
            registrationNumber: 'T8000000000008',
            sequenceNumber: '9',
            kind: '2',
            latest: '0',
            registrationDate: '2023-10-01',
            cancelDate: null,
            expireDate: null,
            legalName: '9番目の社名',
            headOfficeAddress: '東京都千代田区',
          },
        ];
        const mockDb = createMockDb({ rows });
        const provider = new DbInvoiceDataProvider(mockDb);

        // latest='1' がない場合、数値最大の一連番号 '10' の行が採用される
        const result = await provider.lookupByRegistrationNumber('T8000000000008');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.corporate_name).toBe('10番目の社名');
        }
      });

      it('処理区分 process="99"（削除）の最新行は status: not_found として扱われること', async () => {
        const mockDb = createMockDb({
          rows: [
            {
              registrationNumber: 'T9100000000009',
              sequenceNumber: '1',
              process: '99',
              kind: '2',
              latest: '1',
              registrationDate: null,
              cancelDate: null,
              expireDate: null,
              legalName: '削除済み法人',
              headOfficeAddress: '東京都千代田区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);

        const result = await provider.lookupByRegistrationNumber('T9100000000009', '2024-01-01');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.status).toBe('not_found');
          expect(result.value.business_type).toBe('unknown');
          expect(result.value.corporate_name).toBeNull();
          expect(result.value.was_registered_on_reference_date).toBeNull();
        }
      });

      it('人格区分が空文字や不明 (kind !== "2") の行は、DBに万一名称・所在地が入っていても null で保護されること', async () => {
        const mockDb = createMockDb({
          rows: [
            {
              registrationNumber: 'T9200000000009',
              sequenceNumber: '1',
              process: '01',
              kind: '',
              latest: '1',
              registrationDate: '2023-10-01',
              cancelDate: null,
              expireDate: null,
              legalName: '万一残存していた氏名',
              headOfficeAddress: '万一残存していた住所',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);

        const result = await provider.lookupByRegistrationNumber('T9200000000009');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.business_type).toBe('unknown');
          expect(result.value.country).toBeNull();
          expect(result.value.corporate_name).toBeNull();
          expect(result.value.location).toBeNull();
        }
      });
    });

    describe('Phase 1: 国内外区分 (country) の厳格 R5 ゲートおよび登録期間履歴 (periods)', () => {
      it('法人 (kind="2"): country="1"/"2"/"3" を domestic / specified_foreign / other_foreign に変換し、不正値は null とすること', async () => {
        for (const [rawCode, expected] of [
          ['1', 'domestic'],
          ['2', 'specified_foreign'],
          ['3', 'other_foreign'],
          ['9', null],
          ['', null],
          [null, null],
        ] as const) {
          const mockDb = createMockDb({
            rows: [
              {
                registrationNumber: 'T9340001026142',
                sequenceNumber: '1',
                process: '01',
                kind: '2',
                country: rawCode,
                latest: '1',
                registrationDate: '2023-10-01',
                legalName: 'テスト法人株式会社',
                headOfficeAddress: '東京都千代田区',
                cancelDate: null,
                expireDate: null,
              },
            ],
          });
          const provider = new DbInvoiceDataProvider(mockDb);
          const result = await provider.lookupByRegistrationNumber('T9340001026142');
          expect(result.ok).toBe(true);
          if (result.ok) {
            expect(result.value.country).toBe(expected);
            expect(result.value.periods).toEqual([
              {
                registration_date: '2023-10-01',
                cancellation_date: null,
                expiration_date: null,
              },
            ]);
          }
        }
      });

      it('人格のない社団等 (kind="2", declaredAddress): country が正しく返却されること', async () => {
        const mockDb = createMockDb({
          rows: [
            {
              registrationNumber: 'T8000000000000',
              sequenceNumber: '1',
              process: '01',
              kind: '2',
              country: '2',
              latest: '1',
              registrationDate: '2023-10-01',
              legalName: '国外任意団体',
              headOfficeAddress: null,
              declaredAddress: 'Foreign Address',
              cancelDate: null,
              expireDate: null,
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T8000000000000');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.business_type).toBe('other');
          expect(result.value.country).toBe('specified_foreign');
        }
      });

      it('厳格 R5 ゲート: 個人事業者 (kind="1") は DB に country が残存していても常に country === null となること', async () => {
        for (const rawCountry of ['1', '2', '3']) {
          const mockDb = createMockDb({
            rows: [
              {
                registrationNumber: 'T1000000000001',
                sequenceNumber: '1',
                process: '01',
                kind: '1',
                country: rawCountry,
                latest: '1',
                registrationDate: '2023-10-01',
                legalName: '山田 太郎',
                headOfficeAddress: '東京都世田谷区',
                cancelDate: null,
                expireDate: null,
              },
            ],
          });
          const provider = new DbInvoiceDataProvider(mockDb);
          const result = await provider.lookupByRegistrationNumber('T1000000000001');
          expect(result.ok).toBe(true);
          if (result.ok) {
            expect(result.value.business_type).toBe('individual');
            expect(result.value.country).toBeNull();
            expect(result.value.corporate_name).toBeNull();
            expect(result.value.location).toBeNull();
          }
        }
      });

      it('referenceDate 未指定時でも periods が登録年月日昇順で常に返却されること（再登録履歴対応）', async () => {
        const mockDb = createMockDb({
          rows: [
            {
              registrationNumber: 'T6000000000006',
              sequenceNumber: '2',
              process: '01',
              kind: '2',
              country: '1',
              latest: '1',
              registrationDate: '2024-10-01',
              cancelDate: null,
              expireDate: null,
              legalName: '再登録企業',
              headOfficeAddress: '東京都港区',
            },
            {
              registrationNumber: 'T6000000000006',
              sequenceNumber: '1',
              process: '04',
              kind: '2',
              country: '1',
              latest: '0',
              registrationDate: '2023-10-01',
              cancelDate: '2024-03-31',
              expireDate: null,
              legalName: '再登録企業',
              headOfficeAddress: '東京都港区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T6000000000006');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.was_registered_on_reference_date).toBeNull();
          expect(result.value.periods).toEqual([
            {
              registration_date: '2023-10-01',
              cancellation_date: '2024-03-31',
              expiration_date: null,
            },
            {
              registration_date: '2024-10-01',
              cancellation_date: null,
              expiration_date: null,
            },
          ]);
        }
      });
    });

    describe('将来失効・将来取消予定日と data_as_of の境界判定', () => {
      it('1. 将来失効予定日（翌日）: data_as_of=2026-11-30, expireDate=2026-12-01, ref=2026-11-30 は registered / true を返し expiration_date を保持する', async () => {
        const mockDb = createMockDb({
          activeVersion: { id: 1, dataAsOf: '2026-11-30' },
          rows: [
            {
              registrationNumber: 'T9990000000101',
              sequenceNumber: '1',
              process: '03',
              kind: '2',
              country: '1',
              latest: '1',
              registrationDate: '2023-10-01',
              cancelDate: null,
              expireDate: '2026-12-01',
              legalName: '合成テスト法人101',
              headOfficeAddress: '東京都千代田区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T9990000000101', '2026-11-30');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.status).toBe('registered');
          expect(result.value.was_registered_on_reference_date).toBe(true);
          expect(result.value.expiration_date).toBe('2026-12-01');
        }
      });

      it('2. 将来失効予定日（1か月後）: data_as_of=2026-11-30, expireDate=2027-01-01, ref=2026-11-30 は registered / true を返す', async () => {
        const mockDb = createMockDb({
          activeVersion: { id: 1, dataAsOf: '2026-11-30' },
          rows: [
            {
              registrationNumber: 'T9990000000102',
              sequenceNumber: '1',
              process: '03',
              kind: '2',
              country: '1',
              latest: '1',
              registrationDate: '2023-10-01',
              cancelDate: null,
              expireDate: '2027-01-01',
              legalName: '合成テスト法人102',
              headOfficeAddress: '東京都千代田区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T9990000000102', '2026-11-30');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.status).toBe('registered');
          expect(result.value.was_registered_on_reference_date).toBe(true);
          expect(result.value.expiration_date).toBe('2027-01-01');
        }
      });

      it('3. 将来失効予定日の当日照会（reference_dateのみ未来）: status は data_as_of 基準で registered、was_registered_on_reference_date は false', async () => {
        const mockDb = createMockDb({
          activeVersion: { id: 1, dataAsOf: '2026-11-30' },
          rows: [
            {
              registrationNumber: 'T9990000000103',
              sequenceNumber: '1',
              process: '03',
              kind: '2',
              country: '1',
              latest: '1',
              registrationDate: '2023-10-01',
              cancelDate: null,
              expireDate: '2026-12-01',
              legalName: '合成テスト法人103',
              headOfficeAddress: '東京都千代田区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T9990000000103', '2026-12-01');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.status).toBe('registered');
          expect(result.value.was_registered_on_reference_date).toBe(false);
          expect(result.value.expiration_date).toBe('2026-12-01');
        }
      });

      it('4. 失効日当日（expireDate === data_as_of）: expired / false を返す', async () => {
        const mockDb = createMockDb({
          activeVersion: { id: 1, dataAsOf: '2026-12-01' },
          rows: [
            {
              registrationNumber: 'T9990000000104',
              sequenceNumber: '1',
              process: '03',
              kind: '2',
              country: '1',
              latest: '1',
              registrationDate: '2023-10-01',
              cancelDate: null,
              expireDate: '2026-12-01',
              legalName: '合成テスト法人104',
              headOfficeAddress: '東京都千代田区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T9990000000104', '2026-12-01');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.status).toBe('expired');
          expect(result.value.was_registered_on_reference_date).toBe(false);
        }
      });

      it('5. 過去失効日（既失効）: expired / false を返す', async () => {
        const mockDb = createMockDb({
          activeVersion: { id: 1, dataAsOf: '2026-11-30' },
          rows: [
            {
              registrationNumber: 'T9990000000105',
              sequenceNumber: '1',
              process: '03',
              kind: '2',
              country: '1',
              latest: '1',
              registrationDate: '2023-10-01',
              cancelDate: null,
              expireDate: '2026-10-31',
              legalName: '合成テスト法人105',
              headOfficeAddress: '東京都千代田区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T9990000000105', '2026-11-30');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.status).toBe('expired');
          expect(result.value.was_registered_on_reference_date).toBe(false);
        }
      });

      it('6. 将来取消予定日（予防境界）: registered / true を返し cancellation_date を保持する', async () => {
        const mockDb = createMockDb({
          activeVersion: { id: 1, dataAsOf: '2026-11-30' },
          rows: [
            {
              registrationNumber: 'T9990000000106',
              sequenceNumber: '1',
              process: '04',
              kind: '2',
              country: '1',
              latest: '1',
              registrationDate: '2023-10-01',
              cancelDate: '2026-12-15',
              expireDate: null,
              legalName: '合成テスト法人106',
              headOfficeAddress: '東京都千代田区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T9990000000106', '2026-11-30');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.status).toBe('registered');
          expect(result.value.was_registered_on_reference_date).toBe(true);
          expect(result.value.cancellation_date).toBe('2026-12-15');
        }
      });

      it('7. 取消日当日（cancelDate === data_as_of）: cancelled / false を返す', async () => {
        const mockDb = createMockDb({
          activeVersion: { id: 1, dataAsOf: '2026-12-15' },
          rows: [
            {
              registrationNumber: 'T9990000000107',
              sequenceNumber: '1',
              process: '04',
              kind: '2',
              country: '1',
              latest: '1',
              registrationDate: '2023-10-01',
              cancelDate: '2026-12-15',
              expireDate: null,
              legalName: '合成テスト法人107',
              headOfficeAddress: '東京都千代田区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T9990000000107', '2026-12-15');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.status).toBe('cancelled');
          expect(result.value.was_registered_on_reference_date).toBe(false);
        }
      });

      it('8. 再登録履歴あり（旧期間失効→現期間に将来失効予定）: data_as_of=2026-11-30 は registered / true', async () => {
        const mockDb = createMockDb({
          activeVersion: { id: 1, dataAsOf: '2026-11-30' },
          rows: [
            {
              registrationNumber: 'T9990000000108',
              sequenceNumber: '1',
              process: '03',
              kind: '2',
              country: '1',
              latest: '0',
              registrationDate: '2023-10-01',
              cancelDate: null,
              expireDate: '2024-12-31',
              legalName: '合成テスト法人108',
              headOfficeAddress: '東京都千代田区',
            },
            {
              registrationNumber: 'T9990000000108',
              sequenceNumber: '2',
              process: '03',
              kind: '2',
              country: '1',
              latest: '1',
              registrationDate: '2025-04-01',
              cancelDate: null,
              expireDate: '2027-01-01',
              legalName: '合成テスト法人108',
              headOfficeAddress: '東京都千代田区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T9990000000108', '2026-11-30');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.status).toBe('registered');
          expect(result.value.was_registered_on_reference_date).toBe(true);
        }
      });

      it('9. 再登録履歴あり（空白期間を照会）: status=registered だが ref=2025-02-01 は false', async () => {
        const mockDb = createMockDb({
          activeVersion: { id: 1, dataAsOf: '2026-11-30' },
          rows: [
            {
              registrationNumber: 'T9990000000109',
              sequenceNumber: '1',
              process: '03',
              kind: '2',
              country: '1',
              latest: '0',
              registrationDate: '2023-10-01',
              cancelDate: null,
              expireDate: '2024-12-31',
              legalName: '合成テスト法人109',
              headOfficeAddress: '東京都千代田区',
            },
            {
              registrationNumber: 'T9990000000109',
              sequenceNumber: '2',
              process: '03',
              kind: '2',
              country: '1',
              latest: '1',
              registrationDate: '2025-04-01',
              cancelDate: null,
              expireDate: '2027-01-01',
              legalName: '合成テスト法人109',
              headOfficeAddress: '東京都千代田区',
            },
          ],
        });
        const provider = new DbInvoiceDataProvider(mockDb);
        const result = await provider.lookupByRegistrationNumber('T9990000000109', '2025-02-01');
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.value.status).toBe('registered');
          expect(result.value.was_registered_on_reference_date).toBe(false);
        }
      });
    });
  });
});
