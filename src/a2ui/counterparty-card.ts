import type { VerifyCounterpartyOutput } from '../tools/verify-counterparty.js';

type CounterpartyFieldMatchStatus = VerifyCounterpartyOutput['name_match']['status'];
import type { InvoiceCountryCategory } from '../repository/invoice-repository.js';
import {
  ADDRESS_OUTDATED_WARNING,
  INDIVIDUAL_PRIVACY_NOTICE,
  buildNtaHistoryUrl,
  formatPostalCodeDisplay,
  nonEmptyOrFallback,
  nonEmptyOrNull,
} from './shared-helpers.js';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_VERSION,
  generateSurfaceId,
  type A2uiComponent,
  type A2uiEmbeddedResource,
  type A2uiMessage,
  type BasicIconName,
} from './types.js';
import { buildA2uiEmbeddedResource, validateA2uiPayload } from './validator.js';

export interface BuildCounterpartyCardOptions {
  surfaceId?: string;
}

const OVERALL_STATUS_META: Record<
  VerifyCounterpartyOutput['overall_status'],
  { label: string; icon: BasicIconName }
> = {
  verified: { label: '照合一致（公表事実確認済）', icon: 'check' },
  attention_required: { label: '要確認（表記差・留意事項あり）', icon: 'warning' },
  discrepancy_detected: { label: '相違あり（要確認）', icon: 'error' },
  ambiguous: { label: '候補複数（特定不可）', icon: 'warning' },
  not_found: { label: '該当データなし', icon: 'info' },
};

const FIELD_MATCH_LABELS: Record<CounterpartyFieldMatchStatus, string> = {
  exact: '完全一致',
  normalized_match: '正規化一致',
  partial_match: '一部相違（要確認）',
  predecessor_match: '合併前商号と一致',
  mismatch: '不一致',
  not_provided: '未入力',
  not_applicable: '比較対象外',
};

const INVOICE_STATUS_LABELS: Record<VerifyCounterpartyOutput['invoice']['status'], string> = {
  registered: '登録有効',
  cancelled: '登録取消',
  expired: '登録失効',
  not_found: '該当なし（未登録または公表対象外）',
  unavailable: '未照会 (web-apiモード)',
};

const BUSINESS_TYPE_LABELS: Record<VerifyCounterpartyOutput['invoice']['business_type'], string> = {
  corporation: '法人',
  individual: '個人事業者',
  other: '人格のない社団等',
  unknown: '不明',
};

const COUNTRY_LABEL_MAP: Record<InvoiceCountryCategory, string> = {
  domestic: '国内事業者',
  specified_foreign: '特定国外事業者',
  other_foreign: '特定国外事業者以外の国外事業者',
};

function formatPeriodRangeLabel(
  registrationDate: string,
  cancellationDate: string | null,
  expirationDate: string | null,
): string {
  const cancel = nonEmptyOrNull(cancellationDate);
  const expire = nonEmptyOrNull(expirationDate);
  const endLabel = cancel ? `${cancel}（取消）` : expire ? `${expire}（失効）` : '継続中';
  return `${registrationDate} 〜 ${endLabel}`;
}

interface NormalizedFieldMatch {
  status: CounterpartyFieldMatchStatus;
  label: string;
  input_value_display: string | null;
  official_value_display: string | null;
  differences_text: string;
}

function normalizeFieldMatch(
  field: VerifyCounterpartyOutput['name_match'],
  maskPii: boolean,
): NormalizedFieldMatch {
  if (maskPii) {
    return {
      status: 'not_applicable',
      label: FIELD_MATCH_LABELS.not_applicable,
      input_value_display: null,
      official_value_display: null,
      differences_text: '',
    };
  }
  const diffs = (field.differences ?? [])
    .map((d) => d.trim())
    .filter((d) => d.length > 0)
    .join(' ／ ');
  return {
    status: field.status,
    label: FIELD_MATCH_LABELS[field.status],
    input_value_display: nonEmptyOrFallback(field.input_value, '（未指定）'),
    official_value_display: nonEmptyOrFallback(field.official_value, '（該当なし）'),
    differences_text: diffs,
  };
}

export function buildCounterpartyCardMessages(
  output: VerifyCounterpartyOutput,
  options?: BuildCounterpartyCardOptions,
): A2uiMessage[] {
  const surfaceId = options?.surfaceId ?? generateSurfaceId('counterparty_card_');

  const isIndividual = output.invoice.business_type === 'individual';
  const shouldMaskPii =
    isIndividual ||
    (output.corporate_resolution === 'not_applicable' &&
      output.invoice.business_type === 'unknown');

  const overallMeta = OVERALL_STATUS_META[output.overall_status];

  const safeInput = {
    name: shouldMaskPii ? null : nonEmptyOrNull(output.input.name),
    address: shouldMaskPii ? null : nonEmptyOrNull(output.input.address),
    corporate_number: nonEmptyOrNull(output.input.corporate_number),
    registration_number: nonEmptyOrNull(output.input.registration_number),
    reference_date: nonEmptyOrNull(output.input.reference_date),
  };

  const corpRaw = !shouldMaskPii ? output.corporation : null;
  const corpModel = corpRaw
    ? {
        corporate_number: corpRaw.corporate_number,
        name: nonEmptyOrFallback(corpRaw.name, '名称未登録'),
        name_kana_display: nonEmptyOrFallback(corpRaw.name_kana, '未登録'),
        en_name: nonEmptyOrNull(corpRaw.en_name),
        en_address: nonEmptyOrNull(corpRaw.en_address),
        legal_type: nonEmptyOrFallback(corpRaw.legal_type, '不明'),
        location_display: nonEmptyOrFallback(corpRaw.location, '未登録'),
        post_code_display: formatPostalCodeDisplay(corpRaw.post_code),
        status: corpRaw.status,
        status_label: corpRaw.status === 'closed' ? '閉鎖 (closed)' : '登記中 (active)',
        close_date_display: nonEmptyOrFallback(corpRaw.close_date, '不明'),
        close_cause_display: nonEmptyOrFallback(corpRaw.close_cause, '不明'),
        successor_corporate_number: nonEmptyOrNull(corpRaw.successor_corporate_number),
        address_may_be_outdated: corpRaw.address_may_be_outdated === true,
        address_warning: corpRaw.address_may_be_outdated === true ? ADDRESS_OUTDATED_WARNING : null,
        nta_history_url: buildNtaHistoryUrl(corpRaw.corporate_number),
      }
    : null;

  const succRaw = !shouldMaskPii ? output.successor_corporation : null;
  const successorModel = succRaw
    ? {
        corporate_number: succRaw.corporate_number,
        name: nonEmptyOrFallback(succRaw.name, '名称未登録'),
        status_label: succRaw.status === 'closed' ? '閉鎖 (closed)' : '登記中 (active)',
      }
    : null;

  const predRaw = !shouldMaskPii ? output.predecessor_corporation : null;
  const predecessorModel = predRaw
    ? {
        corporate_number: predRaw.corporate_number,
        name: nonEmptyOrFallback(predRaw.name, '名称未登録'),
        close_date_display: nonEmptyOrFallback(predRaw.close_date, '不明'),
      }
    : null;

  const canExposeInvoiceIdentity =
    !shouldMaskPii &&
    (output.invoice.business_type === 'corporation' || output.invoice.business_type === 'other') &&
    output.invoice.status !== 'not_found' &&
    output.invoice.status !== 'unavailable';

  const invCorporateName = canExposeInvoiceIdentity
    ? nonEmptyOrNull(output.invoice.corporate_name)
    : null;
  const invLocationDisplay = canExposeInvoiceIdentity
    ? nonEmptyOrNull(output.invoice.location)
    : null;
  const invCountryLabel =
    canExposeInvoiceIdentity && output.invoice.country !== null
      ? COUNTRY_LABEL_MAP[output.invoice.country]
      : null;

  const invRegDate = nonEmptyOrNull(output.invoice.registration_date);
  const invCancelDate = nonEmptyOrNull(output.invoice.cancellation_date);
  const invExpireDate = nonEmptyOrNull(output.invoice.expiration_date);
  const invQueriedNumber = nonEmptyOrNull(output.invoice.queried_registration_number);

  const wasRegistered =
    typeof output.invoice.was_registered_on_reference_date === 'boolean'
      ? output.invoice.was_registered_on_reference_date
      : null;
  const invVerdictLabel =
    wasRegistered === null
      ? null
      : wasRegistered
        ? '基準日時点で有効な登録事業者'
        : '基準日時点では有効な登録事業者ではありません';

  const invoicePeriods = (output.invoice.periods ?? [])
    .map((p) => {
      const reg = nonEmptyOrNull(p.registration_date);
      if (reg === null) return null;
      return {
        reg,
        range_label: formatPeriodRangeLabel(reg, p.cancellation_date, p.expiration_date),
      };
    })
    .filter((item): item is { reg: string; range_label: string } => item !== null)
    .sort((a, b) => a.reg.localeCompare(b.reg))
    .map(({ range_label }) => ({ range_label }));

  const invoiceModel = {
    lookup_source: output.invoice.lookup_source,
    queried_registration_number: invQueriedNumber,
    status: output.invoice.status,
    status_label: INVOICE_STATUS_LABELS[output.invoice.status],
    business_type: output.invoice.business_type,
    business_type_label: BUSINESS_TYPE_LABELS[output.invoice.business_type],
    country_label: invCountryLabel,
    corporate_name: invCorporateName,
    location_display: invLocationDisplay,
    registration_date: invRegDate,
    cancellation_date: invCancelDate,
    expiration_date: invExpireDate,
    verdict_label: invVerdictLabel,
    periods_count: invoicePeriods.length,
  };

  const nameMatchModel = normalizeFieldMatch(output.name_match, shouldMaskPii);
  const addressMatchModel = normalizeFieldMatch(output.address_match, shouldMaskPii);

  const findings = (output.findings ?? [])
    .map((f) => f.trim())
    .filter((f) => f.length > 0)
    .map((text) => ({ text }));

  const candidates = shouldMaskPii
    ? []
    : (output.candidates ?? []).map((c) => ({
        corporate_number: c.corporate_number,
        name: nonEmptyOrFallback(c.name, '名称未登録'),
        legal_type: nonEmptyOrFallback(c.legal_type, '不明'),
        location: nonEmptyOrFallback(c.location, '未登録'),
        status_label: c.status === 'closed' ? '閉鎖 (closed)' : '登記中 (active)',
      }));

  const corpDataAsOf = nonEmptyOrNull(output.corporate_data_as_of);
  const invDataAsOf = nonEmptyOrNull(output.invoice_data_as_of);
  const primaryDataAsOf = nonEmptyOrNull(output.data_as_of) ?? corpDataAsOf ?? invDataAsOf;
  const asOfParts: string[] = [];
  if (corpDataAsOf !== null) asOfParts.push(`法人: ${corpDataAsOf}`);
  if (invDataAsOf !== null) asOfParts.push(`インボイス: ${invDataAsOf}`);
  const dataAsOfDisplay =
    asOfParts.length > 0 ? asOfParts.join(' ／ ') : (primaryDataAsOf ?? '不明');

  const refAfterAsOf = output.reference_date_after_data_as_of === true;
  const referenceDateFutureNotice = refAfterAsOf
    ? `※基準日（${safeInput.reference_date ?? '指定日'}）はインボイス公表データ時点（${invDataAsOf ?? primaryDataAsOf ?? '不明'}）より後の日付のため、データ時点以降の登録取消・失効等は反映されていません。`
    : null;

  const heading =
    corpModel?.name ??
    invCorporateName ??
    (isIndividual ? '取引先突合結果（個人事業者）' : null) ??
    safeInput.name ??
    safeInput.registration_number ??
    safeInput.corporate_number ??
    '取引先突合結果';

  const individualPrivacyNotice = isIndividual ? INDIVIDUAL_PRIVACY_NOTICE : null;

  const dataModel = {
    summary: {
      heading,
      overall_status: output.overall_status,
      overall_label: overallMeta.label,
      overall_icon: overallMeta.icon,
      corporate_resolution: output.corporate_resolution,
      individual_privacy_notice: individualPrivacyNotice,
      reference_date_after_data_as_of: refAfterAsOf,
      reference_date_future_notice: referenceDateFutureNotice,
    },
    input: safeInput,
    name_match: nameMatchModel,
    address_match: addressMatchModel,
    corporation: corpModel,
    successor: successorModel,
    predecessor: predecessorModel,
    invoice: invoiceModel,
    invoice_periods: invoicePeriods,
    findings,
    candidates,
    meta: {
      corporate_data_as_of: corpDataAsOf,
      invoice_data_as_of: invDataAsOf,
      data_as_of_display: dataAsOfDisplay,
      attribution: nonEmptyOrFallback(output.attribution, '国税庁公表データ'),
      tax_disclaimer: nonEmptyOrFallback(
        output.tax_disclaimer,
        '本ツールは国税庁の公表事実のみを提供するものであり、税務相談や仕入税額控除の可否判断を行うものではありません。',
      ),
    },
  };

  const mainChildren: string[] = ['header_row'];
  const components: A2uiComponent[] = [
    {
      id: 'root',
      component: 'Card',
      child: 'main_column',
    },
    {
      id: 'header_row',
      component: 'Row',
      align: 'center',
      children: ['overall_icon', 'heading_text', 'overall_label_text'],
    },
    {
      id: 'overall_icon',
      component: 'Icon',
      name: { '@path': '/summary/overall_icon' },
    },
    {
      id: 'heading_text',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: '## ${/summary/heading}' },
      },
      weight: 1,
    },
    {
      id: 'overall_label_text',
      component: 'Text',
      text: { '@path': '/summary/overall_label' },
      variant: 'caption',
    },
  ];

  if (individualPrivacyNotice !== null) {
    mainChildren.push('privacy_notice_row');
    components.push(
      {
        id: 'privacy_notice_row',
        component: 'Row',
        align: 'center',
        children: ['privacy_notice_icon', 'privacy_notice_text'],
      },
      {
        id: 'privacy_notice_icon',
        component: 'Icon',
        name: 'lock',
      },
      {
        id: 'privacy_notice_text',
        component: 'Text',
        text: { '@path': '/summary/individual_privacy_notice' },
        weight: 1,
      },
    );
  }

  if (refAfterAsOf && referenceDateFutureNotice !== null) {
    mainChildren.push('future_notice_row');
    components.push(
      {
        id: 'future_notice_row',
        component: 'Row',
        align: 'center',
        children: ['future_notice_icon', 'future_notice_text'],
      },
      {
        id: 'future_notice_icon',
        component: 'Icon',
        name: 'warning',
      },
      {
        id: 'future_notice_text',
        component: 'Text',
        text: { '@path': '/summary/reference_date_future_notice' },
        weight: 1,
      },
    );
  }

  if (findings.length > 0) {
    mainChildren.push('findings_title', 'findings_list');
    components.push(
      {
        id: 'findings_title',
        component: 'Text',
        text: '### 確認事項・検出された表記差',
      },
      {
        id: 'findings_list',
        component: 'List',
        direction: 'vertical',
        children: {
          componentId: 'finding_item',
          path: '/findings',
        },
      },
      {
        id: 'finding_item',
        component: 'Row',
        align: 'center',
        children: ['finding_item_icon', 'finding_item_text'],
      },
      {
        id: 'finding_item_icon',
        component: 'Icon',
        name: 'warning',
      },
      {
        id: 'finding_item_text',
        component: 'Text',
        text: { '@path': 'text' },
        weight: 1,
      },
    );
  }

  const shouldShowFieldMatch =
    !shouldMaskPii &&
    (nameMatchModel.status !== 'not_applicable' || addressMatchModel.status !== 'not_applicable') &&
    !(
      nameMatchModel.status === 'not_provided' &&
      addressMatchModel.status === 'not_provided' &&
      corpModel === null
    );

  if (shouldShowFieldMatch) {
    const matchChildren: string[] = ['field_match_title'];
    components.push({
      id: 'field_match_title',
      component: 'Text',
      text: '### 商号・所在地突合結果',
    });

    if (nameMatchModel.status !== 'not_applicable') {
      matchChildren.push('name_match_summary', 'name_match_values');
      components.push(
        {
          id: 'name_match_summary',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '商号照合: ${/name_match/label}' },
          },
        },
        {
          id: 'name_match_values',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: {
              value:
                '入力: ${/name_match/input_value_display} → 公表: ${/name_match/official_value_display}',
            },
          },
          variant: 'caption',
        },
      );
      if (nameMatchModel.differences_text !== '') {
        matchChildren.push('name_match_diffs');
        components.push({
          id: 'name_match_diffs',
          component: 'Text',
          text: { '@path': '/name_match/differences_text' },
          variant: 'caption',
        });
      }
    }

    if (addressMatchModel.status !== 'not_applicable') {
      matchChildren.push('address_match_summary', 'address_match_values');
      components.push(
        {
          id: 'address_match_summary',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '所在地照合: ${/address_match/label}' },
          },
        },
        {
          id: 'address_match_values',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: {
              value:
                '入力: ${/address_match/input_value_display} → 公表: ${/address_match/official_value_display}',
            },
          },
          variant: 'caption',
        },
      );
      if (addressMatchModel.differences_text !== '') {
        matchChildren.push('address_match_diffs');
        components.push({
          id: 'address_match_diffs',
          component: 'Text',
          text: { '@path': '/address_match/differences_text' },
          variant: 'caption',
        });
      }
    }

    mainChildren.push('field_match_column');
    components.push({
      id: 'field_match_column',
      component: 'Column',
      children: matchChildren,
    });
  }

  if (corpModel !== null) {
    const corpChildren: string[] = [
      'corp_info_title',
      'corp_name_text',
      'corp_kana_text',
      'corp_number_text',
      'corp_legal_type_text',
      'corp_post_code_text',
      'corp_location_text',
      'corp_status_text',
    ];

    components.push(
      {
        id: 'corp_info_title',
        component: 'Text',
        text: '### 公表法人情報',
      },
      {
        id: 'corp_name_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '正式商号: ${/corporation/name}' },
        },
      },
      {
        id: 'corp_kana_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: 'フリガナ: ${/corporation/name_kana_display}' },
        },
      },
      {
        id: 'corp_number_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '法人番号: ${/corporation/corporate_number}' },
        },
      },
      {
        id: 'corp_legal_type_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '法人種別: ${/corporation/legal_type}' },
        },
      },
      {
        id: 'corp_post_code_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '郵便番号: ${/corporation/post_code_display}' },
        },
      },
      {
        id: 'corp_location_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '本店所在地: ${/corporation/location_display}' },
        },
      },
      {
        id: 'corp_status_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '法人状態: ${/corporation/status_label}' },
        },
      },
    );

    if (corpModel.en_name !== null) {
      corpChildren.push('corp_en_name_text');
      components.push({
        id: 'corp_en_name_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '英語表記: ${/corporation/en_name}' },
        },
        variant: 'caption',
      });
    }

    if (corpModel.en_address !== null) {
      corpChildren.push('corp_en_address_text');
      components.push({
        id: 'corp_en_address_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '英語所在地: ${/corporation/en_address}' },
        },
        variant: 'caption',
      });
    }

    if (corpModel.address_may_be_outdated && corpModel.address_warning !== null) {
      corpChildren.push('corp_address_warning_row');
      components.push(
        {
          id: 'corp_address_warning_row',
          component: 'Row',
          align: 'center',
          children: ['corp_address_warning_icon', 'corp_address_warning_text'],
        },
        {
          id: 'corp_address_warning_icon',
          component: 'Icon',
          name: 'warning',
        },
        {
          id: 'corp_address_warning_text',
          component: 'Text',
          text: { '@path': '/corporation/address_warning' },
          weight: 1,
        },
      );
    }

    if (corpModel.status === 'closed') {
      corpChildren.push('corp_closure_text');
      components.push({
        id: 'corp_closure_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: {
            value:
              '閉鎖日: ${/corporation/close_date_display} / 事由: ${/corporation/close_cause_display}',
          },
        },
      });
    }

    corpChildren.push('corp_history_btn');
    components.push(
      {
        id: 'corp_history_btn',
        component: 'Button',
        child: 'corp_history_btn_text',
        variant: 'borderless',
        action: {
          functionCall: {
            '@call': 'openUrl',
            args: {
              url: { '@path': '/corporation/nta_history_url' },
            },
          },
        },
      },
      {
        id: 'corp_history_btn_text',
        component: 'Text',
        text: '変更履歴を確認 (国税庁サイト)',
      },
    );

    mainChildren.push('corp_info_column');
    components.push({
      id: 'corp_info_column',
      component: 'Column',
      children: corpChildren,
    });
  }

  const hasSuccessorNumOnly =
    successorModel === null && corpModel?.successor_corporate_number !== null && corpModel !== null;
  if (successorModel !== null || predecessorModel !== null || hasSuccessorNumOnly) {
    const lineageChildren: string[] = ['lineage_title'];
    components.push({
      id: 'lineage_title',
      component: 'Text',
      text: '### 合併・承継情報',
    });

    if (successorModel !== null) {
      lineageChildren.push('successor_info_text', 'inspect_successor_btn');
      components.push(
        {
          id: 'successor_info_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: {
              value:
                '承継先法人: ${/successor/name}（法人番号: ${/successor/corporate_number} / ${/successor/status_label}）',
            },
          },
        },
        {
          id: 'inspect_successor_btn',
          component: 'Button',
          child: 'inspect_successor_btn_text',
          variant: 'default',
          action: {
            event: {
              name: 'lookup_corporate_by_number',
              context: {
                corporate_number: { '@path': '/successor/corporate_number' },
              },
            },
          },
        },
        {
          id: 'inspect_successor_btn_text',
          component: 'Text',
          text: '承継先法人を照会',
        },
      );
    } else if (hasSuccessorNumOnly) {
      lineageChildren.push('successor_num_only_text', 'inspect_successor_num_btn');
      components.push(
        {
          id: 'successor_num_only_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '承継先法人番号: ${/corporation/successor_corporate_number}' },
          },
        },
        {
          id: 'inspect_successor_num_btn',
          component: 'Button',
          child: 'inspect_successor_num_btn_text',
          variant: 'default',
          action: {
            event: {
              name: 'lookup_corporate_by_number',
              context: {
                corporate_number: { '@path': '/corporation/successor_corporate_number' },
              },
            },
          },
        },
        {
          id: 'inspect_successor_num_btn_text',
          component: 'Text',
          text: '承継先法人を照会',
        },
      );
    }

    if (predecessorModel !== null) {
      lineageChildren.push('predecessor_info_text', 'inspect_predecessor_btn');
      components.push(
        {
          id: 'predecessor_info_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: {
              value:
                '合併承継元（旧法人）: ${/predecessor/name}（法人番号: ${/predecessor/corporate_number} / 閉鎖日: ${/predecessor/close_date_display}）',
            },
          },
        },
        {
          id: 'inspect_predecessor_btn',
          component: 'Button',
          child: 'inspect_predecessor_btn_text',
          variant: 'default',
          action: {
            event: {
              name: 'lookup_corporate_by_number',
              context: {
                corporate_number: { '@path': '/predecessor/corporate_number' },
              },
            },
          },
        },
        {
          id: 'inspect_predecessor_btn_text',
          component: 'Text',
          text: '旧法人を照会',
        },
      );
    }

    mainChildren.push('lineage_column');
    components.push({
      id: 'lineage_column',
      component: 'Column',
      children: lineageChildren,
    });
  }

  if (candidates.length > 0) {
    mainChildren.push('candidates_title', 'candidates_list');
    components.push(
      {
        id: 'candidates_title',
        component: 'Text',
        text: '### 候補法人一覧',
      },
      {
        id: 'candidates_list',
        component: 'List',
        direction: 'vertical',
        children: {
          componentId: 'candidate_card',
          path: '/candidates',
        },
      },
      {
        id: 'candidate_card',
        component: 'Card',
        child: 'candidate_card_col',
      },
      {
        id: 'candidate_card_col',
        component: 'Column',
        children: [
          'candidate_name_text',
          'candidate_meta_text',
          'candidate_location_text',
          'candidate_drill_btn',
        ],
      },
      {
        id: 'candidate_name_text',
        component: 'Text',
        text: { '@path': 'name' },
      },
      {
        id: 'candidate_meta_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '法人番号: ${corporate_number} / ${legal_type} / ${status_label}' },
        },
        variant: 'caption',
      },
      {
        id: 'candidate_location_text',
        component: 'Text',
        text: { '@path': 'location' },
        variant: 'caption',
      },
      {
        id: 'candidate_drill_btn',
        component: 'Button',
        child: 'candidate_drill_btn_text',
        variant: 'default',
        action: {
          event: {
            name: 'lookup_corporate_by_number',
            context: {
              corporate_number: { '@path': 'corporate_number' },
            },
          },
        },
      },
      {
        id: 'candidate_drill_btn_text',
        component: 'Text',
        text: 'この候補を照会',
      },
    );
  }

  if (invoiceModel.lookup_source !== 'not_performed') {
    const invoiceChildren: string[] = ['invoice_section_title'];
    components.push({
      id: 'invoice_section_title',
      component: 'Text',
      text: '### 適格請求書（インボイス）確認結果',
    });

    if (invoiceModel.lookup_source === 'unavailable_in_web_api') {
      if (invQueriedNumber !== null) {
        invoiceChildren.push('invoice_queried_num_text');
        components.push({
          id: 'invoice_queried_num_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '登録番号: ${/invoice/queried_registration_number}' },
          },
        });
      }
      invoiceChildren.push('invoice_unavailable_text');
      components.push({
        id: 'invoice_unavailable_text',
        component: 'Text',
        text: 'ローカル web-api モードではインボイス公表DB未接続のため未照会です（ホスト版または DATA_SOURCE=db をご利用ください）。',
      });
    } else {
      if (invQueriedNumber !== null) {
        invoiceChildren.push('invoice_queried_num_text');
        components.push({
          id: 'invoice_queried_num_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '登録番号: ${/invoice/queried_registration_number}' },
          },
        });
      }

      invoiceChildren.push('invoice_status_text', 'invoice_business_type_text');
      components.push(
        {
          id: 'invoice_status_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '登録状態: ${/invoice/status_label}' },
          },
        },
        {
          id: 'invoice_business_type_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '事業者区分: ${/invoice/business_type_label}' },
          },
        },
      );

      if (invCountryLabel !== null) {
        invoiceChildren.push('invoice_country_text');
        components.push({
          id: 'invoice_country_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '国内外区分: ${/invoice/country_label}' },
          },
        });
      }

      if (canExposeInvoiceIdentity && invCorporateName !== null) {
        invoiceChildren.push('invoice_corp_name_text');
        components.push({
          id: 'invoice_corp_name_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '公表名称: ${/invoice/corporate_name}' },
          },
        });
      }

      if (canExposeInvoiceIdentity && invLocationDisplay !== null) {
        invoiceChildren.push('invoice_location_text');
        components.push({
          id: 'invoice_location_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '公表所在地: ${/invoice/location_display}' },
          },
        });
      }

      if (invRegDate !== null) {
        invoiceChildren.push('invoice_reg_date_text');
        components.push({
          id: 'invoice_reg_date_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '登録年月日: ${/invoice/registration_date}' },
          },
        });
      }

      if (invCancelDate !== null) {
        invoiceChildren.push('invoice_cancel_date_text');
        components.push({
          id: 'invoice_cancel_date_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '取消年月日: ${/invoice/cancellation_date}' },
          },
        });
      }

      if (invExpireDate !== null) {
        invoiceChildren.push('invoice_expire_date_text');
        components.push({
          id: 'invoice_expire_date_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '失効年月日: ${/invoice/expiration_date}' },
          },
        });
      }

      if (invVerdictLabel !== null) {
        invoiceChildren.push('invoice_verdict_text');
        components.push({
          id: 'invoice_verdict_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '基準日判定: ${/invoice/verdict_label}' },
          },
        });
      }

      if (invoicePeriods.length > 0) {
        invoiceChildren.push('invoice_periods_list');
        components.push(
          {
            id: 'invoice_periods_list',
            component: 'List',
            direction: 'vertical',
            children: {
              componentId: 'invoice_period_item',
              path: '/invoice_periods',
            },
          },
          {
            id: 'invoice_period_item',
            component: 'Text',
            text: { '@path': 'range_label' },
            variant: 'caption',
          },
        );
      }
    }

    mainChildren.push('invoice_column');
    components.push({
      id: 'invoice_column',
      component: 'Column',
      children: invoiceChildren,
    });
  }

  mainChildren.push('footer_column');
  components.push(
    {
      id: 'footer_column',
      component: 'Column',
      children: ['footer_divider', 'footer_data_as_of', 'footer_attribution', 'footer_disclaimer'],
    },
    {
      id: 'footer_divider',
      component: 'Divider',
      axis: 'horizontal',
    },
    {
      id: 'footer_data_as_of',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: 'データ時点: ${/meta/data_as_of_display}' },
      },
      variant: 'caption',
    },
    {
      id: 'footer_attribution',
      component: 'Text',
      text: { '@path': '/meta/attribution' },
      variant: 'caption',
    },
    {
      id: 'footer_disclaimer',
      component: 'Text',
      text: { '@path': '/meta/tax_disclaimer' },
      variant: 'caption',
    },
    {
      id: 'main_column',
      component: 'Column',
      children: mainChildren,
    },
  );

  const messages: A2uiMessage[] = [
    {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId,
        catalogId: A2UI_BASIC_CATALOG_ID,
      },
    },
    {
      version: A2UI_VERSION,
      updateComponents: {
        surfaceId,
        components,
      },
    },
    {
      version: A2UI_VERSION,
      updateDataModel: {
        surfaceId,
        path: '/',
        value: dataModel,
      },
    },
  ];

  return validateA2uiPayload(messages);
}

export function buildCounterpartyCardA2ui(
  output: VerifyCounterpartyOutput,
  options?: BuildCounterpartyCardOptions,
): A2uiEmbeddedResource {
  const surfaceId = options?.surfaceId ?? generateSurfaceId('counterparty_card_');
  const messages = buildCounterpartyCardMessages(output, { surfaceId });
  return buildA2uiEmbeddedResource('counterparty-card', surfaceId, messages);
}
