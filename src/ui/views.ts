/**
 * MCP Apps Interactive Multi-View Controller (`corporate-card` & `search-results`).
 *
 * Uses strictly safe DOM creation (`document.createElement` + `textContent`) and
 * CSSOM property setters so air-gapped CSP (`style-src 'sha256-...'`, `font-src data:`,
 * `require-trusted-types-for 'script'`) holds without violations.
 */

import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiDisplayMode,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import { executeCopyInteraction, type DocumentWithPermissionsPolicy } from './clipboard';
import {
  buildBatchEnrichArgsFromOutput,
  buildBatchEnrichTsv,
  buildBatchResultsViewModel,
  buildCorporateCardViewModel,
  buildCorporateMasterCopyText,
  buildCounterpartyCardViewModel,
  buildInvoiceCardViewModel,
  buildLookupByNumberArgs,
  buildLookupInvoiceArgs,
  buildNtaHistoryUrl,
  buildPaginatedSearchArgs,
  buildSearchResultsViewModel,
  buildSearchSimilarArgs,
  buildVerificationAuditCopyText,
  buildVerifyCounterpartyArgs,
  extractQueryContextFromCursor,
  extractReferenceDateFromContent,
  extractSearchQueryFromContent,
  extractToolErrorViewModel,
  inferUiToolNameFromArgs,
  isBatchEnrichOutput,
  isInvoiceOutput,
  isVerifyCounterpartyOutput,
  type BatchEnrichUiOutput,
  type BatchStatusFilter,
  type CorporateCardViewModel,
  type InvoiceCardViewModel,
  type InvoiceRegistrationPeriod,
  type LookupCorporateOutput,
  type LookupInvoiceOutput,
  type SearchCorporateOutput,
  type SearchQueryContext,
  type SearchResultsViewModel,
  type ToolErrorViewModel,
  type VerifyCounterpartyUiOutput,
} from './shared';

function isReducedMotionPreferred(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

function runWithViewTransition(updateDom: () => void, afterFinish?: () => void): void {
  const docWithVt = document as Document & {
    startViewTransition?: (cb: () => void) => { finished?: Promise<unknown> };
  };
  if (typeof docWithVt.startViewTransition === 'function' && !isReducedMotionPreferred()) {
    try {
      const transition = docWithVt.startViewTransition(() => {
        updateDom();
      });
      if (transition?.finished && typeof transition.finished.finally === 'function') {
        void transition.finished.finally(() => {
          afterFinish?.();
        });
      } else {
        afterFinish?.();
      }
      return;
    } catch {
      // Fall back to immediate DOM update if startViewTransition throws.
    }
  }
  updateDom();
  afterFinish?.();
}

export type DefaultUiMode = 'corporate-card' | 'search-results';

export interface McpUiBootstrapOptions {
  name: string;
  version: string;
  defaultMode: DefaultUiMode;
}

type StatusFilter = 'all' | 'active' | 'closed';

interface SearchPageSnapshot {
  output: SearchCorporateOutput;
  cursorUsed: string | null;
}

type ViewState =
  | {
      kind: 'corporate-card';
      output: LookupCorporateOutput;
      inlineInvoice?: {
        output?: LookupInvoiceOutput;
        referenceDate: string;
        error?: ToolErrorViewModel;
      };
    }
  | {
      kind: 'invoice-card';
      output: LookupInvoiceOutput;
      referenceDate: string;
    }
  | {
      kind: 'counterparty-card';
      output: VerifyCounterpartyUiOutput;
    }
  | {
      kind: 'search-results';
      output: SearchCorporateOutput;
      queryContext: SearchQueryContext | null;
      pageHistory: SearchPageSnapshot[];
      filter: StatusFilter;
    }
  | {
      kind: 'batch-results';
      output: BatchEnrichUiOutput;
      filter: BatchStatusFilter;
    }
  | {
      kind: 'error';
      error: ToolErrorViewModel;
    }
  | {
      kind: 'cancelled';
      reason: string | null;
    };

interface HistoryEntry {
  state: ViewState;
  backLabel: string;
  focusSelector?: string;
  scrollY: number;
}

interface LastToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export async function bootstrapMcpUiApp(options: McpUiBootstrapOptions): Promise<App> {
  const app = new App(
    { name: options.name, version: options.version },
    { availableDisplayModes: ['inline', 'fullscreen'] },
  );
  const root = document.getElementById('app');

  const activeTimers = new Set<ReturnType<typeof setTimeout>>();
  let inFlightAbort: AbortController | null = null;
  let hasReceivedResult = false;
  let currentState: ViewState | null = null;
  let historyStack: HistoryEntry[] = [];
  let lastToolCall: LastToolCall | null = null;
  let pendingToolInput: LastToolCall | null = null;
  let pendingSearchContext: SearchQueryContext | null = null;
  let currentDisplayMode: McpUiDisplayMode = 'inline';
  let canFullscreen = false;
  let displayModeRequestSeq = 0;
  let lastAnnouncedCopyMessage = '';

  function clearTimers(): void {
    for (const t of activeTimers) {
      clearTimeout(t);
    }
    activeTimers.clear();
  }

  function abortInFlight(): void {
    if (inFlightAbort) {
      inFlightAbort.abort();
      inFlightAbort = null;
    }
  }

  function nextAbortSignal(): AbortSignal {
    abortInFlight();
    inFlightAbort = new AbortController();
    return inFlightAbort.signal;
  }

  function applyHostContext(ctx: McpUiHostContext | undefined): void {
    if (!ctx) return;
    if (ctx.theme !== undefined) {
      applyDocumentTheme(ctx.theme);
    }
    if (ctx.styles?.variables !== undefined) {
      applyHostStyleVariables(ctx.styles.variables);
    }
    if (ctx.safeAreaInsets !== undefined) {
      const docEl = document.documentElement;
      docEl.style.setProperty('--safe-area-top', `${ctx.safeAreaInsets.top}px`);
      docEl.style.setProperty('--safe-area-right', `${ctx.safeAreaInsets.right}px`);
      docEl.style.setProperty('--safe-area-bottom', `${ctx.safeAreaInsets.bottom}px`);
      docEl.style.setProperty('--safe-area-left', `${ctx.safeAreaInsets.left}px`);
    }
    const prevCanFullscreen = canFullscreen;
    const prevMode = currentDisplayMode;
    if (ctx.displayMode !== undefined) {
      displayModeRequestSeq += 1;
      currentDisplayMode = ctx.displayMode;
      document.documentElement.dataset['displayMode'] = ctx.displayMode;
    }
    if (ctx.availableDisplayModes !== undefined) {
      canFullscreen = ctx.availableDisplayModes.includes('fullscreen');
    }
    if ((prevCanFullscreen !== canFullscreen || prevMode !== currentDisplayMode) && currentState) {
      renderCurrentState(false);
    }
  }

  function canCallServerTools(): boolean {
    const caps = app.getHostCapabilities();
    return caps === undefined || caps.serverTools !== undefined;
  }

  function canOpenLinks(): boolean {
    return app.getHostCapabilities()?.openLinks !== undefined;
  }

  async function syncModelContext(
    summaryText: string,
    structured: Record<string, unknown>,
  ): Promise<void> {
    const mc = app.getHostCapabilities()?.updateModelContext;
    if (!mc) return;
    try {
      const payload: {
        content?: Array<{ type: 'text'; text: string }>;
        structuredContent?: Record<string, unknown>;
      } = {};
      if (mc.text !== undefined) {
        payload.content = [{ type: 'text', text: summaryText }];
      }
      if (mc.structuredContent !== undefined) {
        payload.structuredContent = structured;
      }
      if (payload.content !== undefined || payload.structuredContent !== undefined) {
        await app.updateModelContext(payload);
      }
    } catch {
      // Ignore host context sync rejections so UI interactions remain uninterrupted.
    }
  }

  const copyTipTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();

  function clearButtonCopyState(button: HTMLButtonElement, tip: HTMLElement): void {
    const prevTimer = copyTipTimers.get(button);
    if (prevTimer !== undefined) {
      clearTimeout(prevTimer);
      activeTimers.delete(prevTimer);
      copyTipTimers.delete(button);
    }
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');
    tip.textContent = '';
  }

  function reportCopySuccess(button: HTMLButtonElement, tip: HTMLElement): void {
    clearButtonCopyState(button, tip);
    let msg = 'コピーしました';
    if (msg === lastAnnouncedCopyMessage) {
      msg += '\u00A0';
    }
    lastAnnouncedCopyMessage = msg;
    button.setAttribute('data-copied', '');
    requestAnimationFrame(() => {
      if (!button.isConnected || !button.hasAttribute('data-copied')) return;
      tip.textContent = msg;
    });
    const timer = setTimeout(() => {
      activeTimers.delete(timer);
      copyTipTimers.delete(button);
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      tip.textContent = '';
    }, 2000);
    activeTimers.add(timer);
    copyTipTimers.set(button, timer);
  }

  function createCopyControl(
    id: string,
    label: string,
    textToCopy: string,
    ariaLabel?: string,
  ): HTMLElement {
    const group = document.createElement('span');
    group.className = 'copy-group';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = id;
    btn.className = 'btn-secondary';
    btn.textContent = label;
    if (ariaLabel !== undefined) {
      btn.setAttribute('aria-label', ariaLabel);
    }

    const tip = document.createElement('span');
    tip.className = 'copy-tip';
    tip.setAttribute('role', 'status');

    btn.addEventListener('click', () => {
      void executeCopyInteraction({
        doc: document as DocumentWithPermissionsPolicy,
        nav: navigator,
        hostCapabilities: app.getHostCapabilities(),
        anchor: group.closest('.actions') ?? group,
        triggerButton: btn,
        sourceLabel: label,
        text: textToCopy,
        onCopied: () => reportCopySuccess(btn, tip),
        onFallback: () => clearButtonCopyState(btn, tip),
      });
    });

    group.append(btn, tip);
    return group;
  }

  function appendFact(dl: HTMLDListElement, label: string, value: string | Node): void {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    if (typeof value === 'string') {
      dd.textContent = value;
    } else {
      dd.appendChild(value);
    }
    dl.append(dt, dd);
  }

  function createStatusPill(className: string, glyph: string, label: string): HTMLSpanElement {
    const span = document.createElement('span');
    span.className = `status ${className}`;
    const g = document.createElement('span');
    g.className = 'status-glyph';
    g.setAttribute('aria-hidden', 'true');
    g.textContent = glyph;
    span.append(g, document.createTextNode(label));
    return span;
  }

  function createTopBar(): HTMLElement | null {
    const topEntry = historyStack[historyStack.length - 1];
    if (!topEntry && !canFullscreen) return null;

    const bar = document.createElement('nav');
    bar.className = 'top-bar';
    bar.setAttribute('aria-label', '表示ナビゲーション');

    if (topEntry) {
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.id = 'nav-back';
      backBtn.className = 'btn-ghost';
      backBtn.textContent = `← ${topEntry.backLabel}`;
      backBtn.addEventListener('click', () => {
        const popped = historyStack.pop();
        if (!popped) return;
        abortInFlight();
        clearTimers();
        const prevKind = currentState?.kind;
        currentState = popped.state;
        const restoreScrollAndFocus = (): void => {
          window.scrollTo({ top: popped.scrollY, behavior: 'instant' as ScrollBehavior });
          if (popped.focusSelector) {
            try {
              const target = root?.querySelector<HTMLElement>(popped.focusSelector);
              target?.focus();
            } catch {
              // Ignore malformed focus restoration selectors safely.
            }
          }
        };
        renderCurrentState(false, prevKind !== popped.state.kind, restoreScrollAndFocus);
      });
      bar.appendChild(backBtn);
    } else {
      bar.appendChild(document.createElement('span'));
    }

    if (canFullscreen) {
      const modeBtn = document.createElement('button');
      modeBtn.type = 'button';
      modeBtn.id = 'toggle-display-mode';
      modeBtn.className = 'btn-ghost';
      const nextMode: McpUiDisplayMode =
        currentDisplayMode === 'fullscreen' ? 'inline' : 'fullscreen';
      modeBtn.textContent = currentDisplayMode === 'fullscreen' ? '通常表示に戻す' : '全画面で表示';
      modeBtn.addEventListener('click', () => {
        const reqSeq = ++displayModeRequestSeq;
        void (async () => {
          try {
            const res = await app.requestDisplayMode({ mode: nextMode });
            if (reqSeq !== displayModeRequestSeq) return;
            currentDisplayMode = res.mode;
            document.documentElement.dataset['displayMode'] = res.mode;
            renderCurrentState(false);
          } catch {
            // Host denied display mode switch.
          }
        })();
      });
      bar.appendChild(modeBtn);
    }

    return bar;
  }

  function pushHistoryAndTransition(
    nextState: ViewState,
    backLabel: string,
    focusSelector?: string,
  ): void {
    const prevKind = currentState?.kind;
    if (currentState !== null) {
      historyStack.push({
        state: currentState,
        backLabel,
        focusSelector,
        scrollY: window.scrollY,
      });
    }
    currentState = nextState;
    renderCurrentState(true, prevKind !== nextState.kind);
  }

  function createCountryPill(vm: InvoiceCardViewModel): HTMLSpanElement | null {
    if (
      (vm.business_type !== 'corporation' && vm.business_type !== 'other') ||
      vm.country === null ||
      vm.country_label === null
    ) {
      return null;
    }
    const className = vm.country === 'specified_foreign' ? 'excluded' : 'neutral';
    const glyph = vm.country === 'specified_foreign' ? '▲' : '●';
    return createStatusPill(className, glyph, vm.country_label);
  }

  function isDateInPeriod(period: InvoiceRegistrationPeriod, referenceDate: string): boolean {
    if (referenceDate === '') return false;
    const afterOrOnReg = referenceDate >= period.registration_date;
    const beforeCancel =
      period.cancellation_date === null || referenceDate < period.cancellation_date;
    const beforeExpire = period.expiration_date === null || referenceDate < period.expiration_date;
    return afterOrOnReg && beforeCancel && beforeExpire;
  }

  function formatPeriodText(period: InvoiceRegistrationPeriod): string {
    const endLabel = period.cancellation_date
      ? `${period.cancellation_date}（取消）`
      : period.expiration_date
        ? `${period.expiration_date}（失効）`
        : '継続中';
    return `${period.registration_date} 〜 ${endLabel}`;
  }

  function createPeriodTimelineElement(
    periods: InvoiceRegistrationPeriod[],
    referenceDate: string,
  ): HTMLElement {
    const details = document.createElement('details');
    details.className = 'period-details';
    details.setAttribute('open', '');

    const summary = document.createElement('summary');
    summary.textContent = `登録期間履歴（${periods.length}件）`;
    details.appendChild(summary);

    const list = document.createElement('ol');
    list.className = 'period-timeline';
    for (const p of periods) {
      const li = document.createElement('li');
      const matched = isDateInPeriod(p, referenceDate);
      li.className = matched ? 'period-item is-reference-match' : 'period-item';

      const rangeSpan = document.createElement('span');
      rangeSpan.className = 'tabular';
      rangeSpan.textContent = formatPeriodText(p);
      li.appendChild(rangeSpan);

      if (matched) {
        const badge = document.createElement('span');
        badge.className = 'period-match-badge';
        badge.textContent = '基準日該当';
        li.appendChild(badge);
      }
      list.appendChild(li);
    }
    details.appendChild(list);
    return details;
  }

  function createInvoiceHelpDisclosure(idPrefix: string): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'help-popover-wrap';

    const popoverId = `${idPrefix}-help-popover`;
    const btnId = `${idPrefix}-help-btn`;
    const supportsPopover =
      typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype;

    const triggerBtn = document.createElement('button');
    triggerBtn.type = 'button';
    triggerBtn.id = btnId;
    triggerBtn.className = 'btn-ghost help-popover-trigger';
    triggerBtn.textContent = '基準日の判定・データ時点について';

    const panel = document.createElement('div');
    panel.id = popoverId;
    panel.className = 'help-popover';
    panel.setAttribute('role', 'note');

    const titleP = document.createElement('p');
    titleP.className = 'help-popover-title';
    titleP.textContent = '基準日の判定・データ時点について';
    panel.appendChild(titleP);

    const helpLines = [
      '基準日指定時は、公表された各登録期間（登録年月日 ≦ 基準日 ＜ 取消・失効年月日）に該当するかを表示します。',
      '基準日がデータ時点より後の場合、データ時点以降の登録取消・失効等は反映されていません。',
      '本表示は公表事実の確認に限られ、税理士法第2条に定める税務相談・仕入税額控除の判断は行いません。',
    ];
    for (const line of helpLines) {
      const p = document.createElement('p');
      p.className = 'help-popover-body';
      p.textContent = line;
      panel.appendChild(p);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-ghost help-popover-close';
    closeBtn.textContent = '閉じる';
    panel.appendChild(closeBtn);

    if (supportsPopover) {
      panel.setAttribute('popover', 'auto');
      triggerBtn.setAttribute('popovertarget', popoverId);
      closeBtn.setAttribute('popovertarget', popoverId);
      closeBtn.setAttribute('popovertargetaction', 'hide');
      closeBtn.addEventListener('click', () => {
        triggerBtn.focus();
      });
    } else {
      panel.setAttribute('hidden', '');
      triggerBtn.setAttribute('aria-expanded', 'false');
      triggerBtn.setAttribute('aria-controls', popoverId);
      triggerBtn.addEventListener('click', () => {
        const isHidden = panel.hasAttribute('hidden');
        if (isHidden) {
          panel.removeAttribute('hidden');
          triggerBtn.setAttribute('aria-expanded', 'true');
        } else {
          panel.setAttribute('hidden', '');
          triggerBtn.setAttribute('aria-expanded', 'false');
        }
      });
      closeBtn.addEventListener('click', () => {
        panel.setAttribute('hidden', '');
        triggerBtn.setAttribute('aria-expanded', 'false');
        triggerBtn.focus();
      });
    }

    wrap.append(triggerBtn, panel);
    return wrap;
  }

  function renderLoadingSkeleton(message: string): void {
    if (root === null) return;
    clearTimers();
    const wrap = document.createElement('section');
    wrap.className = 'skeleton-panel';
    wrap.setAttribute('aria-busy', 'true');

    const p = document.createElement('p');
    p.className = 'loading';
    p.textContent = message;

    const l1 = document.createElement('div');
    l1.className = 'skeleton-line short';
    const l2 = document.createElement('div');
    l2.className = 'skeleton-line medium';
    const l3 = document.createElement('div');
    l3.className = 'skeleton-line';

    wrap.append(p, l1, l2, l3);
    root.replaceChildren(wrap);
  }

  function createFooter(
    attribution: string | null,
    taxDisclaimer?: string | null,
  ): HTMLElement | null {
    if (attribution === null && (taxDisclaimer === undefined || taxDisclaimer === null)) {
      return null;
    }
    const footer = document.createElement('footer');
    if (taxDisclaimer !== undefined && taxDisclaimer !== null) {
      const discP = document.createElement('p');
      discP.className = 'disclaimer';
      discP.textContent = taxDisclaimer;
      footer.appendChild(discP);
    }
    if (attribution !== null) {
      const attrP = document.createElement('p');
      attrP.className = 'attribution';
      attrP.textContent = attribution;
      footer.appendChild(attrP);
    }
    return footer;
  }

  async function executeDrillCorporate(
    corporateNumber: string,
    backLabel: string,
    focusSelector?: string,
  ): Promise<void> {
    const signal = nextAbortSignal();
    renderLoadingSkeleton(`法人番号 ${corporateNumber} の公表情報を取得しています...`);
    try {
      const res = await app.callServerTool(
        {
          name: 'lookup_corporate_by_number',
          arguments: buildLookupByNumberArgs(corporateNumber),
        },
        { signal },
      );
      if (signal.aborted) return;
      if (res.isError) {
        const errVm = extractToolErrorViewModel(res) ?? {
          code: 'INTERNAL_ERROR',
          message: '詳細情報の取得に失敗しました。',
          is_data_unavailable: false,
          is_rate_limited: false,
          is_not_found: false,
          is_invalid_input: false,
        };
        pushHistoryAndTransition({ kind: 'error', error: errVm }, backLabel, focusSelector);
        return;
      }
      const output = (res.structuredContent ?? {}) as LookupCorporateOutput;
      const vm = buildCorporateCardViewModel(output);
      pushHistoryAndTransition({ kind: 'corporate-card', output }, backLabel, focusSelector);
      if (vm) {
        const extraMeta = [
          vm.en_name ? `英語表記: ${vm.en_name}` : '',
          vm.assignment_date ? `指定年月日: ${vm.assignment_date}` : '',
        ]
          .filter(Boolean)
          .join(', ');
        void syncModelContext(
          `ユーザーが法人カードを表示中: ${vm.name}（法人番号: ${vm.corporate_number}, 状態: ${vm.status_badge.label}${extraMeta ? `, ${extraMeta}` : ''}, データ時点: ${vm.data_as_of ?? '不明'}）`,
          { viewed_corporation: vm },
        );
      }
    } catch (err) {
      if (signal.aborted) return;
      pushHistoryAndTransition(
        {
          kind: 'error',
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : '詳細情報の取得に失敗しました。',
            is_data_unavailable: false,
            is_rate_limited: false,
            is_not_found: false,
            is_invalid_input: false,
          },
        },
        backLabel,
        focusSelector,
      );
    }
  }

  async function executeSimilarSearch(name: string): Promise<void> {
    const args = buildSearchSimilarArgs(name);
    const queryName = args.name;
    const signal = nextAbortSignal();
    renderLoadingSkeleton(`「${queryName}」の類似商号を検索しています...`);
    try {
      const res = await app.callServerTool(
        {
          name: 'search_corporate_by_name',
          arguments: args,
        },
        { signal },
      );
      if (signal.aborted) return;
      if (res.isError) {
        const errVm = extractToolErrorViewModel(res) ?? {
          code: 'INTERNAL_ERROR',
          message: '検索に失敗しました。',
          is_data_unavailable: false,
          is_rate_limited: false,
          is_not_found: false,
          is_invalid_input: false,
        };
        pushHistoryAndTransition(
          { kind: 'error', error: errVm },
          '法人カードに戻る',
          '#search-similar',
        );
        return;
      }
      const output = (res.structuredContent ?? {}) as SearchCorporateOutput;
      pushHistoryAndTransition(
        {
          kind: 'search-results',
          output,
          queryContext: { name: queryName },
          pageHistory: [],
          filter: 'all',
        },
        '法人カードに戻る',
        '#search-similar',
      );
      const searchVm = buildSearchResultsViewModel(output);
      void syncModelContext(`ユーザーが類似商号「${queryName}」を検索: ${searchVm.summary_text}`, {
        search_query: queryName,
        returned_count: searchVm.returned_count,
        total_count: searchVm.total_count,
      });
    } catch (err) {
      if (signal.aborted) return;
      pushHistoryAndTransition(
        {
          kind: 'error',
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : '検索に失敗しました。',
            is_data_unavailable: false,
            is_rate_limited: false,
            is_not_found: false,
            is_invalid_input: false,
          },
        },
        '法人カードに戻る',
        '#search-similar',
      );
    }
  }

  async function executeInlineInvoiceCheck(
    corpState: Extract<ViewState, { kind: 'corporate-card' }>,
    corporateNumber: string,
    referenceDate: string,
    statusSlot: HTMLElement,
  ): Promise<void> {
    const signal = nextAbortSignal();
    statusSlot.textContent = `登録番号 T${corporateNumber} のインボイス公表情報を照会しています...`;
    try {
      const res = await app.callServerTool(
        {
          name: 'lookup_invoice_issuer',
          arguments: buildLookupInvoiceArgs(corporateNumber, referenceDate),
        },
        { signal },
      );
      if (signal.aborted || currentState !== corpState) return;
      if (res.isError) {
        const errVm = extractToolErrorViewModel(res);
        corpState.inlineInvoice = {
          referenceDate,
          error: errVm ?? {
            code: 'INTERNAL_ERROR',
            message: 'インボイス照会に失敗しました。',
            is_data_unavailable: false,
            is_rate_limited: false,
            is_not_found: false,
            is_invalid_input: false,
          },
        };
        renderCurrentState(false);
        return;
      }
      const invOutput = (res.structuredContent ?? {}) as LookupInvoiceOutput;
      corpState.inlineInvoice = {
        output: invOutput,
        referenceDate,
      };
      renderCurrentState(false);
      const invVm = buildInvoiceCardViewModel(invOutput);
      if (invVm) {
        const extraMeta = [
          invVm.country_label ? `国内外区分: ${invVm.country_label}` : '',
          invVm.periods.length > 0 ? `登録期間数: ${invVm.periods.length}` : '',
          referenceDate ? `基準日: ${referenceDate}` : '',
        ]
          .filter(Boolean)
          .join(', ');
        void syncModelContext(
          `ユーザーが適格請求書発行事業者情報を確認: ${invVm.registration_number} (${invVm.status_badge.label}${extraMeta ? `, ${extraMeta}` : ''}, データ時点: ${invVm.data_as_of ?? '不明'})`,
          { verified_invoice_issuer: invVm, reference_date: referenceDate || null },
        );
      }
    } catch (err) {
      if (signal.aborted || currentState !== corpState) return;
      corpState.inlineInvoice = {
        referenceDate,
        error: {
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'インボイス照会に失敗しました。',
          is_data_unavailable: false,
          is_rate_limited: false,
          is_not_found: false,
          is_invalid_input: false,
        },
      };
      renderCurrentState(false);
    }
  }

  function renderInlineInvoiceSummary(
    invVm: InvoiceCardViewModel,
    referenceDate: string,
  ): HTMLElement {
    const box = document.createElement('div');
    box.className = 'invoice-inline-card';

    const top = document.createElement('div');
    top.className = 'header';
    const title = document.createElement('h2');
    title.textContent = `適格請求書発行事業者 公表情報 (${invVm.registration_number})`;
    const badge = createStatusPill(
      invVm.status_badge.className,
      invVm.status_badge.glyph,
      invVm.status_badge.label,
    );
    top.append(title, badge);
    box.appendChild(top);

    if (invVm.not_found_notice !== null) {
      const note = document.createElement('p');
      note.className = 'notice-box';
      note.textContent = invVm.not_found_notice;
      box.appendChild(note);
    }

    const dl = document.createElement('dl');
    dl.className = 'facts';
    const code = document.createElement('code');
    code.textContent = invVm.registration_number;
    appendFact(dl, '登録番号', code);
    appendFact(dl, '事業者区分', invVm.business_type_label);
    const countryPill = createCountryPill(invVm);
    if (countryPill !== null) {
      appendFact(dl, '国内外区分', countryPill);
    }
    if (invVm.periods.length > 1) {
      appendFact(dl, '登録期間履歴', createPeriodTimelineElement(invVm.periods, referenceDate));
    } else {
      const regDate = invVm.periods[0]?.registration_date ?? invVm.registration_date;
      const cancelDate = invVm.periods[0]?.cancellation_date ?? invVm.cancellation_date;
      const expireDate = invVm.periods[0]?.expiration_date ?? invVm.expiration_date;
      if (regDate !== null) {
        appendFact(dl, '登録年月日', regDate);
      }
      if (cancelDate !== null) {
        appendFact(dl, '取消年月日', cancelDate);
      }
      if (expireDate !== null) {
        appendFact(dl, '失効年月日', expireDate);
      }
    }
    if (invVm.reference_date_verdict !== null) {
      const verdictPill = createStatusPill(
        invVm.reference_date_verdict.className,
        invVm.reference_date_verdict.glyph,
        `${referenceDate ? `${referenceDate}: ` : ''}${invVm.reference_date_verdict.label}`,
      );
      appendFact(dl, '基準日判定', verdictPill);
    }
    if (invVm.data_as_of !== null) {
      appendFact(dl, 'データ時点', invVm.data_as_of);
    }
    box.appendChild(dl);

    box.appendChild(createInvoiceHelpDisclosure('inline-invoice'));

    if (referenceDate !== '' && invVm.data_as_of !== null && referenceDate > invVm.data_as_of) {
      const horizonWarn = document.createElement('p');
      horizonWarn.className = 'address-warning';
      horizonWarn.textContent = `※基準日（${referenceDate}）はデータ時点（${invVm.data_as_of}）より後の日付のため、データ時点以降の登録取消・失効等は反映されていません。`;
      box.appendChild(horizonWarn);
    }

    const actionRow = document.createElement('div');
    actionRow.className = 'actions';
    actionRow.appendChild(
      createCopyControl(
        'copy-inline-invoice',
        '登録番号 (T番号) をコピー',
        invVm.registration_number,
      ),
    );
    box.appendChild(actionRow);

    const footer = createFooter(invVm.attribution, invVm.tax_disclaimer);
    if (footer !== null) {
      box.appendChild(footer);
    }
    return box;
  }

  function buildCorporateCardElement(
    state: Extract<ViewState, { kind: 'corporate-card' }>,
    focusHeading: boolean,
  ): HTMLElement {
    const vm: CorporateCardViewModel | null = buildCorporateCardViewModel(state.output);
    if (vm === null) {
      const empty = document.createElement('section');
      empty.className = 'empty-state';
      const p = document.createElement('p');
      p.textContent = '該当する法人情報がありません。';
      empty.appendChild(p);
      return empty;
    }

    const card = document.createElement('article');
    card.className = 'surface-card';

    const header = document.createElement('section');
    header.className = 'header';

    const titleWrap = document.createElement('div');
    const h1 = document.createElement('h1');
    h1.textContent = vm.name;
    if (focusHeading) {
      h1.tabIndex = -1;
    }
    titleWrap.appendChild(h1);

    if (vm.name_kana !== null) {
      const kanaP = document.createElement('p');
      kanaP.className = 'kana';
      kanaP.textContent = vm.name_kana;
      titleWrap.appendChild(kanaP);
    }

    if (vm.en_name !== null) {
      const enP = document.createElement('p');
      enP.className = 'en-name';
      enP.textContent = vm.en_name;
      titleWrap.appendChild(enP);
    }

    const statusPill = createStatusPill(
      vm.status_badge.className,
      vm.status === 'closed' ? '■' : '●',
      vm.status_badge.label,
    );
    header.append(titleWrap, statusPill);

    const facts = document.createElement('dl');
    facts.className = 'facts';

    const codeEl = document.createElement('code');
    codeEl.textContent = vm.corporate_number;
    appendFact(facts, '法人番号', codeEl);
    appendFact(facts, '法人種別', vm.legal_type);

    if (vm.address_warning !== null) {
      const locWrap = document.createElement('div');
      const locText = document.createElement('span');
      locText.textContent = vm.location;
      const warnP = document.createElement('p');
      warnP.className = 'address-warning';
      const warnGlyph = document.createElement('span');
      warnGlyph.setAttribute('aria-hidden', 'true');
      warnGlyph.textContent = '▲ ';
      warnP.append(warnGlyph, document.createTextNode(vm.address_warning));
      locWrap.append(locText, warnP);
      appendFact(facts, '本店所在地', locWrap);
    } else {
      appendFact(facts, '本店所在地', vm.location);
    }

    if (vm.en_address !== null) {
      appendFact(facts, '英語所在地', vm.en_address);
    }

    const postSpan = document.createElement('span');
    postSpan.className = 'tabular';
    postSpan.textContent = vm.post_code_display;
    appendFact(facts, '郵便番号', postSpan);
    appendFact(facts, '状態', vm.status_badge.label);

    if (vm.status === 'closed' || vm.close_date !== null) {
      const closeDateSpan = document.createElement('span');
      closeDateSpan.className = 'tabular';
      closeDateSpan.textContent = vm.close_date ?? '未登録';
      appendFact(facts, '閉鎖年月日', closeDateSpan);
    }
    if (vm.status === 'closed' || vm.close_cause !== null) {
      appendFact(facts, '閉鎖事由', vm.close_cause ?? '未登録');
    }

    if (vm.successor_corporate_number !== null) {
      const succWrap = document.createElement('div');
      succWrap.className = 'inline-fact-action';
      const succCode = document.createElement('code');
      succCode.textContent = vm.successor_corporate_number;
      succWrap.appendChild(succCode);
      if (canCallServerTools()) {
        const succBtn = document.createElement('button');
        succBtn.type = 'button';
        succBtn.id = 'lookup-successor';
        succBtn.className = 'btn-ghost';
        succBtn.textContent = '承継先法人を照会 →';
        const succNum = vm.successor_corporate_number;
        succBtn.addEventListener('click', () => {
          void executeDrillCorporate(succNum, '元の法人カードに戻る', '#lookup-successor');
        });
        succWrap.appendChild(succBtn);
      }
      appendFact(facts, '承継先法人番号', succWrap);
    }

    if (vm.assignment_date !== null) {
      const assignSpan = document.createElement('span');
      assignSpan.className = 'tabular';
      assignSpan.textContent = vm.assignment_date;
      appendFact(facts, '指定年月日', assignSpan);
    }

    const updateSpan = document.createElement('span');
    updateSpan.className = 'tabular';
    updateSpan.textContent = vm.update_date;
    appendFact(facts, '最終更新日', updateSpan);

    if (vm.change_date !== null || vm.process_label !== null) {
      const changeText =
        vm.change_date !== null && vm.process_label !== null
          ? `${vm.change_date} (${vm.process_label})`
          : (vm.change_date ?? vm.process_label ?? '');
      const changeSpan = document.createElement('span');
      changeSpan.className = 'tabular';
      changeSpan.textContent = changeText;
      appendFact(facts, '直近異動', changeSpan);
    }

    if (vm.data_as_of !== null) {
      const asOfSpan = document.createElement('span');
      asOfSpan.className = 'tabular';
      asOfSpan.textContent = vm.data_as_of;
      appendFact(facts, 'データ時点', asOfSpan);
    }

    const actions = document.createElement('section');
    actions.className = 'actions';

    if (canCallServerTools()) {
      const searchBtn = document.createElement('button');
      searchBtn.type = 'button';
      searchBtn.id = 'search-similar';
      searchBtn.className = 'btn-primary';
      searchBtn.textContent = '類似商号を検索';
      searchBtn.addEventListener('click', () => {
        void executeSimilarSearch(vm.name);
      });
      actions.appendChild(searchBtn);
    }

    const inlineInvVm = state.inlineInvoice?.output
      ? buildInvoiceCardViewModel(state.inlineInvoice.output)
      : null;

    actions.appendChild(
      createCopyControl(
        'copy-number',
        '法人番号をコピー',
        vm.corporate_number,
        `法人番号 ${vm.corporate_number} をコピー`,
      ),
    );

    actions.appendChild(
      createCopyControl(
        'copy-master-record',
        'マスタ登録用に一括コピー',
        buildCorporateMasterCopyText(vm, inlineInvVm),
        `${vm.name} の取引先マスタ登録用情報を一括コピー`,
      ),
    );

    let openLinkNote: HTMLParagraphElement | null = null;
    if (canOpenLinks()) {
      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.id = 'open-nta-history';
      linkBtn.className = 'btn-secondary';
      linkBtn.textContent = '国税庁公表サイトで履歴確認 ↗';
      openLinkNote = document.createElement('p');
      openLinkNote.className = 'hint';
      openLinkNote.setAttribute('role', 'status');
      linkBtn.addEventListener('click', () => {
        void (async () => {
          try {
            const res = await app.openLink({ url: buildNtaHistoryUrl(vm.corporate_number) });
            if (res.isError && openLinkNote && openLinkNote.isConnected) {
              openLinkNote.textContent = '外部リンクの起動がホスト設定によりキャンセルされました。';
            }
          } catch {
            if (openLinkNote && openLinkNote.isConnected) {
              openLinkNote.textContent = '外部リンクを開けませんでした。';
            }
          }
        })();
      });
      actions.appendChild(linkBtn);
    }

    card.append(header, facts, actions);
    if (openLinkNote !== null) {
      card.appendChild(openLinkNote);
    }

    if (canCallServerTools()) {
      const invSection = document.createElement('section');
      invSection.className = 'invoice-section';

      const invTitle = document.createElement('h2');
      invTitle.textContent = '適格請求書（インボイス）登録照会';

      const controls = document.createElement('div');
      controls.className = 'invoice-controls';

      const dateGroup = document.createElement('div');
      dateGroup.className = 'field-group';
      const dateLabel = document.createElement('label');
      dateLabel.htmlFor = 'invoice-ref-date';
      dateLabel.textContent = '取引基準日（任意）';
      const dateInput = document.createElement('input');
      dateInput.type = 'date';
      dateInput.id = 'invoice-ref-date';
      dateInput.value = state.inlineInvoice?.referenceDate ?? '';
      dateGroup.append(dateLabel, dateInput);

      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.id = 'check-invoice';
      checkBtn.className = 'btn-secondary';
      checkBtn.textContent = `インボイス登録を確認 (T${vm.corporate_number})`;

      const invStatusSlot = document.createElement('div');
      invStatusSlot.className = 'loading';
      invStatusSlot.setAttribute('role', 'status');

      checkBtn.addEventListener('click', () => {
        void executeInlineInvoiceCheck(state, vm.corporate_number, dateInput.value, invStatusSlot);
      });

      controls.append(dateGroup, checkBtn);
      invSection.append(invTitle, controls, invStatusSlot);

      if (state.inlineInvoice?.error) {
        const err = state.inlineInvoice.error;
        if (err.is_data_unavailable) {
          const infoBox = document.createElement('div');
          infoBox.className = 'notice-box';
          const p = document.createElement('p');
          p.textContent = err.message;
          const copyT = createCopyControl(
            'copy-expected-t-number',
            `T${vm.corporate_number} をコピー`,
            `T${vm.corporate_number}`,
          );
          infoBox.append(p, copyT);
          invSection.appendChild(infoBox);
        } else {
          const errBox = document.createElement('div');
          errBox.className = 'error-panel';
          errBox.setAttribute('role', 'alert');
          const p = document.createElement('p');
          p.textContent = err.message;
          errBox.appendChild(p);
          invSection.appendChild(errBox);
        }
      } else if (state.inlineInvoice?.output) {
        const invVm = buildInvoiceCardViewModel(state.inlineInvoice.output);
        if (invVm) {
          invSection.appendChild(
            renderInlineInvoiceSummary(invVm, state.inlineInvoice.referenceDate),
          );
        }
      }

      card.appendChild(invSection);
    }

    const footer = createFooter(vm.attribution);
    if (footer !== null) {
      card.appendChild(footer);
    }

    return card;
  }

  function buildInvoiceCardElement(
    state: Extract<ViewState, { kind: 'invoice-card' }>,
    focusHeading: boolean,
  ): HTMLElement {
    const vm = buildInvoiceCardViewModel(state.output);
    if (vm === null) {
      const empty = document.createElement('section');
      empty.className = 'empty-state';
      const p = document.createElement('p');
      p.textContent = '適格請求書発行事業者の照会結果がありません。';
      empty.appendChild(p);
      return empty;
    }

    const card = document.createElement('article');
    card.className = 'surface-card';

    const header = document.createElement('section');
    header.className = 'header';

    const titleWrap = document.createElement('div');
    const h1 = document.createElement('h1');
    h1.textContent = vm.corporate_name ?? '適格請求書発行事業者 公表情報';
    if (focusHeading) {
      h1.tabIndex = -1;
    }
    const subP = document.createElement('p');
    subP.className = 'kana tabular';
    subP.textContent = `登録番号: ${vm.registration_number}`;
    titleWrap.append(h1, subP);

    const statusPill = createStatusPill(
      vm.status_badge.className,
      vm.status_badge.glyph,
      vm.status_badge.label,
    );
    header.append(titleWrap, statusPill);
    card.appendChild(header);

    if (vm.individual_privacy_notice !== null) {
      const priv = document.createElement('p');
      priv.className = 'notice-box';
      priv.textContent = vm.individual_privacy_notice;
      card.appendChild(priv);
    }

    if (vm.not_found_notice !== null) {
      const nf = document.createElement('p');
      nf.className = 'notice-box';
      nf.textContent = vm.not_found_notice;
      card.appendChild(nf);
    }

    const facts = document.createElement('dl');
    facts.className = 'facts';

    const regCode = document.createElement('code');
    regCode.textContent = vm.registration_number;
    appendFact(facts, '登録番号', regCode);
    appendFact(facts, '事業者区分', vm.business_type_label);

    const countryPill = createCountryPill(vm);
    if (countryPill !== null) {
      appendFact(facts, '国内外区分', countryPill);
    }

    if (vm.corporate_name !== null) {
      appendFact(facts, '公表名称', vm.corporate_name);
    }
    if (vm.location !== null) {
      appendFact(facts, '所在地', vm.location);
    }
    appendFact(facts, '登録状態', vm.status_badge.label);

    if (vm.periods.length > 1) {
      appendFact(
        facts,
        '登録期間履歴',
        createPeriodTimelineElement(vm.periods, state.referenceDate),
      );
    } else {
      const regDate = vm.periods[0]?.registration_date ?? vm.registration_date;
      const cancelDate = vm.periods[0]?.cancellation_date ?? vm.cancellation_date;
      const expireDate = vm.periods[0]?.expiration_date ?? vm.expiration_date;
      if (regDate !== null) {
        const regSpan = document.createElement('span');
        regSpan.className = 'tabular';
        regSpan.textContent = regDate;
        appendFact(facts, '登録年月日', regSpan);
      }
      if (cancelDate !== null) {
        const cancelSpan = document.createElement('span');
        cancelSpan.className = 'tabular';
        cancelSpan.textContent = cancelDate;
        appendFact(facts, '取消年月日', cancelSpan);
      }
      if (expireDate !== null) {
        const expSpan = document.createElement('span');
        expSpan.className = 'tabular';
        expSpan.textContent = expireDate;
        appendFact(facts, '失効年月日', expSpan);
      }
    }
    if (vm.reference_date_verdict !== null) {
      const verdictPill = createStatusPill(
        vm.reference_date_verdict.className,
        vm.reference_date_verdict.glyph,
        `${state.referenceDate ? `${state.referenceDate}: ` : ''}${vm.reference_date_verdict.label}`,
      );
      appendFact(facts, '基準日判定', verdictPill);
    }
    if (vm.data_as_of !== null) {
      const asOfSpan = document.createElement('span');
      asOfSpan.className = 'tabular';
      asOfSpan.textContent = vm.data_as_of;
      appendFact(facts, 'データ時点', asOfSpan);
    }
    card.appendChild(facts);

    card.appendChild(createInvoiceHelpDisclosure('invoice'));

    if (
      state.referenceDate !== '' &&
      vm.data_as_of !== null &&
      state.referenceDate > vm.data_as_of
    ) {
      const horizonWarn = document.createElement('p');
      horizonWarn.className = 'address-warning';
      horizonWarn.textContent = `※基準日（${state.referenceDate}）はデータ時点（${vm.data_as_of}）より後の日付のため、データ時点以降の登録取消・失効等は反映されていません。`;
      card.appendChild(horizonWarn);
    }

    const actions = document.createElement('section');
    actions.className = 'actions';
    actions.appendChild(
      createCopyControl(
        'copy-invoice-number',
        '登録番号をコピー',
        vm.registration_number,
        `登録番号 ${vm.registration_number} をコピー`,
      ),
    );

    if (vm.derived_corporate_number !== null && canCallServerTools()) {
      const corpBtn = document.createElement('button');
      corpBtn.type = 'button';
      corpBtn.id = 'view-corporate-card';
      corpBtn.className = 'btn-primary';
      corpBtn.textContent = '法人基本情報カードを表示';
      const corpNum = vm.derived_corporate_number;
      corpBtn.addEventListener('click', () => {
        void executeDrillCorporate(corpNum, 'インボイス照会結果に戻る', '#view-corporate-card');
      });
      actions.appendChild(corpBtn);
    }
    card.appendChild(actions);

    if (canCallServerTools()) {
      const recheckSec = document.createElement('section');
      recheckSec.className = 'invoice-section';
      const controls = document.createElement('div');
      controls.className = 'invoice-controls';

      const dateGroup = document.createElement('div');
      dateGroup.className = 'field-group';
      const dateLabel = document.createElement('label');
      dateLabel.htmlFor = 'recheck-ref-date';
      dateLabel.textContent = '基準日を指定して有効性を再確認';
      const dateInput = document.createElement('input');
      dateInput.type = 'date';
      dateInput.id = 'recheck-ref-date';
      dateInput.value = state.referenceDate;
      dateGroup.append(dateLabel, dateInput);

      const recheckBtn = document.createElement('button');
      recheckBtn.type = 'button';
      recheckBtn.id = 'recheck-invoice-date';
      recheckBtn.className = 'btn-secondary';
      recheckBtn.textContent = '基準日で再照会';
      recheckBtn.addEventListener('click', () => {
        void (async () => {
          const nextRefDate = dateInput.value;
          const signal = nextAbortSignal();
          renderLoadingSkeleton(
            `基準日 ${nextRefDate || '指定なし'} で ${vm.registration_number} を再照会しています...`,
          );
          try {
            const res = await app.callServerTool(
              {
                name: 'lookup_invoice_issuer',
                arguments: buildLookupInvoiceArgs(vm.registration_number, nextRefDate),
              },
              { signal },
            );
            if (signal.aborted) return;
            if (res.isError) {
              const errVm = extractToolErrorViewModel(res) ?? {
                code: 'INTERNAL_ERROR',
                message: '再照会に失敗しました。',
                is_data_unavailable: false,
                is_rate_limited: false,
                is_not_found: false,
                is_invalid_input: false,
              };
              pushHistoryAndTransition(
                { kind: 'error', error: errVm },
                'インボイス照会結果に戻る',
                '#recheck-invoice-date',
              );
              return;
            }
            const nextOutput = (res.structuredContent ?? {}) as LookupInvoiceOutput;
            currentState = {
              kind: 'invoice-card',
              output: nextOutput,
              referenceDate: nextRefDate,
            };
            renderCurrentState(true);
            const updatedVm = buildInvoiceCardViewModel(nextOutput);
            if (updatedVm) {
              const extraMeta = [
                updatedVm.country_label ? `国内外区分: ${updatedVm.country_label}` : '',
                updatedVm.periods.length > 0 ? `登録期間数: ${updatedVm.periods.length}` : '',
              ]
                .filter(Boolean)
                .join(', ');
              void syncModelContext(
                `ユーザーがインボイス登録状態を基準日 (${nextRefDate || '指定なし'}) で再確認: ${updatedVm.registration_number} (${updatedVm.status_badge.label}${extraMeta ? `, ${extraMeta}` : ''})`,
                { verified_invoice_issuer: updatedVm, reference_date: nextRefDate || null },
              );
            }
          } catch (err) {
            if (signal.aborted) return;
            pushHistoryAndTransition(
              {
                kind: 'error',
                error: {
                  code: 'INTERNAL_ERROR',
                  message: err instanceof Error ? err.message : '再照会に失敗しました。',
                  is_data_unavailable: false,
                  is_rate_limited: false,
                  is_not_found: false,
                  is_invalid_input: false,
                },
              },
              'インボイス照会結果に戻る',
              '#recheck-invoice-date',
            );
          }
        })();
      });

      controls.append(dateGroup, recheckBtn);
      recheckSec.appendChild(controls);
      card.appendChild(recheckSec);
    }

    const footer = createFooter(vm.attribution, vm.tax_disclaimer);
    if (footer !== null) {
      card.appendChild(footer);
    }

    return card;
  }

  async function executeSearchPage(
    state: Extract<ViewState, { kind: 'search-results' }>,
    nextCursor: string,
  ): Promise<void> {
    if (!state.queryContext) return;
    const signal = nextAbortSignal();
    renderLoadingSkeleton(`「${state.queryContext.name}」の次のページを取得しています...`);
    try {
      const res = await app.callServerTool(
        {
          name: 'search_corporate_by_name',
          arguments: buildPaginatedSearchArgs(state.queryContext, nextCursor),
        },
        { signal },
      );
      if (signal.aborted) return;
      if (res.isError) {
        const errVm = extractToolErrorViewModel(res) ?? {
          code: 'INTERNAL_ERROR',
          message: '次ページの取得に失敗しました。',
          is_data_unavailable: false,
          is_rate_limited: false,
          is_not_found: false,
          is_invalid_input: false,
        };
        pushHistoryAndTransition({ kind: 'error', error: errVm }, '検索結果に戻る', '#next-page');
        return;
      }
      const nextOutput = (res.structuredContent ?? {}) as SearchCorporateOutput;
      currentState = {
        kind: 'search-results',
        output: nextOutput,
        queryContext: state.queryContext,
        pageHistory: [...state.pageHistory, { output: state.output, cursorUsed: nextCursor }],
        filter: state.filter,
      };
      renderCurrentState(true);
      const nextVm = buildSearchResultsViewModel(nextOutput);
      void syncModelContext(
        `ユーザーが検索結果ページ ${state.pageHistory.length + 2} を表示中 (${nextVm.summary_text})`,
        {
          page: state.pageHistory.length + 2,
          returned_count: nextVm.returned_count,
          total_count: nextVm.total_count,
        },
      );
    } catch (err) {
      if (signal.aborted) return;
      pushHistoryAndTransition(
        {
          kind: 'error',
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : '次ページの取得に失敗しました。',
            is_data_unavailable: false,
            is_rate_limited: false,
            is_not_found: false,
            is_invalid_input: false,
          },
        },
        '検索結果に戻る',
        '#next-page',
      );
    }
  }

  function buildSearchResultsElement(
    state: Extract<ViewState, { kind: 'search-results' }>,
    focusHeading: boolean,
  ): HTMLElement {
    const vm: SearchResultsViewModel = buildSearchResultsViewModel(state.output);
    const container = document.createElement('section');

    if (vm.results.length === 0 && state.pageHistory.length === 0) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'empty-state';
      const emptyP = document.createElement('p');
      emptyP.className = 'empty';
      emptyP.textContent = '該当する法人情報がありません。';
      emptyBox.appendChild(emptyP);
      container.appendChild(emptyBox);
      const footer = createFooter(vm.attribution);
      if (footer !== null) {
        container.appendChild(footer);
      }
      return container;
    }

    const summary = document.createElement('section');
    summary.className = 'summary';

    const h1 = document.createElement('h1');
    h1.id = 'search-results-heading';
    h1.textContent = state.queryContext?.name
      ? `「${state.queryContext.name}」の検索結果`
      : '検索結果';
    if (focusHeading) {
      h1.tabIndex = -1;
    }

    const countP = document.createElement('p');
    countP.className = 'tabular';
    countP.textContent =
      vm.data_as_of !== null
        ? `${vm.summary_text}（データ時点: ${vm.data_as_of}）`
        : vm.summary_text;

    summary.append(h1, countP);
    container.appendChild(summary);

    const activeCount = vm.results.filter((r) => r.status === 'active').length;
    const closedCount = vm.results.filter((r) => r.status === 'closed').length;

    if ((activeCount > 0 && closedCount > 0) || state.filter !== 'all') {
      const filterBar = document.createElement('div');
      filterBar.className = 'filter-bar';
      filterBar.setAttribute('role', 'group');
      filterBar.setAttribute('aria-label', '登記状態フィルタ');

      const filters: Array<{ key: StatusFilter; label: string }> = [
        { key: 'all', label: `すべて (${vm.results.length})` },
        { key: 'active', label: `登記中のみ (${activeCount})` },
        { key: 'closed', label: `閉鎖のみ (${closedCount})` },
      ];

      for (const f of filters) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'filter-pill';
        pill.setAttribute('aria-pressed', state.filter === f.key ? 'true' : 'false');
        pill.textContent = f.label;
        pill.addEventListener('click', () => {
          state.filter = f.key;
          renderCurrentState(false);
        });
        filterBar.appendChild(pill);
      }
      container.appendChild(filterBar);
    }

    const filteredRows = vm.results.filter((r) => {
      if (state.filter === 'active') return r.status === 'active';
      if (state.filter === 'closed') return r.status === 'closed';
      return true;
    });

    const tableWrap = document.createElement('div');
    tableWrap.className = 'table-wrap';
    tableWrap.tabIndex = 0;
    tableWrap.setAttribute('role', 'region');
    tableWrap.setAttribute('aria-labelledby', 'search-results-heading');

    const table = document.createElement('table');
    const caption = document.createElement('caption');
    caption.className = 'visually-hidden';
    caption.textContent = '法人名検索結果一覧。名称を選択すると法人基本情報カードを表示します。';
    table.appendChild(caption);

    const colTitles = ['法人番号', '名称', '法人種別', '本店所在地', '最終更新日', '状態'] as const;
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    for (const colTitle of colTitles) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = colTitle;
      headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);

    const tbody = document.createElement('tbody');
    if (filteredRows.length === 0) {
      const emptyTr = document.createElement('tr');
      const emptyTd = document.createElement('td');
      emptyTd.colSpan = colTitles.length;
      emptyTd.className = 'empty';
      emptyTd.textContent =
        'このページには選択中の状態に該当する法人がありません（「すべて」を選択すると全件表示します）。';
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
    }
    for (const item of filteredRows) {
      const tr = document.createElement('tr');
      tr.className = 'result-row';
      tr.dataset['corporateNumber'] = item.corporate_number;

      const tdNum = document.createElement('td');
      tdNum.dataset['label'] = colTitles[0];
      const code = document.createElement('code');
      code.textContent = item.corporate_number;
      tdNum.appendChild(code);

      const tdName = document.createElement('td');
      tdName.dataset['label'] = colTitles[1];
      if (canCallServerTools()) {
        const selectBtn = document.createElement('button');
        selectBtn.type = 'button';
        selectBtn.className = 'corp-select-btn';
        selectBtn.textContent = item.name;
        selectBtn.setAttribute(
          'aria-label',
          `${item.name}（法人番号 ${item.corporate_number}）の詳細を表示`,
        );
        selectBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          void executeDrillCorporate(
            item.corporate_number,
            '検索結果一覧に戻る',
            `tr[data-corporate-number="${item.corporate_number}"] .corp-select-btn`,
          );
        });
        tdName.appendChild(selectBtn);
      } else {
        const nameSpan = document.createElement('span');
        nameSpan.textContent = item.name;
        tdName.appendChild(nameSpan);
      }
      if (item.en_name !== null) {
        const enSub = document.createElement('div');
        enSub.className = 'en-sub';
        enSub.textContent = item.en_name;
        tdName.appendChild(enSub);
      }

      const tdLegalType = document.createElement('td');
      tdLegalType.dataset['label'] = colTitles[2];
      tdLegalType.textContent = item.legal_type;

      const tdLocation = document.createElement('td');
      tdLocation.dataset['label'] = colTitles[3];
      tdLocation.textContent = item.location;

      const tdUpdate = document.createElement('td');
      tdUpdate.dataset['label'] = colTitles[4];
      tdUpdate.className = 'tabular';
      tdUpdate.textContent = item.update_date;

      const tdStatus = document.createElement('td');
      tdStatus.dataset['label'] = colTitles[5];
      tdStatus.appendChild(
        createStatusPill(
          item.status_badge.className,
          item.status === 'closed' ? '■' : '●',
          item.status_badge.label,
        ),
      );

      tr.append(tdNum, tdName, tdLegalType, tdLocation, tdUpdate, tdStatus);
      if (canCallServerTools()) {
        tr.addEventListener('click', (ev) => {
          if (window.getSelection()?.toString()) return;
          const target = ev.target as HTMLElement | null;
          if (target?.closest('button, a, input')) return;
          void executeDrillCorporate(
            item.corporate_number,
            '検索結果一覧に戻る',
            `tr[data-corporate-number="${item.corporate_number}"] .corp-select-btn`,
          );
        });
      }
      tbody.appendChild(tr);
    }

    table.append(thead, tbody);
    tableWrap.appendChild(table);
    container.appendChild(tableWrap);

    if (canCallServerTools()) {
      const hintP = document.createElement('p');
      hintP.className = 'hint';
      hintP.textContent = '法人名または行を選択すると、法人番号で詳細カードを表示します。';
      container.appendChild(hintP);
    }

    if (vm.address_warning !== null) {
      const warnP = document.createElement('p');
      warnP.className = 'address-warning';
      const warnGlyph = document.createElement('span');
      warnGlyph.setAttribute('aria-hidden', 'true');
      warnGlyph.textContent = '▲ ';
      warnP.append(warnGlyph, document.createTextNode(vm.address_warning));
      container.appendChild(warnP);
    }

    if (state.pageHistory.length > 0 || vm.next_cursor !== null) {
      const nav = document.createElement('nav');
      nav.className = 'pagination-bar';
      nav.setAttribute('aria-label', '検索結果ページ送り');

      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.id = 'prev-page';
      prevBtn.className = 'btn-secondary';
      prevBtn.textContent = '← 前のページ';
      prevBtn.disabled = state.pageHistory.length === 0;
      prevBtn.addEventListener('click', () => {
        const prev = state.pageHistory[state.pageHistory.length - 1];
        if (!prev) return;
        abortInFlight();
        clearTimers();
        currentState = {
          kind: 'search-results',
          output: prev.output,
          queryContext: state.queryContext,
          pageHistory: state.pageHistory.slice(0, -1),
          filter: state.filter,
        };
        renderCurrentState(true);
      });

      const pageSpan = document.createElement('span');
      pageSpan.className = 'page-indicator tabular';
      pageSpan.textContent = `ページ ${state.pageHistory.length + 1}`;

      nav.append(prevBtn, pageSpan);

      if (vm.next_cursor !== null && state.queryContext !== null && canCallServerTools()) {
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.id = 'next-page';
        nextBtn.className = 'btn-primary';
        nextBtn.textContent = '次のページを表示 →';
        const cursorVal = vm.next_cursor;
        nextBtn.addEventListener('click', () => {
          void executeSearchPage(state, cursorVal);
        });
        nav.appendChild(nextBtn);
      } else {
        nav.appendChild(document.createElement('span'));
      }

      container.appendChild(nav);
    }

    const footer = createFooter(vm.attribution);
    if (footer !== null) {
      container.appendChild(footer);
    }

    return container;
  }

  function buildErrorElement(error: ToolErrorViewModel, focusHeading: boolean): HTMLElement {
    const panel = document.createElement('section');
    panel.className = 'error-panel';
    panel.setAttribute('role', 'alert');

    const header = document.createElement('div');
    header.className = 'error-header';

    const h1 = document.createElement('h1');
    h1.textContent = error.is_not_found ? '該当データなし' : '照会エラー';
    if (focusHeading) {
      h1.tabIndex = -1;
    }
    header.appendChild(h1);

    if (error.code !== null) {
      const codeSpan = document.createElement('code');
      codeSpan.className = 'error-code';
      codeSpan.textContent = error.code;
      header.appendChild(codeSpan);
    }

    const msgP = document.createElement('p');
    msgP.textContent = error.message;
    panel.append(header, msgP);

    if (lastToolCall !== null && canCallServerTools() && historyStack.length === 0) {
      const actions = document.createElement('div');
      actions.className = 'actions';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.id = 'retry-tool';
      retryBtn.className = 'btn-secondary';
      retryBtn.textContent = '再試行';
      const savedCall = lastToolCall;
      retryBtn.addEventListener('click', () => {
        void (async () => {
          const signal = nextAbortSignal();
          renderLoadingSkeleton('再試行しています...');
          try {
            const res = await app.callServerTool(savedCall, { signal });
            if (signal.aborted) return;
            pendingToolInput = savedCall;
            if (
              savedCall.name === 'search_corporate_by_name' &&
              typeof savedCall.arguments['name'] === 'string' &&
              savedCall.arguments['name'].trim() !== ''
            ) {
              pendingSearchContext = {
                name: savedCall.arguments['name'],
                prefecture:
                  typeof savedCall.arguments['prefecture'] === 'string'
                    ? savedCall.arguments['prefecture']
                    : undefined,
                limit:
                  typeof savedCall.arguments['limit'] === 'number'
                    ? savedCall.arguments['limit']
                    : undefined,
              };
            } else {
              pendingSearchContext = null;
            }
            handleIncomingToolResult(res);
          } catch (err) {
            if (signal.aborted) return;
            currentState = {
              kind: 'error',
              error: {
                code: 'INTERNAL_ERROR',
                message: err instanceof Error ? err.message : '再試行に失敗しました。',
                is_data_unavailable: false,
                is_rate_limited: false,
                is_not_found: false,
                is_invalid_input: false,
              },
            };
            renderCurrentState(true);
          }
        })();
      });
      actions.appendChild(retryBtn);
      panel.appendChild(actions);
    }

    return panel;
  }

  function buildCounterpartyCardElement(
    state: Extract<ViewState, { kind: 'counterparty-card' }>,
    focusHeading: boolean,
  ): HTMLElement {
    const vm = buildCounterpartyCardViewModel(state.output);
    if (vm === null) {
      const empty = document.createElement('section');
      empty.className = 'empty-state';
      const p = document.createElement('p');
      p.textContent = '取引先の突合結果がありません。';
      empty.appendChild(p);
      return empty;
    }

    const card = document.createElement('article');
    card.className = 'surface-card';

    const header = document.createElement('section');
    header.className = 'header';

    const titleWrap = document.createElement('div');
    const h1 = document.createElement('h1');
    h1.id = 'counterparty-audit-heading';
    h1.textContent = vm.heading;
    if (focusHeading) {
      h1.tabIndex = -1;
    }
    titleWrap.appendChild(h1);

    const subMetaParts: string[] = ['取引先1ショット総合突合'];
    if (vm.corporation) {
      subMetaParts.push(`法人番号: ${vm.corporation.corporate_number}`);
    }
    if (vm.invoice_vm) {
      subMetaParts.push(`登録番号: ${vm.invoice_vm.registration_number}`);
    } else if (vm.invoice_queried_number) {
      subMetaParts.push(`登録番号: ${vm.invoice_queried_number}`);
    }
    const subP = document.createElement('p');
    subP.className = 'kana tabular';
    subP.textContent = subMetaParts.join(' ／ ');
    titleWrap.appendChild(subP);

    const overallPill = createStatusPill(
      vm.overall_badge.className,
      vm.overall_badge.glyph,
      vm.overall_badge.label,
    );
    header.append(titleWrap, overallPill);
    card.appendChild(header);

    if (vm.individual_privacy_notice !== null) {
      const priv = document.createElement('p');
      priv.className = 'notice-box';
      priv.textContent = vm.individual_privacy_notice;
      card.appendChild(priv);
    }

    // 1. 入力値 vs 公表データ 突合比較テーブル（個人事業者以外で比較対象がある場合）
    const showDiffTable =
      vm.name_match.status !== 'not_applicable' || vm.address_match.status !== 'not_applicable';
    if (
      showDiffTable &&
      (vm.name_match.input_value !== null ||
        vm.address_match.input_value !== null ||
        vm.corporation !== null)
    ) {
      const diffWrap = document.createElement('div');
      diffWrap.className = 'table-wrap diff-table-wrap';
      diffWrap.tabIndex = 0;
      diffWrap.setAttribute('role', 'region');
      diffWrap.setAttribute('aria-labelledby', 'counterparty-audit-heading');

      const table = document.createElement('table');
      table.className = 'diff-table';
      const caption = document.createElement('caption');
      caption.className = 'visually-hidden';
      caption.textContent = '入力された商号・所在地と国税庁公表データの突合比較一覧';
      table.appendChild(caption);

      const cols = ['項目', '入力値', '公表データ', '判定・差異'] as const;
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const col of cols) {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = col;
        headRow.appendChild(th);
      }
      thead.appendChild(headRow);

      const tbody = document.createElement('tbody');
      const appendComparisonRow = (
        fieldLabel: string,
        comp: typeof vm.name_match,
        extraOfficialSub?: string | null,
      ): void => {
        if (comp.status === 'not_applicable' && comp.official_value === null) return;
        const tr = document.createElement('tr');
        tr.className = 'result-row diff-row';

        const tdLabel = document.createElement('td');
        tdLabel.dataset['label'] = cols[0];
        tdLabel.className = 'diff-field-label';
        tdLabel.textContent = fieldLabel;

        const tdInput = document.createElement('td');
        tdInput.dataset['label'] = cols[1];
        tdInput.textContent = comp.input_value ?? '（未指定）';

        const tdOfficial = document.createElement('td');
        tdOfficial.dataset['label'] = cols[2];
        const offMain = document.createElement('div');
        offMain.textContent = comp.official_value ?? '（該当なし）';
        tdOfficial.appendChild(offMain);
        if (extraOfficialSub) {
          const sub = document.createElement('div');
          sub.className = 'en-sub';
          sub.textContent = extraOfficialSub;
          tdOfficial.appendChild(sub);
        }

        const tdVerdict = document.createElement('td');
        tdVerdict.dataset['label'] = cols[3];
        tdVerdict.appendChild(
          createStatusPill(comp.badge.className, comp.badge.glyph, comp.badge.label),
        );
        if (comp.differences.length > 0) {
          const diffList = document.createElement('div');
          diffList.className = 'diff-notes';
          diffList.textContent = comp.differences.join(' ／ ');
          tdVerdict.appendChild(diffList);
        }

        tr.append(tdLabel, tdInput, tdOfficial, tdVerdict);
        tbody.appendChild(tr);
      };

      const officialSubName = [vm.corporation?.name_kana ?? '', vm.corporation?.en_name ?? '']
        .filter(Boolean)
        .join(' / ');
      appendComparisonRow('商号・名称', vm.name_match, officialSubName || null);

      const officialSubAddr = vm.corporation
        ? `〒${vm.corporation.post_code_display}${vm.corporation.en_address ? ` / ${vm.corporation.en_address}` : ''}`
        : null;
      appendComparisonRow('本店所在地', vm.address_match, officialSubAddr);

      table.append(thead, tbody);
      diffWrap.appendChild(table);
      card.appendChild(diffWrap);
    }

    // 2. 法人ステータス・合併承継情報 & インボイス概要ファクトリスト
    const facts = document.createElement('dl');
    facts.className = 'facts';

    if (vm.corporation) {
      const corp = vm.corporation;
      const corpCode = document.createElement('code');
      corpCode.textContent = corp.corporate_number;
      appendFact(facts, '法人番号', corpCode);
      appendFact(
        facts,
        '法人状態',
        createStatusPill(
          corp.status_badge.className,
          corp.status === 'closed' ? '■' : '●',
          corp.status_badge.label,
        ),
      );
      if (
        corp.assignment_date !== null ||
        corp.change_date !== null ||
        corp.process_label !== null
      ) {
        const lifeParts: string[] = [];
        if (corp.assignment_date) lifeParts.push(`指定日: ${corp.assignment_date}`);
        if (corp.change_date || corp.process_label) {
          lifeParts.push(
            `直近異動: ${corp.change_date ?? ''}${corp.process_label ? ` (${corp.process_label})` : ''}`.trim(),
          );
        }
        const lifeSpan = document.createElement('span');
        lifeSpan.className = 'tabular';
        lifeSpan.textContent = lifeParts.join(' ／ ');
        appendFact(facts, '法人履歴シグナル', lifeSpan);
      }
      if (corp.status === 'closed' || corp.close_date !== null || corp.close_cause !== null) {
        appendFact(
          facts,
          '閉鎖情報',
          `${corp.close_date ?? '日付不明'}${corp.close_cause ? `（${corp.close_cause}）` : ''}`,
        );
      }
      if (vm.successor_corporation || corp.successor_corporate_number) {
        const succNum =
          vm.successor_corporation?.corporate_number ?? corp.successor_corporate_number;
        if (succNum !== null) {
          const succWrap = document.createElement('div');
          succWrap.className = 'inline-fact-action';
          const succLabel = document.createElement('span');
          succLabel.textContent = vm.successor_corporation
            ? `${vm.successor_corporation.name}（${succNum}）`
            : succNum;
          succWrap.appendChild(succLabel);
          if (canCallServerTools()) {
            const succBtn = document.createElement('button');
            succBtn.type = 'button';
            succBtn.id = 'lookup-successor';
            succBtn.className = 'btn-ghost';
            succBtn.textContent = '承継先法人を照会 →';
            succBtn.addEventListener('click', () => {
              void executeDrillCorporate(succNum, '突合結果カードに戻る', '#lookup-successor');
            });
            succWrap.appendChild(succBtn);
          }
          appendFact(facts, '承継先法人', succWrap);
        }
      }
      if (vm.predecessor_corporation) {
        const pred = vm.predecessor_corporation;
        const predWrap = document.createElement('div');
        predWrap.className = 'inline-fact-action';
        const predSpan = document.createElement('span');
        predSpan.textContent = `${pred.name}（${pred.corporate_number}${pred.close_date ? ` / 閉鎖日: ${pred.close_date}` : ''}）`;
        predWrap.appendChild(predSpan);
        if (canCallServerTools()) {
          const predBtn = document.createElement('button');
          predBtn.type = 'button';
          predBtn.id = 'lookup-predecessor';
          predBtn.className = 'btn-ghost';
          predBtn.textContent = '旧法人カードを表示 →';
          predBtn.addEventListener('click', () => {
            void executeDrillCorporate(
              pred.corporate_number,
              '突合結果カードに戻る',
              '#lookup-predecessor',
            );
          });
          predWrap.appendChild(predBtn);
        }
        appendFact(facts, '合併承継元（旧法人）', predWrap);
      }
    }

    if (vm.invoice_vm) {
      const invVm = vm.invoice_vm;
      const invWrap = document.createElement('div');
      invWrap.className = 'inline-fact-action';
      const invCode = document.createElement('code');
      invCode.textContent = invVm.registration_number;
      invWrap.append(
        invCode,
        createStatusPill(
          invVm.status_badge.className,
          invVm.status_badge.glyph,
          invVm.status_badge.label,
        ),
      );
      const countryPill = createCountryPill(invVm);
      if (countryPill !== null) {
        invWrap.appendChild(countryPill);
      }
      appendFact(facts, 'インボイス登録', invWrap);

      if (invVm.periods.length > 1) {
        appendFact(
          facts,
          '登録期間履歴',
          createPeriodTimelineElement(invVm.periods, vm.input.reference_date ?? ''),
        );
      } else if (invVm.registration_date !== null) {
        const regSummary = [
          `登録: ${invVm.registration_date}`,
          invVm.cancellation_date ? `取消: ${invVm.cancellation_date}` : '',
          invVm.expiration_date ? `失効: ${invVm.expiration_date}` : '',
        ]
          .filter(Boolean)
          .join(' ／ ');
        const regSpan = document.createElement('span');
        regSpan.className = 'tabular';
        regSpan.textContent = regSummary;
        appendFact(facts, 'インボイス期間', regSpan);
      }

      if (invVm.reference_date_verdict !== null) {
        const vPill = createStatusPill(
          invVm.reference_date_verdict.className,
          invVm.reference_date_verdict.glyph,
          `${vm.input.reference_date ? `${vm.input.reference_date}: ` : ''}${invVm.reference_date_verdict.label}`,
        );
        appendFact(facts, '基準日判定', vPill);
      }
    } else if (vm.invoice_lookup_source === 'unavailable_in_web_api' && vm.invoice_queried_number) {
      appendFact(
        facts,
        'インボイス登録',
        `${vm.invoice_queried_number}（ローカル web-api モードのため未照会）`,
      );
    }

    const asOfParts: string[] = [];
    if (vm.corporate_data_as_of) asOfParts.push(`法人: ${vm.corporate_data_as_of}`);
    if (vm.invoice_data_as_of) asOfParts.push(`インボイス: ${vm.invoice_data_as_of}`);
    if (asOfParts.length > 0 || vm.data_as_of !== null) {
      const asOfSpan = document.createElement('span');
      asOfSpan.className = 'tabular';
      asOfSpan.textContent = asOfParts.length > 0 ? asOfParts.join(' ／ ') : (vm.data_as_of ?? '');
      appendFact(facts, 'データ時点', asOfSpan);
    }

    if (facts.children.length > 0) {
      card.appendChild(facts);
    }

    // 3. 確認事項・差異リスト
    if (vm.findings.length > 0) {
      const findingsSec = document.createElement('section');
      findingsSec.className = 'audit-findings';
      const fh2 = document.createElement('h2');
      fh2.textContent = '確認事項・検出された表記差';
      const ul = document.createElement('ul');
      ul.className = 'findings-list';
      for (const f of vm.findings) {
        const li = document.createElement('li');
        li.textContent = f;
        ul.appendChild(li);
      }
      findingsSec.append(fh2, ul);
      card.appendChild(findingsSec);
    }

    if (vm.reference_date_after_data_as_of && vm.invoice_data_as_of !== null) {
      const horizonWarn = document.createElement('p');
      horizonWarn.className = 'address-warning';
      horizonWarn.textContent = `※基準日（${vm.input.reference_date ?? ''}）はインボイス公表データ時点（${vm.invoice_data_as_of}）より後の日付のため、データ時点以降の登録取消・失効等は反映されていません。`;
      card.appendChild(horizonWarn);
    }

    // 4. 候補複数 (ambiguous) または番号誤記候補がある場合の候補一覧
    if (vm.candidates.length > 0) {
      const candSec = document.createElement('section');
      candSec.className = 'invoice-section';
      const ch2 = document.createElement('h2');
      ch2.textContent = `候補法人一覧（${vm.candidates.length}件）`;
      candSec.appendChild(ch2);

      const candList = document.createElement('ul');
      candList.className = 'candidate-list';
      for (const cand of vm.candidates) {
        const li = document.createElement('li');
        li.className = 'candidate-item';
        const code = document.createElement('code');
        code.textContent = cand.corporate_number;
        li.appendChild(code);

        if (canCallServerTools()) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'corp-select-btn';
          btn.textContent = cand.name;
          btn.setAttribute(
            'aria-label',
            `${cand.name}（法人番号 ${cand.corporate_number}）の詳細カードを表示`,
          );
          btn.addEventListener('click', () => {
            void executeDrillCorporate(cand.corporate_number, '突合結果カードに戻る');
          });
          li.appendChild(btn);
        } else {
          const span = document.createElement('span');
          span.textContent = cand.name;
          li.appendChild(span);
        }

        const loc = document.createElement('span');
        loc.className = 'hint';
        loc.textContent = `（${cand.location}）`;
        li.appendChild(loc);
        candList.appendChild(li);
      }
      candSec.appendChild(candList);
      card.appendChild(candSec);
    }

    // 5. アクションバー（稟議貼付用コピー・マスタコピー・法人基本カード遷移）
    const actions = document.createElement('section');
    actions.className = 'actions';
    actions.appendChild(
      createCopyControl(
        'copy-audit-record',
        '稟議・確認記録をコピー',
        buildVerificationAuditCopyText(vm),
        '取引先突合の稟議・確認記録（TSV形式）をコピー',
      ),
    );
    if (vm.corporation !== null) {
      actions.appendChild(
        createCopyControl(
          'copy-master-record',
          'マスタ登録用に一括コピー',
          buildCorporateMasterCopyText(vm.corporation, vm.invoice_vm),
          `${vm.corporation.name} の取引先マスタ登録用情報を一括コピー`,
        ),
      );
      if (canCallServerTools()) {
        const corpCardBtn = document.createElement('button');
        corpCardBtn.type = 'button';
        corpCardBtn.id = 'view-corporate-card';
        corpCardBtn.className = 'btn-secondary';
        corpCardBtn.textContent = '法人基本情報カードを表示';
        const corpNum = vm.corporation.corporate_number;
        corpCardBtn.addEventListener('click', () => {
          void executeDrillCorporate(corpNum, '突合結果カードに戻る', '#view-corporate-card');
        });
        actions.appendChild(corpCardBtn);
      }
    }
    card.appendChild(actions);

    // 6. 基準日を変更して再突合
    if (canCallServerTools() && vm.reverify_base_args !== null) {
      const reverifySec = document.createElement('section');
      reverifySec.className = 'invoice-section';
      const controls = document.createElement('div');
      controls.className = 'invoice-controls';

      const dateGroup = document.createElement('div');
      dateGroup.className = 'field-group';
      const dateLabel = document.createElement('label');
      dateLabel.htmlFor = 'reverify-ref-date';
      dateLabel.textContent = '取引基準日を指定して再突合';
      const dateInput = document.createElement('input');
      dateInput.type = 'date';
      dateInput.id = 'reverify-ref-date';
      dateInput.value = vm.input.reference_date ?? '';
      dateGroup.append(dateLabel, dateInput);

      const reverifyBtn = document.createElement('button');
      reverifyBtn.type = 'button';
      reverifyBtn.id = 'reverify-counterparty-date';
      reverifyBtn.className = 'btn-secondary';
      reverifyBtn.textContent = '基準日で再突合';
      reverifyBtn.addEventListener('click', () => {
        const nextArgs = buildVerifyCounterpartyArgs(vm.input, dateInput.value);
        if (!nextArgs) return;
        void (async () => {
          const signal = nextAbortSignal();
          renderLoadingSkeleton(
            `基準日 ${dateInput.value || '指定なし'} で取引先情報を再突合しています...`,
          );
          try {
            const res = await app.callServerTool(
              { name: 'verify_counterparty', arguments: nextArgs },
              { signal },
            );
            if (signal.aborted) return;
            if (res.isError) {
              const errVm = extractToolErrorViewModel(res) ?? {
                code: 'INTERNAL_ERROR',
                message: '再突合に失敗しました。',
                is_data_unavailable: false,
                is_rate_limited: false,
                is_not_found: false,
                is_invalid_input: false,
              };
              pushHistoryAndTransition(
                { kind: 'error', error: errVm },
                '突合結果カードに戻る',
                '#reverify-counterparty-date',
              );
              return;
            }
            const nextOut = (res.structuredContent ?? {}) as VerifyCounterpartyUiOutput;
            lastToolCall = { name: 'verify_counterparty', arguments: nextArgs };
            currentState = { kind: 'counterparty-card', output: nextOut };
            renderCurrentState(true);
            const updatedVm = buildCounterpartyCardViewModel(nextOut);
            if (updatedVm) {
              void syncModelContext(
                `ユーザーが基準日 (${dateInput.value || '指定なし'}) で取引先を再突合: ${updatedVm.overall_badge.label}`,
                {
                  overall_status: updatedVm.overall_status,
                  reference_date: dateInput.value || null,
                },
              );
            }
          } catch (err) {
            if (signal.aborted) return;
            pushHistoryAndTransition(
              {
                kind: 'error',
                error: {
                  code: 'INTERNAL_ERROR',
                  message: err instanceof Error ? err.message : '再突合に失敗しました。',
                  is_data_unavailable: false,
                  is_rate_limited: false,
                  is_not_found: false,
                  is_invalid_input: false,
                },
              },
              '突合結果カードに戻る',
              '#reverify-counterparty-date',
            );
          }
        })();
      });

      controls.append(dateGroup, reverifyBtn);
      reverifySec.appendChild(controls);
      card.appendChild(reverifySec);
    }

    const footer = createFooter(vm.attribution, vm.tax_disclaimer);
    if (footer !== null) {
      card.appendChild(footer);
    }

    return card;
  }

  function buildBatchResultsElement(
    state: Extract<ViewState, { kind: 'batch-results' }>,
    focusHeading: boolean,
  ): HTMLElement {
    const vm = buildBatchResultsViewModel(state.output);
    const container = document.createElement('section');

    if (vm === null || vm.items.length === 0) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'empty-state';
      const emptyP = document.createElement('p');
      emptyP.className = 'empty';
      emptyP.textContent = '一括名寄せ結果がありません。';
      emptyBox.appendChild(emptyP);
      container.appendChild(emptyBox);
      return container;
    }

    const summary = document.createElement('section');
    summary.className = 'summary';

    const h1 = document.createElement('h1');
    h1.id = 'batch-results-heading';
    h1.textContent = '法人マスタ一括名寄せ結果';
    if (focusHeading) {
      h1.tabIndex = -1;
    }

    const countP = document.createElement('p');
    countP.className = 'tabular';
    countP.textContent =
      vm.data_as_of !== null
        ? `${vm.summary_text}（データ時点: ${vm.data_as_of}）`
        : vm.summary_text;

    summary.append(h1, countP);
    container.appendChild(summary);

    // 1クリック TSV エクスポートバー
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.appendChild(
      createCopyControl(
        'copy-batch-tsv',
        '一覧をTSVで一括コピー（Excel貼付用）',
        buildBatchEnrichTsv(vm, state.filter),
        '表示中の法人マスタ名寄せ結果をタブ区切りTSVでコピー',
      ),
    );
    container.appendChild(actions);

    const unmatchedCount = vm.counts.not_found + vm.counts.invalid_input;
    const filterBar = document.createElement('div');
    filterBar.className = 'filter-bar';
    filterBar.setAttribute('role', 'group');
    filterBar.setAttribute('aria-label', '名寄せ判定フィルタ');

    const filters: Array<{ key: BatchStatusFilter; label: string }> = [
      { key: 'all', label: `すべて (${vm.counts.total})` },
      { key: 'matched', label: `特定完了 (${vm.counts.matched})` },
      { key: 'ambiguous', label: `候補複数 (${vm.counts.ambiguous})` },
      { key: 'unmatched', label: `該当なし・不備 (${unmatchedCount})` },
    ];
    for (const f of filters) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'filter-pill';
      pill.setAttribute('aria-pressed', state.filter === f.key ? 'true' : 'false');
      pill.textContent = f.label;
      pill.addEventListener('click', () => {
        state.filter = f.key;
        renderCurrentState(false);
      });
      filterBar.appendChild(pill);
    }
    container.appendChild(filterBar);

    const filteredRows = vm.items.filter((row) => {
      if (state.filter === 'matched') return row.status === 'matched';
      if (state.filter === 'ambiguous') return row.status === 'ambiguous';
      if (state.filter === 'unmatched') {
        return row.status === 'not_found' || row.status === 'invalid_input';
      }
      return true;
    });

    const tableWrap = document.createElement('div');
    tableWrap.className = 'table-wrap';
    tableWrap.tabIndex = 0;
    tableWrap.setAttribute('role', 'region');
    tableWrap.setAttribute('aria-labelledby', 'batch-results-heading');

    const table = document.createElement('table');
    const caption = document.createElement('caption');
    caption.className = 'visually-hidden';
    caption.textContent =
      '法人マスタ一括名寄せ結果一覧。特定完了した法人名または候補を選択すると詳細カードを表示します。';
    table.appendChild(caption);

    const colTitles = [
      'No.',
      '入力社名・番号',
      '判定',
      '法人番号',
      '公表正式商号',
      '郵便番号・本店所在地',
      '状態・備考',
    ] as const;

    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    for (const colTitle of colTitles) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = colTitle;
      headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);

    const tbody = document.createElement('tbody');
    if (filteredRows.length === 0) {
      const emptyTr = document.createElement('tr');
      const emptyTd = document.createElement('td');
      emptyTd.colSpan = colTitles.length;
      emptyTd.className = 'empty';
      emptyTd.textContent = '選択中のフィルタに該当する行がありません。';
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
    }

    for (const row of filteredRows) {
      const tr = document.createElement('tr');
      tr.className = 'result-row';
      tr.dataset['batchIndex'] = String(row.index);

      const tdNo = document.createElement('td');
      tdNo.dataset['label'] = colTitles[0];
      tdNo.className = 'tabular';
      tdNo.textContent = String(row.display_number);

      const tdInput = document.createElement('td');
      tdInput.dataset['label'] = colTitles[1];
      const inpMain = document.createElement('div');
      inpMain.textContent = row.input_label;
      tdInput.appendChild(inpMain);
      if (row.input_address_hint !== null) {
        const hintSub = document.createElement('div');
        hintSub.className = 'en-sub';
        hintSub.textContent = row.input_address_hint;
        tdInput.appendChild(hintSub);
      }

      const tdStatus = document.createElement('td');
      tdStatus.dataset['label'] = colTitles[2];
      tdStatus.appendChild(
        createStatusPill(
          row.status_badge.className,
          row.status_badge.glyph,
          row.status_badge.label,
        ),
      );

      const tdCorpNum = document.createElement('td');
      tdCorpNum.dataset['label'] = colTitles[3];
      if (row.corporation) {
        const code = document.createElement('code');
        code.textContent = row.corporation.corporate_number;
        tdCorpNum.appendChild(code);
      } else {
        tdCorpNum.textContent = '—';
      }

      const tdOfficialName = document.createElement('td');
      tdOfficialName.dataset['label'] = colTitles[4];
      if (row.corporation) {
        const c = row.corporation;
        if (canCallServerTools()) {
          const selectBtn = document.createElement('button');
          selectBtn.type = 'button';
          selectBtn.className = 'corp-select-btn';
          selectBtn.textContent = c.name;
          selectBtn.setAttribute(
            'aria-label',
            `${c.name}（法人番号 ${c.corporate_number}）の詳細を表示`,
          );
          selectBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            void executeDrillCorporate(
              c.corporate_number,
              '一括名寄せ結果に戻る',
              `tr[data-batch-index="${row.index}"] .corp-select-btn`,
            );
          });
          tdOfficialName.appendChild(selectBtn);
        } else {
          const span = document.createElement('span');
          span.textContent = c.name;
          tdOfficialName.appendChild(span);
        }
        if (c.en_name !== null) {
          const enSub = document.createElement('div');
          enSub.className = 'en-sub';
          enSub.textContent = c.en_name;
          tdOfficialName.appendChild(enSub);
        }
      } else if (row.candidates.length > 0) {
        const candWrap = document.createElement('div');
        candWrap.className = 'batch-candidates';
        for (const cand of row.candidates.slice(0, 3)) {
          const cRow = document.createElement('div');
          if (canCallServerTools()) {
            const cBtn = document.createElement('button');
            cBtn.type = 'button';
            cBtn.className = 'corp-select-btn';
            cBtn.textContent = `${cand.name} (${cand.corporate_number})`;
            cBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              void executeDrillCorporate(cand.corporate_number, '一括名寄せ結果に戻る');
            });
            cRow.appendChild(cBtn);
          } else {
            cRow.textContent = `${cand.name} (${cand.corporate_number})`;
          }
          candWrap.appendChild(cRow);
        }
        tdOfficialName.appendChild(candWrap);
      } else {
        tdOfficialName.textContent = '—';
      }

      const tdLocation = document.createElement('td');
      tdLocation.dataset['label'] = colTitles[5];
      if (row.corporation) {
        const postLine = document.createElement('div');
        postLine.className = 'tabular en-sub';
        postLine.textContent = `〒${row.corporation.post_code_display}`;
        const addrLine = document.createElement('div');
        addrLine.textContent = row.corporation.location;
        tdLocation.append(postLine, addrLine);
      } else {
        tdLocation.textContent = '—';
      }

      const tdNotes = document.createElement('td');
      tdNotes.dataset['label'] = colTitles[6];
      if (row.corporation) {
        tdNotes.appendChild(
          createStatusPill(
            row.corporation.status_badge.className,
            row.corporation.status === 'closed' ? '■' : '●',
            row.corporation.status_badge.label,
          ),
        );
      }
      if (row.notes.length > 0) {
        const noteDiv = document.createElement('div');
        noteDiv.className = 'diff-notes';
        noteDiv.textContent = row.notes.join(' ／ ');
        tdNotes.appendChild(noteDiv);
      }

      tr.append(tdNo, tdInput, tdStatus, tdCorpNum, tdOfficialName, tdLocation, tdNotes);
      tbody.appendChild(tr);
    }

    table.append(thead, tbody);
    tableWrap.appendChild(table);
    container.appendChild(tableWrap);

    if (vm.address_warning !== null) {
      const warnP = document.createElement('p');
      warnP.className = 'address-warning';
      const warnGlyph = document.createElement('span');
      warnGlyph.setAttribute('aria-hidden', 'true');
      warnGlyph.textContent = '▲ ';
      warnP.append(warnGlyph, document.createTextNode(vm.address_warning));
      container.appendChild(warnP);
    }

    const footer = createFooter(vm.attribution);
    if (footer !== null) {
      container.appendChild(footer);
    }

    return container;
  }

  function buildCancelledElement(reason: string | null): HTMLElement {
    const box = document.createElement('section');
    box.className = 'empty-state';
    box.setAttribute('role', 'status');

    const p = document.createElement('p');
    p.textContent = reason
      ? `ツールの実行がキャンセルされました（${reason}）。`
      : 'ツールの実行がキャンセルされました。';
    box.appendChild(p);
    return box;
  }

  function renderCurrentState(
    focusHeading: boolean,
    useViewTransition = false,
    afterFinish?: () => void,
  ): void {
    if (root === null || currentState === null) return;
    clearTimers();
    const nodes: Node[] = [];
    const topBar = createTopBar();
    if (topBar !== null) {
      nodes.push(topBar);
    }

    let mainView: HTMLElement;
    switch (currentState.kind) {
      case 'corporate-card':
        mainView = buildCorporateCardElement(currentState, focusHeading);
        break;
      case 'invoice-card':
        mainView = buildInvoiceCardElement(currentState, focusHeading);
        break;
      case 'counterparty-card':
        mainView = buildCounterpartyCardElement(currentState, focusHeading);
        break;
      case 'search-results':
        mainView = buildSearchResultsElement(currentState, focusHeading);
        break;
      case 'batch-results':
        mainView = buildBatchResultsElement(currentState, focusHeading);
        break;
      case 'error':
        mainView = buildErrorElement(currentState.error, focusHeading);
        break;
      case 'cancelled':
        mainView = buildCancelledElement(currentState.reason);
        break;
    }

    nodes.push(mainView);
    const updateDom = (): void => {
      root.replaceChildren(...nodes);
    };
    const onComplete = (): void => {
      if (focusHeading) {
        const heading = mainView.querySelector<HTMLElement>('h1[tabindex="-1"]');
        heading?.focus();
      }
      afterFinish?.();
    };
    if (useViewTransition) {
      runWithViewTransition(updateDom, onComplete);
    } else {
      updateDom();
      onComplete();
    }
  }

  function inferToolNameFromArgs(args: Record<string, unknown>): string {
    return inferUiToolNameFromArgs(args, options.defaultMode);
  }

  function handleIncomingToolResult(params: {
    isError?: boolean;
    _meta?: Record<string, unknown>;
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type?: string; text?: string }>;
  }): void {
    abortInFlight();
    clearTimers();
    const matchedInput = pendingToolInput;
    const matchedSearchContext = pendingSearchContext;
    pendingToolInput = null;
    pendingSearchContext = null;
    if (matchedInput === null) {
      lastToolCall = null;
    }
    hasReceivedResult = true;
    historyStack = [];

    const errVm = extractToolErrorViewModel(params);
    if (errVm !== null) {
      currentState = { kind: 'error', error: errVm };
      renderCurrentState(false);
      return;
    }

    const sc = (params.structuredContent ?? {}) as Record<string, unknown>;

    // Phase 2 新ツール出力を defaultMode === 'search-results' 分岐より前に判定する
    if (isVerifyCounterpartyOutput(sc)) {
      const vcOut = sc as VerifyCounterpartyUiOutput;
      // サーバー側で個人事業者の氏名・住所が null にマスクされた場合に toolinput 由来の未マスク値を残さないよう常に同期する
      const restored = buildVerifyCounterpartyArgs(vcOut.input);
      lastToolCall =
        restored !== null
          ? {
              name: 'verify_counterparty',
              arguments: restored,
            }
          : null;
      currentState = {
        kind: 'counterparty-card',
        output: vcOut,
      };
      renderCurrentState(false);
      return;
    }

    if (isBatchEnrichOutput(sc)) {
      const batchOut = sc as BatchEnrichUiOutput;
      if (matchedInput === null) {
        const restored = buildBatchEnrichArgsFromOutput(batchOut);
        if (restored !== null) {
          lastToolCall = {
            name: 'enrich_corporate_batch',
            arguments: restored,
          };
        }
      }
      currentState = {
        kind: 'batch-results',
        output: batchOut,
        filter: 'all',
      };
      renderCurrentState(false);
      return;
    }

    if (isInvoiceOutput(sc)) {
      const refDate =
        typeof matchedInput?.arguments['reference_date'] === 'string' &&
        matchedInput.arguments['reference_date'] !== ''
          ? matchedInput.arguments['reference_date']
          : extractReferenceDateFromContent(params.content);
      if (matchedInput === null && typeof sc['registration_number'] === 'string') {
        lastToolCall = {
          name: 'lookup_invoice_issuer',
          arguments: buildLookupInvoiceArgs(sc['registration_number'], refDate),
        };
      }
      currentState = {
        kind: 'invoice-card',
        output: sc,
        referenceDate: refDate,
      };
      renderCurrentState(false);
      return;
    }

    if (
      options.defaultMode === 'search-results' ||
      (Array.isArray(sc['results']) && sc['corporation'] === undefined)
    ) {
      const searchOut = sc as SearchCorporateOutput;
      const recoveredContext =
        matchedSearchContext ??
        extractQueryContextFromCursor(searchOut.next_cursor, searchOut.results?.length) ??
        (() => {
          const fromText = extractSearchQueryFromContent(params.content);
          return fromText !== null ? { name: fromText } : null;
        })();
      if (matchedInput === null && recoveredContext !== null) {
        lastToolCall = {
          name: 'search_corporate_by_name',
          arguments: buildPaginatedSearchArgs(recoveredContext, null),
        };
      }
      currentState = {
        kind: 'search-results',
        output: searchOut,
        queryContext: recoveredContext,
        pageHistory: [],
        filter: 'all',
      };
      renderCurrentState(false);
      return;
    }

    const corpOut = sc as LookupCorporateOutput;
    if (matchedInput === null && typeof corpOut.corporation?.corporate_number === 'string') {
      lastToolCall = {
        name: 'lookup_corporate_by_number',
        arguments: buildLookupByNumberArgs(corpOut.corporation.corporate_number),
      };
    }
    currentState = {
      kind: 'corporate-card',
      output: corpOut,
    };
    renderCurrentState(false);
  }

  app.addEventListener('toolinputpartial', (params) => {
    if (hasReceivedResult) return;
    const args = params.arguments ?? {};
    const inferred = inferToolNameFromArgs(args);
    if (inferred === 'enrich_corporate_batch') {
      const count = Array.isArray(args['items']) ? args['items'].length : 0;
      renderLoadingSkeleton(
        count > 0
          ? `企業リスト（${count}件）を一括名寄せ準備中...`
          : '企業リストを一括名寄せ準備中...',
      );
    } else if (inferred === 'verify_counterparty') {
      renderLoadingSkeleton('取引先情報（法人・インボイス公表データ）を突合準備中...');
    } else if (typeof args['registration_number'] === 'string') {
      const refDate =
        typeof args['reference_date'] === 'string' && args['reference_date'].trim() !== ''
          ? `（基準日: ${args['reference_date'].trim()}）`
          : ' ';
      renderLoadingSkeleton(
        `インボイス登録番号 ${args['registration_number']}${refDate}を照会中...`,
      );
    } else if (typeof args['corporate_number'] === 'string') {
      renderLoadingSkeleton(`法人番号 ${args['corporate_number']} を照会中...`);
    } else if (typeof args['name'] === 'string') {
      const pref =
        typeof args['prefecture'] === 'string' && args['prefecture'].trim() !== ''
          ? `（都道府県コード: ${args['prefecture'].trim()}）`
          : '';
      renderLoadingSkeleton(`商号「${args['name']}」${pref}を検索準備中...`);
    }
  });

  app.addEventListener('toolinput', (params) => {
    const args = params.arguments ?? {};
    const toolName = app.getHostContext()?.toolInfo?.tool.name ?? inferToolNameFromArgs(args);
    lastToolCall = { name: toolName, arguments: args };
    pendingToolInput = lastToolCall;

    if (
      toolName === 'search_corporate_by_name' &&
      typeof args['name'] === 'string' &&
      args['name'].trim() !== ''
    ) {
      pendingSearchContext = {
        name: args['name'],
        prefecture: typeof args['prefecture'] === 'string' ? args['prefecture'] : undefined,
        limit: typeof args['limit'] === 'number' ? args['limit'] : undefined,
      };
    } else {
      pendingSearchContext = null;
    }

    if (!hasReceivedResult) {
      if (toolName === 'enrich_corporate_batch') {
        const count = Array.isArray(args['items']) ? args['items'].length : 0;
        renderLoadingSkeleton(
          count > 0
            ? `企業リスト（${count}社）の法人マスタ情報を一括補完しています...`
            : '法人マスタ情報を一括補完しています...',
        );
      } else if (toolName === 'verify_counterparty') {
        renderLoadingSkeleton('取引先の法人番号・インボイス公表データを総合突合しています...');
      } else if (typeof args['registration_number'] === 'string') {
        renderLoadingSkeleton(
          `登録番号 ${args['registration_number']} の公表情報を取得しています...`,
        );
      } else if (typeof args['corporate_number'] === 'string') {
        renderLoadingSkeleton(`法人番号 ${args['corporate_number']} の公表情報を取得しています...`);
      } else if (typeof args['name'] === 'string') {
        renderLoadingSkeleton(`「${args['name']}」を検索しています...`);
      }
    }
  });

  app.addEventListener('toolresult', (params) => {
    handleIncomingToolResult(params);
  });

  app.addEventListener('toolcancelled', (params) => {
    abortInFlight();
    clearTimers();
    pendingToolInput = null;
    pendingSearchContext = null;
    hasReceivedResult = true;
    historyStack = [];
    currentState = {
      kind: 'cancelled',
      reason: typeof params.reason === 'string' ? params.reason : null,
    };
    renderCurrentState(false);
  });

  app.addEventListener('hostcontextchanged', (ctx) => {
    applyHostContext(ctx);
  });

  app.onteardown = async () => {
    displayModeRequestSeq += 1;
    clearTimers();
    abortInFlight();
    return {};
  };

  await app.connect();
  applyHostContext(app.getHostContext());

  return app;
}
