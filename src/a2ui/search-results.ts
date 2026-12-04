import type { SearchByNameOutput } from '../tools/search-by-name.js';
import {
  ADDRESS_OUTDATED_WARNING,
  extractQueryContextFromCursor,
  nonEmptyOrFallback,
  nonEmptyOrNull,
  type SearchQueryContext,
} from './shared-helpers.js';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_VERSION,
  generateSurfaceId,
  type A2uiComponent,
  type A2uiEmbeddedResource,
  type A2uiMessage,
  type DataBinding,
} from './types.js';
import { buildA2uiEmbeddedResource } from './validator.js';

export interface BuildSearchResultsA2uiOptions {
  surfaceId?: string;
  queryContext?: SearchQueryContext;
}

interface SearchResultRowData {
  corporate_number: string;
  name: string;
  en_name_display: string;
  legal_type: string;
  location_display: string;
  update_date: string;
  status: 'active' | 'closed';
  status_label: string;
}

export function buildSearchResultsA2ui(
  output: SearchByNameOutput,
  options?: BuildSearchResultsA2uiOptions,
): A2uiEmbeddedResource {
  const surfaceId = nonEmptyOrNull(options?.surfaceId) ?? generateSurfaceId('search_results_');

  const rawResults = Array.isArray(output.results) ? output.results : [];
  const totalCount =
    typeof output.total_count === 'number' && Number.isFinite(output.total_count)
      ? output.total_count
      : null;

  const countText =
    totalCount !== null
      ? `全 ${totalCount} 件中 ${rawResults.length} 件を表示`
      : `${rawResults.length} 件を表示`;

  const hasOutdated = rawResults.some((item) => item.address_may_be_outdated === true);
  const addressWarning = hasOutdated ? ADDRESS_OUTDATED_WARNING : null;

  const nextCursor = nonEmptyOrNull(output.next_cursor);
  const hasNextPage = nextCursor !== null;

  const resolvedContext = hasNextPage
    ? (options?.queryContext ?? extractQueryContextFromCursor(nextCursor, rawResults.length))
    : null;

  const nextName = hasNextPage ? nonEmptyOrNull(resolvedContext?.name) : null;
  const nextPrefecture = hasNextPage ? nonEmptyOrNull(resolvedContext?.prefecture) : null;
  const nextLimit =
    hasNextPage &&
    typeof resolvedContext?.limit === 'number' &&
    Number.isInteger(resolvedContext.limit) &&
    resolvedContext.limit >= 1
      ? resolvedContext.limit
      : null;

  const rows: SearchResultRowData[] = rawResults.map((item) => {
    const status: 'active' | 'closed' = item.status === 'closed' ? 'closed' : 'active';
    const enName = nonEmptyOrNull(item.en_name);
    return {
      corporate_number: item.corporate_number,
      name: nonEmptyOrFallback(item.name, '名称未登録'),
      en_name_display: enName !== null ? `英語表記: ${enName}` : '英語表記: なし',
      legal_type: nonEmptyOrFallback(item.legal_type, '不明'),
      location_display: nonEmptyOrFallback(item.location, '所在地未登録'),
      update_date: nonEmptyOrFallback(item.update_date, '不明'),
      status,
      status_label: status === 'closed' ? '閉鎖 (closed)' : '登記中 (active)',
    };
  });

  const dataModel = {
    summary: {
      count_text: countText,
      address_warning: addressWarning,
      has_next_page: hasNextPage,
      next_cursor: nextCursor,
      next_name: nextName,
      next_prefecture: nextPrefecture,
      next_limit: nextLimit,
    },
    results: rows,
    meta: {
      data_as_of: nonEmptyOrFallback(output.data_as_of, '不明'),
      attribution: nonEmptyOrFallback(output.attribution, ''),
    },
  };

  const components: A2uiComponent[] = [];

  const headerChildren: string[] = ['header_title', 'header_count'];
  if (addressWarning !== null) {
    headerChildren.push('address_warning_row');
  }

  const mainChildren: string[] = ['header_column'];
  if (rows.length > 0) {
    mainChildren.push('results_list');
  } else {
    mainChildren.push('empty_notice_row');
  }
  if (hasNextPage) {
    mainChildren.push('pagination_row');
  }
  mainChildren.push('footer_column');

  components.push(
    {
      id: 'root',
      component: 'Card',
      child: 'main_column',
    },
    {
      id: 'main_column',
      component: 'Column',
      children: mainChildren,
    },
    {
      id: 'header_column',
      component: 'Column',
      children: headerChildren,
    },
    {
      id: 'header_title',
      component: 'Text',
      text: '## 法人名検索結果',
    },
    {
      id: 'header_count',
      component: 'Text',
      text: { '@path': '/summary/count_text' },
      variant: 'caption',
    },
  );

  if (addressWarning !== null) {
    components.push(
      {
        id: 'address_warning_row',
        component: 'Row',
        align: 'center',
        children: ['address_warning_icon', 'address_warning_text'],
      },
      {
        id: 'address_warning_icon',
        component: 'Icon',
        name: 'warning',
      },
      {
        id: 'address_warning_text',
        component: 'Text',
        text: { '@path': '/summary/address_warning' },
        variant: 'caption',
        weight: 1,
      },
    );
  }

  if (rows.length > 0) {
    components.push(
      {
        id: 'results_list',
        component: 'List',
        direction: 'vertical',
        children: {
          componentId: 'result_card',
          path: '/results',
        },
      },
      {
        id: 'result_card',
        component: 'Card',
        child: 'result_card_column',
      },
      {
        id: 'result_card_column',
        component: 'Column',
        children: [
          'result_header_row',
          'result_meta_text',
          'result_location_text',
          'result_en_name_text',
          'result_detail_btn',
        ],
      },
      {
        id: 'result_header_row',
        component: 'Row',
        align: 'center',
        justify: 'spaceBetween',
        children: ['result_title_text', 'result_status_text'],
      },
      {
        id: 'result_title_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '#${@index(offset: 1)} ${name}' },
        },
        weight: 1,
      },
      {
        id: 'result_status_text',
        component: 'Text',
        text: { '@path': 'status_label' },
        variant: 'caption',
      },
      {
        id: 'result_meta_text',
        component: 'Text',
        text: {
          '@call': 'formatString',
          args: { value: '法人番号: ${corporate_number} / ${legal_type}' },
        },
        variant: 'caption',
      },
      {
        id: 'result_location_text',
        component: 'Text',
        text: { '@path': 'location_display' },
      },
      {
        id: 'result_en_name_text',
        component: 'Text',
        text: { '@path': 'en_name_display' },
        variant: 'caption',
      },
      {
        id: 'result_detail_btn',
        component: 'Button',
        child: 'result_detail_btn_text',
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
        id: 'result_detail_btn_text',
        component: 'Text',
        text: '詳細を確認',
      },
    );
  } else {
    components.push(
      {
        id: 'empty_notice_row',
        component: 'Row',
        align: 'center',
        children: ['empty_notice_icon', 'empty_notice_text'],
      },
      {
        id: 'empty_notice_icon',
        component: 'Icon',
        name: 'info',
      },
      {
        id: 'empty_notice_text',
        component: 'Text',
        text: '一致する法人は見つかりませんでした。検索語や都道府県条件を変更して再試行してください。',
        weight: 1,
      },
    );
  }

  if (hasNextPage) {
    const paginationContext: Record<string, DataBinding> = {
      ...(nextName !== null ? { name: { '@path': '/summary/next_name' } } : {}),
      ...(nextPrefecture !== null ? { prefecture: { '@path': '/summary/next_prefecture' } } : {}),
      ...(nextLimit !== null ? { limit: { '@path': '/summary/next_limit' } } : {}),
      cursor: { '@path': '/summary/next_cursor' },
    };

    components.push(
      {
        id: 'pagination_row',
        component: 'Row',
        justify: 'end',
        children: ['next_page_btn'],
      },
      {
        id: 'next_page_btn',
        component: 'Button',
        child: 'next_page_btn_text',
        variant: 'primary',
        action: {
          event: {
            name: 'search_corporate_by_name_next',
            context: paginationContext,
          },
        },
      },
      {
        id: 'next_page_btn_text',
        component: 'Text',
        text: '次のページを取得',
      },
    );
  }

  components.push(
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

  return buildA2uiEmbeddedResource('search-results', surfaceId, messages);
}
