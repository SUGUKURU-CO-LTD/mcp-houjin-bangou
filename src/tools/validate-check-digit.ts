/**
 * T3: validate_corporate_number
 * 法人番号のチェックデジットをローカル検証 (外部通信なし)
 *
 * 根拠 / Source:
 *   docs/plan/corp-check-interface-v1.md §1.4, §3.1, §4, §6.2
 *   国税庁仕様書 第二編 §2.1.3 (13桁・半角数字・チェックデジット付き、モジュラス9 ウェイト1-2方式)
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { normalizeAndValidateCorporateNumber } from '../domain/check-digit.js';
import { getToolAnnotations } from '../domain/tool-annotations.js';
import { createSuccessResponse } from '../lib/tool-response.js';

const InputSchema = z
  .object({
    corporate_number: z
      .string()
      .regex(/^[0-9]{13}$/, '13桁の半角数字を指定してください')
      .describe(
        "13-digit Japanese corporate number string (half-width ASCII digits only, e.g., '9340001026142'); strip hyphens, spaces, full-width digits, or leading 'T' before calling",
      ),
  })
  .strict();

const OutputSchema = z
  .object({
    is_valid_format: z.boolean().describe('True if input matches 13 half-width digits'),
    is_valid_check_digit: z
      .boolean()
      .describe('True if Modulus 9 (weight 1-2) check digit matches the first digit'),
    error_reason: z
      .string()
      .nullable()
      .describe('Validation failure reason code if invalid; null when valid'),
  })
  .strict();

export type ValidateCorporateNumberInput = z.infer<typeof InputSchema>;
export type ValidateCorporateNumberOutput = z.infer<typeof OutputSchema>;

const DESCRIPTION_JA =
  "13桁の法人番号のモジュラス9（ウェイト1-2方式）チェックデジットを外部通信なしで検証します。Offline Modulo-9 (weight 1-2) checksum validator for a 13-digit Japanese corporate_number. Non-13-digit strings (including hyphens, spaces, full-width digits, or a 'T' prefix) fail input schema validation; checksum mismatches return is_valid_check_digit=false with error_reason without throwing. A valid check digit only confirms arithmetic integrity and never proves the corporation exists—call lookup_corporate_by_number to verify existence in NTA public records.";

export function registerValidateCheckDigitTool(server: McpServer): void {
  const annotations = getToolAnnotations('validate_corporate_number', 'web-api');

  server.registerTool(
    'validate_corporate_number',
    {
      title: annotations.title,
      description: DESCRIPTION_JA,
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      annotations: {
        title: annotations.title,
        readOnlyHint: annotations.readOnlyHint,
        destructiveHint: annotations.destructiveHint,
        idempotentHint: annotations.idempotentHint,
        openWorldHint: annotations.openWorldHint,
      },
    },
    async (args) => {
      const { corporate_number } = args;
      const result = normalizeAndValidateCorporateNumber(corporate_number);

      const isValidFormat = /^[0-9]{13}$/.test(corporate_number);
      const isValidCheckDigit = result.isValid;
      const errorReason = result.isValid ? null : result.reason;

      const structuredContent: ValidateCorporateNumberOutput = {
        is_valid_format: isValidFormat,
        is_valid_check_digit: isValidCheckDigit,
        error_reason: errorReason,
      };

      const summary = isValidCheckDigit
        ? `法人番号 ${corporate_number} の検証結果: 形式・チェックデジットともに正常です（※実在を保証するものではありません）。`
        : `法人番号 ${corporate_number} の検証結果: 無効です（理由: ${errorReason ?? '不明'}）。`;

      return createSuccessResponse(summary, structuredContent);
    },
  );
}
