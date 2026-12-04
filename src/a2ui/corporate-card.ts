import type { LookupByNumberOutput } from '../tools/lookup-by-number.js';
import {
  ADDRESS_OUTDATED_WARNING,
  buildNtaHistoryUrl,
  buildSearchSimilarArgs,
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
} from './types.js';
import { buildA2uiEmbeddedResource, validateA2uiPayload } from './validator.js';

export interface BuildCorporateCardOptions {
  surfaceId?: string;
}

export function buildCorporateCardMessages(
  output: LookupByNumberOutput,
  options?: BuildCorporateCardOptions,
): A2uiMessage[] {
  const surfaceId = options?.surfaceId ?? generateSurfaceId('corp_card_');
  const corp = output.corporation;

  const isClosed = corp.status === 'closed';
  const statusLabel = isClosed ? '閉鎖 (closed)' : '登記中 (active)';
  const statusIcon = isClosed ? 'warning' : 'check';
  const isOutdated = corp.address_may_be_outdated === true;

  const corpName = nonEmptyOrFallback(corp.name, '名称未登録');
  const enName = nonEmptyOrNull(corp.en_name);
  const enAddress = nonEmptyOrNull(corp.en_address);
  const changeDate = nonEmptyOrNull(corp.change_date);
  const processLabel = nonEmptyOrNull(corp.process_label);
  const successorCorpNum = nonEmptyOrNull(corp.successor_corporate_number);

  const dataModel = {
    corporation: {
      corporate_number: corp.corporate_number,
      name: corpName,
      name_kana_display: nonEmptyOrFallback(corp.name_kana, '未登録'),
      legal_type: nonEmptyOrFallback(corp.legal_type, '不明'),
      post_code_display: formatPostalCodeDisplay(corp.post_code),
      location_display: nonEmptyOrFallback(corp.location, '未登録'),
      en_name: enName,
      en_address: enAddress,
      assignment_date_display: nonEmptyOrFallback(corp.assignment_date, '未登録'),
      update_date: nonEmptyOrFallback(corp.update_date, '不明'),
      change_date_display: changeDate ?? '未登録',
      process_label_display: processLabel ?? '未登録',
      status: corp.status,
      status_label: statusLabel,
      status_icon: statusIcon,
      close_date_display: nonEmptyOrFallback(corp.close_date, '不明'),
      close_cause_display: nonEmptyOrFallback(corp.close_cause, '不明'),
      successor_corporate_number: successorCorpNum,
      address_may_be_outdated: isOutdated,
      address_warning: isOutdated ? ADDRESS_OUTDATED_WARNING : null,
    },
    actions: {
      nta_history_url: buildNtaHistoryUrl(corp.corporate_number),
      derived_t_number: `T${corp.corporate_number}`,
      similar_search_name: buildSearchSimilarArgs(corpName).name,
    },
    meta: {
      data_as_of: nonEmptyOrFallback(output.data_as_of, '不明'),
      attribution: nonEmptyOrFallback(output.attribution, '国税庁法人番号公表サイト'),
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
      children: ['status_icon', 'corp_title_text', 'status_badge_text'],
    },
    {
      id: 'status_icon',
      component: 'Icon',
      name: { '@path': '/corporation/status_icon' },
    },
    {
      id: 'corp_title_text',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: '## ${/corporation/name}' },
      },
      weight: 1,
    },
    {
      id: 'status_badge_text',
      component: 'Text',
      text: { '@path': '/corporation/status_label' },
      variant: 'caption',
    },
  ];

  if (enName !== null) {
    mainChildren.push('en_name_text');
    components.push({
      id: 'en_name_text',
      component: 'Text',
      text: { '@path': '/corporation/en_name' },
      variant: 'caption',
    });
  }

  if (isOutdated) {
    mainChildren.push('address_outdated_row');
    components.push(
      {
        id: 'address_outdated_row',
        component: 'Row',
        align: 'center',
        children: ['address_outdated_icon', 'address_outdated_text'],
      },
      {
        id: 'address_outdated_icon',
        component: 'Icon',
        name: 'warning',
      },
      {
        id: 'address_outdated_text',
        component: 'Text',
        text: { '@path': '/corporation/address_warning' },
        weight: 1,
      },
    );
  }

  if (isClosed) {
    const closureChildren: string[] = ['closure_summary_row'];
    mainChildren.push('closure_column');
    components.push(
      {
        id: 'closure_summary_row',
        component: 'Row',
        align: 'center',
        children: ['closure_icon', 'closure_summary_text'],
      },
      {
        id: 'closure_icon',
        component: 'Icon',
        name: 'error',
      },
      {
        id: 'closure_summary_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: {
            value:
              '閉鎖日: ${/corporation/close_date_display} / 事由: ${/corporation/close_cause_display}',
          },
        },
        weight: 1,
      },
    );

    if (successorCorpNum !== null) {
      closureChildren.push('successor_num_text', 'inspect_successor_btn');
      components.push(
        {
          id: 'successor_num_text',
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: '承継先法人番号: ${/corporation/successor_corporate_number}' },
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
                corporate_number: { '@path': '/corporation/successor_corporate_number' },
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
    }

    components.push({
      id: 'closure_column',
      component: 'Column',
      children: closureChildren,
    });
  }

  const factsChildren: string[] = [
    'fact_corporate_number',
    'fact_legal_type',
    'fact_name_kana',
    'fact_post_code',
    'fact_location',
  ];

  components.push(
    {
      id: 'fact_corporate_number',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: '法人番号: ${/corporation/corporate_number}' },
      },
    },
    {
      id: 'fact_legal_type',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: '法人種別: ${/corporation/legal_type}' },
      },
    },
    {
      id: 'fact_name_kana',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: 'フリガナ: ${/corporation/name_kana_display}' },
      },
    },
    {
      id: 'fact_post_code',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: '郵便番号: ${/corporation/post_code_display}' },
      },
    },
    {
      id: 'fact_location',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: '本店所在地: ${/corporation/location_display}' },
      },
    },
  );

  if (enAddress !== null) {
    factsChildren.push('fact_en_address');
    components.push({
      id: 'fact_en_address',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: '英語所在地: ${/corporation/en_address}' },
      },
    });
  }

  factsChildren.push('fact_assignment_date', 'fact_update_date', 'fact_latest_change');

  const changeTemplate =
    changeDate !== null && processLabel !== null
      ? '直近変更: ${/corporation/change_date_display} (${/corporation/process_label_display})'
      : changeDate !== null
        ? '直近変更: ${/corporation/change_date_display}'
        : processLabel !== null
          ? '直近処理区分: ${/corporation/process_label_display}'
          : '直近変更: ${/corporation/change_date_display} / 処理区分: ${/corporation/process_label_display}';

  components.push(
    {
      id: 'fact_assignment_date',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: '指定年月日: ${/corporation/assignment_date_display}' },
      },
    },
    {
      id: 'fact_update_date',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: '最終更新日: ${/corporation/update_date}' },
      },
    },
    {
      id: 'fact_latest_change',
      component: 'Text',
      text: {
        '@call': 'formatString',
        args: { value: changeTemplate },
      },
    },
    {
      id: 'core_facts_column',
      component: 'Column',
      children: factsChildren,
    },
  );

  mainChildren.push('core_facts_column', 'actions_row', 'footer_column');

  components.push(
    {
      id: 'actions_row',
      component: 'Row',
      children: ['action_invoice_btn', 'action_similar_btn', 'action_history_btn'],
    },
    {
      id: 'action_invoice_btn',
      component: 'Button',
      child: 'action_invoice_btn_text',
      variant: 'primary',
      action: {
        event: {
          name: 'lookup_invoice_issuer',
          context: {
            registration_number: { '@path': '/actions/derived_t_number' },
          },
        },
      },
    },
    {
      id: 'action_invoice_btn_text',
      component: 'Text',
      text: 'インボイス登録を確認',
    },
    {
      id: 'action_similar_btn',
      component: 'Button',
      child: 'action_similar_btn_text',
      variant: 'default',
      action: {
        event: {
          name: 'search_corporate_by_name',
          context: {
            name: { '@path': '/actions/similar_search_name' },
          },
        },
      },
    },
    {
      id: 'action_similar_btn_text',
      component: 'Text',
      text: '類似商号を検索',
    },
    {
      id: 'action_history_btn',
      component: 'Button',
      child: 'action_history_btn_text',
      variant: 'borderless',
      action: {
        functionCall: {
          '@call': 'openUrl',
          args: {
            url: { '@path': '/actions/nta_history_url' },
          },
        },
      },
    },
    {
      id: 'action_history_btn_text',
      component: 'Text',
      text: '変更履歴を確認 (国税庁サイト)',
    },
    {
      id: 'footer_column',
      component: 'Column',
      children: ['footer_divider', 'footer_data_as_of', 'footer_attribution'],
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

export function buildCorporateCardA2ui(
  output: LookupByNumberOutput,
  options?: BuildCorporateCardOptions,
): A2uiEmbeddedResource {
  const surfaceId = options?.surfaceId ?? generateSurfaceId('corp_card_');
  const messages = buildCorporateCardMessages(output, { surfaceId });
  return buildA2uiEmbeddedResource('corporate-card', surfaceId, messages);
}
