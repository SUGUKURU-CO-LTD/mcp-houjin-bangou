import type { LookupInvoiceIssuerOutput } from '../tools/lookup-invoice-issuer.js';
import type { InvoiceCountryCategory } from '../repository/invoice-repository.js';
import {
  INDIVIDUAL_PRIVACY_NOTICE,
  INVOICE_NOT_FOUND_NOTICE,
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

export interface BuildInvoiceCardOptions {
  surfaceId?: string;
  referenceDate?: string;
}

const INVOICE_STATUS_META: Record<
  LookupInvoiceIssuerOutput['status'],
  { label: string; icon: BasicIconName }
> = {
  registered: { label: '登録有効', icon: 'check' },
  cancelled: { label: '登録取消', icon: 'error' },
  expired: { label: '登録失効', icon: 'warning' },
  not_found: { label: '該当なし（未登録または公表対象外）', icon: 'info' },
};

const BUSINESS_TYPE_LABELS: Record<LookupInvoiceIssuerOutput['business_type'], string> = {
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

export function buildInvoiceCardMessages(
  output: LookupInvoiceIssuerOutput,
  options?: BuildInvoiceCardOptions,
): A2uiMessage[] {
  const surfaceId = options?.surfaceId ?? generateSurfaceId('invoice_card_');
  const statusMeta = INVOICE_STATUS_META[output.status];
  const businessTypeLabel = BUSINESS_TYPE_LABELS[output.business_type];

  // 厳格プライバシーゲート: 個人事業者または不明区分は名称・所在地・国内外区分を一切保持・表示しない
  const canExposeIdentity =
    (output.business_type === 'corporation' || output.business_type === 'other') &&
    output.status !== 'not_found';

  const corporateName = canExposeIdentity ? nonEmptyOrNull(output.corporate_name) : null;
  const locationDisplay = canExposeIdentity
    ? (nonEmptyOrNull(output.location) ?? '公表なし')
    : null;
  const countryLabel =
    canExposeIdentity && output.country !== null ? COUNTRY_LABEL_MAP[output.country] : null;

  const registrationDate = nonEmptyOrNull(output.registration_date);
  const cancellationDate = nonEmptyOrNull(output.cancellation_date);
  const expirationDate = nonEmptyOrNull(output.expiration_date);

  const wasRegistered =
    typeof output.was_registered_on_reference_date === 'boolean'
      ? output.was_registered_on_reference_date
      : null;

  const verdictLabel =
    wasRegistered === null
      ? null
      : wasRegistered
        ? '基準日時点で有効な登録事業者'
        : '基準日時点では有効な登録事業者ではありません';
  const verdictIcon: BasicIconName | null =
    wasRegistered === null ? null : wasRegistered ? 'check' : 'error';

  const dataAsOf = nonEmptyOrNull(output.data_as_of);
  const refDate = nonEmptyOrNull(options?.referenceDate);
  const referenceDateFutureNotice =
    refDate !== null && dataAsOf !== null && refDate > dataAsOf && wasRegistered !== null
      ? `※基準日（${refDate}）はデータ基準日（${dataAsOf}）より後の日付のため、データ基準日以降の登録取消・失効等は反映されていません。`
      : null;

  const isIndividual = output.business_type === 'individual';
  const privacyNotice = isIndividual ? INDIVIDUAL_PRIVACY_NOTICE : null;
  const notFoundNotice = output.status === 'not_found' ? INVOICE_NOT_FOUND_NOTICE : null;

  const corpMatch =
    output.business_type === 'corporation'
      ? /^T([0-9]{13})$/.exec(output.registration_number.trim())
      : null;
  const derivedCorporateNumber = corpMatch?.[1] ?? null;

  const periods = (output.periods ?? [])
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

  const dataModel = {
    invoice: {
      registration_number: output.registration_number,
      status: output.status,
      status_label: statusMeta.label,
      status_icon: statusMeta.icon,
      business_type: output.business_type,
      business_type_label: businessTypeLabel,
      country_label: countryLabel,
      corporate_name: corporateName,
      location_display: locationDisplay,
      registration_date: registrationDate,
      cancellation_date: cancellationDate,
      expiration_date: expirationDate,
      was_registered_on_reference_date: wasRegistered,
      verdict_label: verdictLabel,
      verdict_icon: verdictIcon,
      reference_date_future_notice: referenceDateFutureNotice,
      privacy_notice: privacyNotice,
      not_found_notice: notFoundNotice,
      derived_corporate_number: derivedCorporateNumber,
    },
    periods,
    meta: {
      data_as_of: nonEmptyOrFallback(output.data_as_of, '不明'),
      attribution: nonEmptyOrFallback(
        output.attribution,
        '国税庁インボイス制度適格請求書発行事業者公表サイト',
      ),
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
      children: ['status_icon', 'reg_num_title_text', 'status_badge_text'],
    },
    {
      id: 'status_icon',
      component: 'Icon',
      name: { '@path': '/invoice/status_icon' },
    },
    {
      id: 'reg_num_title_text',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: '## ${/invoice/registration_number}' },
      },
      weight: 1,
    },
    {
      id: 'status_badge_text',
      component: 'Text',
      text: { '@path': '/invoice/status_label' },
      variant: 'caption',
    },
  ];

  if (wasRegistered !== null) {
    mainChildren.push('verdict_row');
    components.push(
      {
        id: 'verdict_row',
        component: 'Row',
        align: 'center',
        children: ['verdict_icon', 'verdict_text'],
      },
      {
        id: 'verdict_icon',
        component: 'Icon',
        name: { '@path': '/invoice/verdict_icon' },
      },
      {
        id: 'verdict_text',
        component: 'Text',
        text: { '@path': '/invoice/verdict_label' },
        weight: 1,
      },
    );
  }

  if (referenceDateFutureNotice !== null) {
    mainChildren.push('future_warning_row');
    components.push(
      {
        id: 'future_warning_row',
        component: 'Row',
        align: 'center',
        children: ['future_warning_icon', 'future_warning_text'],
      },
      {
        id: 'future_warning_icon',
        component: 'Icon',
        name: 'warning',
      },
      {
        id: 'future_warning_text',
        component: 'Text',
        text: { '@path': '/invoice/reference_date_future_notice' },
        weight: 1,
      },
    );
  }

  if (output.status === 'not_found') {
    mainChildren.push('not_found_row');
    components.push(
      {
        id: 'not_found_row',
        component: 'Row',
        align: 'center',
        children: ['not_found_icon', 'not_found_text'],
      },
      {
        id: 'not_found_icon',
        component: 'Icon',
        name: 'info',
      },
      {
        id: 'not_found_text',
        component: 'Text',
        text: { '@path': '/invoice/not_found_notice' },
        weight: 1,
      },
    );
  }

  if (isIndividual) {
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
        text: { '@path': '/invoice/privacy_notice' },
        weight: 1,
      },
    );
  }

  const factsChildren: string[] = ['fact_business_type'];
  components.push({
    id: 'fact_business_type',
    component: 'Text',
    text: {
      '@call': 'formatString',
      args: { value: '事業者区分: ${/invoice/business_type_label}' },
    },
  });

  if (output.status !== 'not_found') {
    if (canExposeIdentity) {
      if (corporateName !== null) {
        factsChildren.push('fact_corporate_name');
        components.push({
          id: 'fact_corporate_name',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '公表名称: ${/invoice/corporate_name}' },
          },
        });
      }
      if (locationDisplay !== null) {
        factsChildren.push('fact_location');
        components.push({
          id: 'fact_location',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '所在地: ${/invoice/location_display}' },
          },
        });
      }
      if (countryLabel !== null) {
        factsChildren.push('fact_country');
        components.push({
          id: 'fact_country',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '国内外区分: ${/invoice/country_label}' },
          },
        });
      }
    }

    if (registrationDate !== null) {
      factsChildren.push('fact_registration_date');
      components.push({
        id: 'fact_registration_date',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '登録年月日: ${/invoice/registration_date}' },
        },
      });
    }

    if (cancellationDate !== null) {
      factsChildren.push('fact_cancellation_date');
      components.push({
        id: 'fact_cancellation_date',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '取消年月日: ${/invoice/cancellation_date}' },
        },
      });
    }

    if (expirationDate !== null) {
      factsChildren.push('fact_expiration_date');
      components.push({
        id: 'fact_expiration_date',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '失効年月日: ${/invoice/expiration_date}' },
        },
      });
    }
  }

  mainChildren.push('facts_column');
  components.push({
    id: 'facts_column',
    component: 'Column',
    children: factsChildren,
  });

  if (periods.length > 0) {
    mainChildren.push('periods_section_title', 'periods_list');
    components.push(
      {
        id: 'periods_section_title',
        component: 'Text',
        text: '### 登録期間履歴',
      },
      {
        id: 'periods_list',
        component: 'List',
        direction: 'vertical',
        children: {
          componentId: 'period_item',
          path: '/periods',
        },
      },
      {
        id: 'period_item',
        component: 'Text',
        text: { '@path': 'range_label' },
      },
    );
  }

  if (output.business_type === 'corporation' && derivedCorporateNumber !== null) {
    mainChildren.push('actions_row');
    components.push(
      {
        id: 'actions_row',
        component: 'Row',
        children: ['drill_corp_btn'],
      },
      {
        id: 'drill_corp_btn',
        component: 'Button',
        child: 'drill_corp_btn_text',
        variant: 'primary',
        action: {
          event: {
            name: 'lookup_corporate_by_number',
            context: {
              corporate_number: { '@path': '/invoice/derived_corporate_number' },
            },
          },
        },
      },
      {
        id: 'drill_corp_btn_text',
        component: 'Text',
        text: '法人情報を照会',
      },
    );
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
        args: { value: 'データ時点: ${/meta/data_as_of}' },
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

export function buildInvoiceCardA2ui(
  output: LookupInvoiceIssuerOutput,
  options?: BuildInvoiceCardOptions,
): A2uiEmbeddedResource {
  const surfaceId = options?.surfaceId ?? generateSurfaceId('invoice_card_');
  const messages = buildInvoiceCardMessages(output, {
    surfaceId,
    ...(options?.referenceDate !== undefined ? { referenceDate: options.referenceDate } : {}),
  });
  return buildA2uiEmbeddedResource('invoice-card', surfaceId, messages);
}
