import type { EnrichCorporateBatchOutput } from '../tools/enrich-corporate-batch.js';
import {
  ADDRESS_OUTDATED_WARNING,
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
import { buildA2uiEmbeddedResource } from './validator.js';

export interface BuildBatchResultsA2uiOptions {
  surfaceId?: string;
}

type BatchItemStatus = EnrichCorporateBatchOutput['items'][number]['status'];
type BatchConfidence = EnrichCorporateBatchOutput['items'][number]['match_confidence'];

interface BatchCandidateData {
  corporate_number: string;
  name: string;
  legal_type: string;
  location: string;
  status_label: string;
}

interface BatchItemData {
  index: number;
  display_number: number;
  input_label: string;
  input_hint_display: string | null;
  status: BatchItemStatus;
  status_label: string;
  match_confidence_label: string;
  matched_summary: string | null;
  notes_summary: string;
  drill_corporate_number: string | null;
  candidates: BatchCandidateData[];
}

function formatBatchStatusLabel(status: BatchItemStatus): string {
  switch (status) {
    case 'matched':
      return '特定完了';
    case 'ambiguous':
      return '候補複数';
    case 'not_found':
      return '該当なし';
    case 'invalid_input':
      return '入力不備';
  }
}

function formatConfidenceLabel(confidence: BatchConfidence): string {
  switch (confidence) {
    case 'exact':
      return '一致度: 完全一致';
    case 'normalized':
      return '一致度: 正規化一致';
    case 'core_or_address':
      return '一致度: コア商号・所在地一致';
    case 'none':
      return '一致度: なし';
  }
}

function formatCorpStatusLabel(status: 'active' | 'closed'): string {
  return status === 'closed' ? '閉鎖 (closed)' : '登記中 (active)';
}

export function buildBatchResultsA2ui(
  output: EnrichCorporateBatchOutput,
  options?: BuildBatchResultsA2uiOptions,
): A2uiEmbeddedResource {
  const surfaceId = nonEmptyOrNull(options?.surfaceId) ?? generateSurfaceId('batch_results_');
  const rawItems = Array.isArray(output.items) ? output.items : [];

  let matchedCount = output.summary_counts?.matched;
  let ambiguousCount = output.summary_counts?.ambiguous;
  let notFoundCount = output.summary_counts?.not_found;
  let invalidInputCount = output.summary_counts?.invalid_input;
  if (
    matchedCount === undefined ||
    ambiguousCount === undefined ||
    notFoundCount === undefined ||
    invalidInputCount === undefined
  ) {
    matchedCount = 0;
    ambiguousCount = 0;
    notFoundCount = 0;
    invalidInputCount = 0;
    for (const item of rawItems) {
      if (item.status === 'matched') matchedCount += 1;
      else if (item.status === 'ambiguous') ambiguousCount += 1;
      else if (item.status === 'not_found') notFoundCount += 1;
      else if (item.status === 'invalid_input') invalidInputCount += 1;
    }
  }
  const totalCount = output.summary_counts?.total ?? rawItems.length;

  const summaryParts = [
    `全 ${totalCount} 社`,
    `特定完了 ${matchedCount}`,
    `候補複数 ${ambiguousCount}`,
    `該当なし ${notFoundCount}`,
  ];
  if (invalidInputCount > 0) {
    summaryParts.push(`入力不備 ${invalidInputCount}`);
  }
  const countsText = summaryParts.join(' ／ ');

  const hasOutdated = rawItems.some(
    (item) =>
      item.corporation?.address_may_be_outdated === true ||
      (Array.isArray(item.candidates) &&
        item.candidates.some((cand) => cand.address_may_be_outdated === true)),
  );
  const addressWarning = hasOutdated ? ADDRESS_OUTDATED_WARNING : null;

  const itemsData: BatchItemData[] = rawItems.map((item, idx) => {
    const itemIndex =
      typeof item.index === 'number' && Number.isInteger(item.index) && item.index >= 0
        ? item.index
        : idx;
    const displayNumber = itemIndex + 1;

    const inputName = nonEmptyOrNull(item.input?.name);
    const inputCorpNum = nonEmptyOrNull(item.input?.corporate_number);
    const inputLabel = inputName ?? inputCorpNum ?? `#${displayNumber}`;

    const addrHint = nonEmptyOrNull(item.input?.address_hint);
    const pref = nonEmptyOrNull(item.input?.prefecture);
    let inputHintDisplay: string | null = null;
    if (addrHint !== null && pref !== null) {
      inputHintDisplay = `${addrHint}（都道府県コード: ${pref}）`;
    } else if (addrHint !== null) {
      inputHintDisplay = `所在地ヒント: ${addrHint}`;
    } else if (pref !== null) {
      inputHintDisplay = `都道府県コード: ${pref}`;
    }

    const corp = item.corporation ?? null;
    const drillCorpNum =
      item.status === 'matched' && corp !== null ? nonEmptyOrNull(corp.corporate_number) : null;

    let matchedSummary: string | null = null;
    if (item.status === 'matched' && corp !== null) {
      const corpName = nonEmptyOrFallback(corp.name, '名称未登録');
      const corpNumber = nonEmptyOrFallback(corp.corporate_number, '不明');
      const postCode = formatPostalCodeDisplay(corp.post_code);
      const location = nonEmptyOrFallback(corp.location, '所在地未登録');
      const corpStatus = formatCorpStatusLabel(corp.status === 'closed' ? 'closed' : 'active');
      matchedSummary = `${corpName}（法人番号: ${corpNumber} / 〒${postCode} ${location} / 状態: ${corpStatus}）`;
    }

    const notesList = Array.isArray(item.notes)
      ? item.notes.map((n) => nonEmptyOrNull(n)).filter((n): n is string => n !== null)
      : [];
    const notesSummary = notesList.join(' / ');

    const candidatesData: BatchCandidateData[] =
      item.status === 'ambiguous' && Array.isArray(item.candidates)
        ? item.candidates.slice(0, 5).map((cand) => ({
            corporate_number: cand.corporate_number,
            name: nonEmptyOrFallback(cand.name, '名称未登録'),
            legal_type: nonEmptyOrFallback(cand.legal_type, '不明'),
            location: nonEmptyOrFallback(cand.location, '所在地未登録'),
            status_label: formatCorpStatusLabel(cand.status === 'closed' ? 'closed' : 'active'),
          }))
        : [];

    return {
      index: itemIndex,
      display_number: displayNumber,
      input_label: inputLabel,
      input_hint_display: inputHintDisplay,
      status: item.status,
      status_label: formatBatchStatusLabel(item.status),
      match_confidence_label: formatConfidenceLabel(item.match_confidence),
      matched_summary: matchedSummary,
      notes_summary: notesSummary,
      drill_corporate_number: drillCorpNum,
      candidates: candidatesData,
    };
  });

  const dataModel = {
    summary: {
      header_text: '法人マスタ一括名寄せ結果',
      counts_text: countsText,
      address_warning: addressWarning,
    },
    items: itemsData,
    meta: {
      data_as_of_display: nonEmptyOrFallback(output.data_as_of, '不明'),
      attribution: nonEmptyOrFallback(output.attribution, ''),
    },
  };

  const components: A2uiComponent[] = [];

  const headerChildren: string[] = ['header_title', 'header_counts'];
  if (addressWarning !== null) {
    headerChildren.push('address_warning_row');
  }

  const itemCardIds =
    itemsData.length > 0
      ? itemsData.map((_, idx) => `batch_item_${idx}_card`)
      : ['empty_items_row'];

  components.push(
    {
      id: 'root',
      component: 'Card',
      child: 'main_column',
    },
    {
      id: 'main_column',
      component: 'Column',
      children: ['header_column', 'items_column', 'footer_column'],
    },
    {
      id: 'header_column',
      component: 'Column',
      children: headerChildren,
    },
    {
      id: 'header_title',
      component: 'Text',
      text: '## 法人マスタ一括名寄せ結果',
    },
    {
      id: 'header_counts',
      component: 'Text',
      text: { '@path': '/summary/counts_text' },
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

  components.push({
    id: 'items_column',
    component: 'Column',
    children: itemCardIds,
  });

  if (itemsData.length === 0) {
    components.push(
      {
        id: 'empty_items_row',
        component: 'Row',
        align: 'center',
        children: ['empty_items_icon', 'empty_items_text'],
      },
      {
        id: 'empty_items_icon',
        component: 'Icon',
        name: 'info',
      },
      {
        id: 'empty_items_text',
        component: 'Text',
        text: '名寄せ対象の項目がありません。',
        weight: 1,
      },
    );
  } else {
    itemsData.forEach((itemData, idx) => {
      const cardId = `batch_item_${idx}_card`;
      const colId = `batch_item_${idx}_col`;
      const headerRowId = `batch_item_${idx}_header_row`;
      const titleId = `batch_item_${idx}_title`;
      const statusId = `batch_item_${idx}_status`;
      const confidenceId = `batch_item_${idx}_confidence`;

      const colChildren: string[] = [headerRowId];

      components.push(
        {
          id: cardId,
          component: 'Card',
          child: colId,
        },
        {
          id: headerRowId,
          component: 'Row',
          align: 'center',
          justify: 'spaceBetween',
          children: [titleId, statusId],
        },
        {
          id: titleId,
          component: 'Text',
          text: {
            '@call': 'formatString',
            args: { value: `#${itemData.display_number} \${/items/${idx}/input_label}` },
          },
          weight: 1,
        },
        {
          id: statusId,
          component: 'Text',
          text: { '@path': `/items/${idx}/status_label` },
          variant: 'caption',
        },
      );

      if (itemData.input_hint_display !== null) {
        const hintId = `batch_item_${idx}_hint`;
        colChildren.push(hintId);
        components.push({
          id: hintId,
          component: 'Text',
          text: { '@path': `/items/${idx}/input_hint_display` },
          variant: 'caption',
        });
      }

      colChildren.push(confidenceId);
      components.push({
        id: confidenceId,
        component: 'Text',
        text: { '@path': `/items/${idx}/match_confidence_label` },
        variant: 'caption',
      });

      if (itemData.matched_summary !== null) {
        const matchedId = `batch_item_${idx}_matched`;
        colChildren.push(matchedId);
        components.push({
          id: matchedId,
          component: 'Text',
          text: { '@path': `/items/${idx}/matched_summary` },
        });
      }

      if (itemData.notes_summary !== '') {
        const notesId = `batch_item_${idx}_notes`;
        colChildren.push(notesId);
        components.push({
          id: notesId,
          component: 'Text',
          text: { '@path': `/items/${idx}/notes_summary` },
          variant: 'caption',
        });
      }

      if (itemData.status === 'matched' && itemData.drill_corporate_number !== null) {
        const btnId = `batch_item_${idx}_drill_btn`;
        const btnTextId = `batch_item_${idx}_drill_btn_text`;
        colChildren.push(btnId);
        components.push(
          {
            id: btnId,
            component: 'Button',
            child: btnTextId,
            variant: 'primary',
            action: {
              event: {
                name: 'lookup_corporate_by_number',
                context: {
                  corporate_number: { '@path': `/items/${idx}/drill_corporate_number` },
                },
              },
            },
          },
          {
            id: btnTextId,
            component: 'Text',
            text: '法人カードを照会',
          },
        );
      } else if (itemData.status === 'ambiguous' && itemData.candidates.length > 0) {
        itemData.candidates.forEach((_, candIdx) => {
          const candRowId = `batch_item_${idx}_cand_${candIdx}_row`;
          const candInfoId = `batch_item_${idx}_cand_${candIdx}_info`;
          const candTitleId = `batch_item_${idx}_cand_${candIdx}_title`;
          const candMetaId = `batch_item_${idx}_cand_${candIdx}_meta`;
          const candBtnId = `batch_item_${idx}_cand_${candIdx}_btn`;
          const candBtnTextId = `batch_item_${idx}_cand_${candIdx}_btn_text`;

          colChildren.push(candRowId);
          components.push(
            {
              id: candRowId,
              component: 'Row',
              align: 'center',
              justify: 'spaceBetween',
              children: [candInfoId, candBtnId],
            },
            {
              id: candInfoId,
              component: 'Column',
              weight: 1,
              children: [candTitleId, candMetaId],
            },
            {
              id: candTitleId,
              component: 'Text',
              text: {
                '@call': 'formatString',
                args: {
                  value: `\${/items/${idx}/candidates/${candIdx}/name}（\${/items/${idx}/candidates/${candIdx}/status_label}）`,
                },
              },
            },
            {
              id: candMetaId,
              component: 'Text',
              text: {
                '@call': 'formatString',
                args: {
                  value: `法人番号: \${/items/${idx}/candidates/${candIdx}/corporate_number} / \${/items/${idx}/candidates/${candIdx}/legal_type} / \${/items/${idx}/candidates/${candIdx}/location}`,
                },
              },
              variant: 'caption',
            },
            {
              id: candBtnId,
              component: 'Button',
              child: candBtnTextId,
              variant: 'default',
              action: {
                event: {
                  name: 'lookup_corporate_by_number',
                  context: {
                    corporate_number: {
                      '@path': `/items/${idx}/candidates/${candIdx}/corporate_number`,
                    },
                  },
                },
              },
            },
            {
              id: candBtnTextId,
              component: 'Text',
              text: 'この候補を照会',
            },
          );
        });
      }

      components.push({
        id: colId,
        component: 'Column',
        children: colChildren,
      });
    });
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

  return buildA2uiEmbeddedResource('batch-results', surfaceId, messages);
}
