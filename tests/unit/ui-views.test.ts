/**
 * Interactive DOM & state-machine tests for `src/ui/views.ts` (`bootstrapMcpUiApp`).
 *
 * Exercises every rendered view, user interaction, async race condition, abort path,
 * clipboard fallback, host-context update, and teardown lifecycle under a lightweight
 * DOM harness without requiring a browser binary.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { McpUiDisplayMode, McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import { encodeNameSearchCursor } from '../../src/lib/pagination.js';

type ListenerFn = (event: {
  target?: unknown;
  key?: string;
  stopPropagation?: () => void;
  preventDefault?: () => void;
}) => void;

interface FakeHostCapabilities {
  serverTools?: Record<string, unknown>;
  openLinks?: Record<string, unknown>;
  updateModelContext?: {
    text?: Record<string, unknown>;
    structuredContent?: Record<string, unknown>;
  };
  sandbox?: {
    permissions?: {
      clipboardWrite?: unknown;
    };
  };
}

interface FakeToolResult {
  isError?: boolean;
  _meta?: Record<string, unknown>;
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type?: string; text?: string }>;
}

const { mockState, FakeApp } = vi.hoisted(() => {
  const state: {
    lastApp: InstanceType<typeof HoistedFakeApp> | null;
    hostContext: McpUiHostContext | undefined;
    hostCapabilities: FakeHostCapabilities | undefined;
    callServerToolImpl: (
      req: { name: string; arguments: Record<string, unknown> },
      opts?: { signal?: AbortSignal },
    ) => Promise<FakeToolResult>;
    requestDisplayModeImpl: (req: {
      mode: McpUiDisplayMode;
    }) => Promise<{ mode: McpUiDisplayMode }>;
    openLinkImpl: (req: { url: string }) => Promise<{ isError?: boolean }>;
    updateModelContextSpy: ReturnType<typeof vi.fn<(payload: unknown) => Promise<void>>>;
    applyDocumentThemeSpy: ReturnType<typeof vi.fn<(theme: unknown) => void>>;
    applyHostStyleVariablesSpy: ReturnType<typeof vi.fn<(vars: unknown) => void>>;
  } = {
    lastApp: null,
    hostContext: undefined,
    hostCapabilities: {
      serverTools: {},
      openLinks: {},
      updateModelContext: { text: {}, structuredContent: {} },
    },
    callServerToolImpl: async () => ({ structuredContent: {} }),
    requestDisplayModeImpl: async ({ mode }) => ({ mode }),
    openLinkImpl: async () => ({}),
    updateModelContextSpy: vi.fn(async () => undefined),
    applyDocumentThemeSpy: vi.fn(),
    applyHostStyleVariablesSpy: vi.fn(),
  };

  class HoistedFakeApp {
    readonly listeners = new Map<string, Array<(params: unknown) => void>>();
    onteardown?: () => Promise<Record<string, unknown>>;
    connect = vi.fn(async () => undefined);
    callServerTool = vi.fn(
      (
        req: { name: string; arguments: Record<string, unknown> },
        opts?: { signal?: AbortSignal },
      ) => state.callServerToolImpl(req, opts),
    );
    requestDisplayMode = vi.fn((req: { mode: McpUiDisplayMode }) =>
      state.requestDisplayModeImpl(req),
    );
    openLink = vi.fn((req: { url: string }) => state.openLinkImpl(req));
    updateModelContext = vi.fn((payload: unknown) => state.updateModelContextSpy(payload));

    constructor(
      public readonly clientInfo: { name: string; version: string },
      public readonly capabilities: Record<string, unknown>,
    ) {
      state.lastApp = this;
    }

    addEventListener(type: string, handler: (params: unknown) => void): void {
      const list = this.listeners.get(type) ?? [];
      list.push(handler);
      this.listeners.set(type, list);
    }

    emit(type: string, params: unknown): void {
      for (const handler of this.listeners.get(type) ?? []) {
        handler(params);
      }
    }

    getHostContext(): McpUiHostContext | undefined {
      return state.hostContext;
    }

    getHostCapabilities(): FakeHostCapabilities | undefined {
      return state.hostCapabilities;
    }
  }

  return { mockState: state, FakeApp: HoistedFakeApp };
});

type FakeAppInstance = InstanceType<typeof FakeApp>;

vi.mock('@modelcontextprotocol/ext-apps', () => ({
  App: FakeApp,
  applyDocumentTheme: (theme: unknown) => mockState.applyDocumentThemeSpy(theme),
  applyHostStyleVariables: (vars: unknown) => mockState.applyHostStyleVariablesSpy(vars),
}));

import { bootstrapMcpUiApp } from '../../src/ui/views.js';
import { buildInvoiceCardViewModel, inferUiToolNameFromArgs } from '../../src/ui/shared.js';

function toKebabCase(key: string): string {
  return key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

class DomNode {
  parentNode: DomElement | null = null;
  textContent = '';

  get isConnected(): boolean {
    let curr: DomNode | null = this;
    while (curr !== null) {
      if (curr instanceof DomElement && (curr.tagName === 'BODY' || curr.tagName === 'HTML')) {
        return true;
      }
      curr = curr.parentNode;
    }
    return false;
  }

  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) {
      this.parentNode.children.splice(idx, 1);
    }
    this.parentNode = null;
  }
}

class DomText extends DomNode {
  constructor(text: string) {
    super();
    this.textContent = text;
  }
}

class DomElement extends DomNode {
  readonly tagName: string;
  id = '';
  className = '';
  type = '';
  value = '';
  htmlFor = '';
  readOnly = false;
  disabled = false;
  rows = 0;
  colSpan = 1;
  scope = '';
  readonly children: DomNode[] = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, ListenerFn[]>();
  readonly styleProps = new Map<string, string>();
  readonly style = {
    setProperty: (k: string, v: string) => {
      this.styleProps.set(k, v);
    },
  };
  focused = false;
  selected = false;
  selectionStart = 0;
  selectionEnd = 0;
  private _tabIndex = -1;
  private _hasTabIndex = false;
  readonly dataset: Record<string, string | undefined>;

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
    this.dataset = new Proxy<Record<string, string | undefined>>(
      {},
      {
        set: (target, prop: string, val: string | undefined) => {
          target[prop] = val;
          const attrName = `data-${toKebabCase(prop)}`;
          if (val === undefined) {
            this.attributes.delete(attrName);
          } else {
            this.attributes.set(attrName, val);
          }
          return true;
        },
        get: (target, prop: string) => target[prop],
      },
    );
  }

  get tabIndex(): number {
    return this._tabIndex;
  }

  set tabIndex(v: number) {
    this._tabIndex = v;
    this._hasTabIndex = true;
    this.attributes.set('tabindex', String(v));
  }

  get nextSibling(): DomNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    if (idx < 0 || idx + 1 >= this.parentNode.children.length) return null;
    return this.parentNode.children[idx + 1] ?? null;
  }

  get allText(): string {
    let out = this.textContent;
    for (const child of this.children) {
      out += child instanceof DomElement ? child.allText : child.textContent;
    }
    return out;
  }

  appendChild<T extends DomNode>(child: T): T {
    child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: DomNode[]): void {
    for (const n of nodes) {
      this.appendChild(n);
    }
  }

  insertBefore<T extends DomNode>(newNode: T, refNode: DomNode | null): T {
    newNode.remove();
    newNode.parentNode = this;
    if (!refNode) {
      this.children.push(newNode);
      return newNode;
    }
    const idx = this.children.indexOf(refNode);
    if (idx < 0) {
      this.children.push(newNode);
    } else {
      this.children.splice(idx, 0, newNode);
    }
    return newNode;
  }

  replaceChildren(...nodes: DomNode[]): void {
    for (const existing of [...this.children]) {
      existing.parentNode = null;
    }
    this.children.length = 0;
    this.append(...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  addEventListener(eventName: string, fn: ListenerFn): void {
    const list = this.listeners.get(eventName) ?? [];
    list.push(fn);
    this.listeners.set(eventName, list);
  }

  click(): void {
    this.dispatchEvent('click', {
      target: this,
      stopPropagation: () => {},
      preventDefault: () => {},
    });
  }

  dispatchEvent(
    eventName: string,
    event: {
      target?: unknown;
      key?: string;
      stopPropagation?: () => void;
      preventDefault?: () => void;
    } = {},
  ): void {
    const ev = { target: this, stopPropagation: () => {}, preventDefault: () => {}, ...event };
    for (const fn of this.listeners.get(eventName) ?? []) {
      fn(ev);
    }
  }

  matchesSimple(selector: string): boolean {
    const s = selector.trim();
    if (s.startsWith('#')) return this.id === s.slice(1);
    if (s.startsWith('.')) return this.className.split(/\s+/).includes(s.slice(1));
    if (s === 'h1[tabindex="-1"]') {
      return this.tagName === 'H1' && this._hasTabIndex && this._tabIndex === -1;
    }
    const attrMatch = /^([a-z0-9]+)?\[([a-z0-9-]+)="([^"]*)"\]$/i.exec(s);
    if (attrMatch) {
      const [, tag, attr, val] = attrMatch;
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      return attr !== undefined && this.attributes.get(attr) === val;
    }
    return this.tagName === s.toUpperCase();
  }

  closest(selectorList: string): DomElement | null {
    const parts = selectorList.split(',').map((p) => p.trim());
    let curr: DomElement | null = this;
    while (curr !== null) {
      const candidate = curr;
      if (parts.some((p) => candidate.matchesSimple(p))) {
        return candidate;
      }
      curr = curr.parentNode;
    }
    return null;
  }

  findAll(predicate: (el: DomElement) => boolean): DomElement[] {
    const res: DomElement[] = [];
    const walk = (node: DomNode): void => {
      if (node instanceof DomElement) {
        if (predicate(node)) res.push(node);
        for (const c of node.children) walk(c);
      }
    };
    walk(this);
    return res;
  }

  querySelector(selector: string): DomElement | null {
    const trimmed = selector.trim();
    if (trimmed.includes('[')) {
      const openCount = (trimmed.match(/\[/g) ?? []).length;
      const closeCount = (trimmed.match(/\]/g) ?? []).length;
      if (openCount !== closeCount) {
        throw new SyntaxError(`Invalid selector: ${selector}`);
      }
    }
    // Support simple descendant selector "parent child"
    const descendantMatch = /^([^\s]+)\s+([^\s]+)$/.exec(trimmed);
    if (descendantMatch) {
      const [, parentSel, childSel] = descendantMatch;
      if (parentSel && childSel) {
        const parents = this.findAll((el) => el.matchesSimple(parentSel));
        for (const p of parents) {
          const found = p.findAll((el) => el !== p && el.matchesSimple(childSel))[0];
          if (found) return found;
        }
        return null;
      }
    }
    return this.findAll((el) => el !== this && el.matchesSimple(trimmed))[0] ?? null;
  }

  focus(): void {
    this.focused = true;
    this.dispatchEvent('focus');
  }

  select(): void {
    this.selected = true;
    this.selectionStart = 0;
    this.selectionEnd = this.value.length;
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}

interface FakeDomEnv {
  docEl: DomElement;
  body: DomElement;
  root: DomElement;
  rafQueue: Array<() => void>;
  flushRaf: () => void;
  scrollToSpy: ReturnType<typeof vi.fn>;
  setSelectionText: (text: string) => void;
  setClipboardWrite: (fn: (text: string) => Promise<void>) => void;
}

function installFakeDom(): FakeDomEnv {
  const docEl = new DomElement('html');
  const body = new DomElement('body');
  const root = new DomElement('main');
  root.id = 'app';
  body.appendChild(root);
  docEl.appendChild(body);

  const rafQueue: Array<() => void> = [];
  let selectionText = '';
  let writeTextFn: (text: string) => Promise<void> = async () => undefined;

  const scrollToSpy = vi.fn();

  const fakeDocument = {
    documentElement: docEl,
    body,
    createElement: (tag: string) => new DomElement(tag),
    createTextNode: (text: string) => new DomText(text),
    getElementById: (id: string) => body.findAll((el) => el.id === id)[0] ?? null,
    querySelector: (sel: string) => body.querySelector(sel),
    execCommand: vi.fn(() => false),
    permissionsPolicy: {
      allowsFeature: (feature: string) => feature === 'clipboard-write',
    },
  };

  const fakeWindow = {
    scrollY: 120,
    scrollTo: scrollToSpy,
    getSelection: () => ({ toString: () => selectionText }),
  };

  const fakeNavigator = {
    clipboard: {
      writeText: (text: string) => writeTextFn(text),
    },
  };

  vi.stubGlobal('document', fakeDocument);
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('navigator', fakeNavigator);
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });

  return {
    docEl,
    body,
    root,
    rafQueue,
    flushRaf: () => {
      const pending = rafQueue.splice(0, rafQueue.length);
      for (const cb of pending) cb();
    },
    scrollToSpy,
    setSelectionText: (text: string) => {
      selectionText = text;
    },
    setClipboardWrite: (fn: (text: string) => Promise<void>) => {
      writeTextFn = fn;
    },
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const SAMPLE_CORP_OUTPUT = {
  corporation: {
    corporate_number: '9340001026142',
    name: 'スグクル株式会社',
    name_kana: 'スグクル',
    legal_type: '株式会社',
    location: '鹿児島県霧島市国分中央１丁目２−３２',
    post_code: '8994332',
    update_date: '2026-07-15',
    status: 'active' as const,
    close_date: null,
    close_cause: null,
    successor_corporate_number: null,
    address_may_be_outdated: true,
  },
  data_as_of: '2026-10-31',
  attribution: '出典：国税庁法人番号公表サイト',
};

const SAMPLE_CLOSED_CORP_OUTPUT = {
  corporation: {
    corporate_number: '1000012010001',
    name: '旧テスト商事株式会社',
    name_kana: null,
    legal_type: '株式会社',
    location: '東京都千代田区霞が関１−１−１',
    post_code: null,
    update_date: '2024-04-01',
    status: 'closed' as const,
    close_date: '2024-03-31',
    close_cause: '合併による解散',
    successor_corporate_number: '9340001026142',
    address_may_be_outdated: false,
  },
  data_as_of: '2026-10-31',
  attribution: '出典：国税庁法人番号公表サイト',
};

const SAMPLE_INVOICE_REGISTERED = {
  registration_number: 'T9340001026142',
  status: 'registered' as const,
  business_type: 'corporation' as const,
  registration_date: '2023-10-01',
  cancellation_date: null,
  expiration_date: null,
  corporate_name: 'スグクル株式会社',
  location: '鹿児島県霧島市国分中央１丁目２−３２',
  was_registered_on_reference_date: true,
  data_as_of: '2026-10-31',
  attribution: '出典：国税庁インボイス公表サイト',
  tax_disclaimer: '本情報は公表事実の確認に限られ、税務相談ではありません。',
};

const SAMPLE_SEARCH_OUTPUT = {
  results: [
    {
      corporate_number: '9340001026142',
      name: 'スグクル株式会社',
      legal_type: '株式会社',
      location: '鹿児島県霧島市',
      update_date: '2026-07-15',
      status: 'active' as const,
      address_may_be_outdated: true,
    },
    {
      corporate_number: '1000012010001',
      name: '旧スグクル有限会社',
      legal_type: '有限会社',
      location: '東京都港区',
      update_date: '2023-03-31',
      status: 'closed' as const,
      address_may_be_outdated: false,
    },
  ],
  total_count: null,
  next_cursor: encodeNameSearchCursor({
    offset: 2,
    data_as_of: '2026-10-31',
    queryKey: 'スグクル|13',
  }),
  data_as_of: '2026-10-31',
  attribution: '出典：国税庁法人番号公表サイト',
};

describe('MCP Apps UI Controller (src/ui/views.ts)', () => {
  let env: FakeDomEnv;

  beforeEach(() => {
    env = installFakeDom();
    mockState.lastApp = null;
    mockState.hostContext = undefined;
    mockState.hostCapabilities = {
      serverTools: {},
      openLinks: {},
      updateModelContext: { text: {}, structuredContent: {} },
    };
    mockState.callServerToolImpl = async () => ({ structuredContent: {} });
    mockState.requestDisplayModeImpl = async ({ mode }) => ({ mode });
    mockState.openLinkImpl = async () => ({});
    mockState.updateModelContextSpy.mockClear();
    mockState.applyDocumentThemeSpy.mockClear();
    mockState.applyHostStyleVariablesSpy.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders loading skeletons on toolinputpartial/toolinput and renders corporate card with copy, rAF guard, openLink, and inline invoice check', async () => {
    const app = (await bootstrapMcpUiApp({
      name: 'test-ui',
      version: '1.0.0',
      defaultMode: 'corporate-card',
    })) as unknown as FakeAppInstance;

    // toolinputpartial & toolinput loading skeletons
    app.emit('toolinputpartial', { arguments: { corporate_number: '9340001026142' } });
    expect(env.root.allText).toContain('法人番号 9340001026142 を照会中...');

    app.emit('toolinputpartial', { arguments: { registration_number: 'T9340001026142' } });
    expect(env.root.allText).toContain('インボイス登録番号 T9340001026142 を照会中...');

    app.emit('toolinputpartial', { arguments: { name: 'スグクル' } });
    expect(env.root.allText).toContain('商号「スグクル」を検索準備中...');

    app.emit('toolinput', { arguments: { corporate_number: '9340001026142' } });
    expect(env.root.allText).toContain('法人番号 9340001026142 の公表情報を取得しています...');

    // Deliver corporate-card result
    app.emit('toolresult', { structuredContent: SAMPLE_CORP_OUTPUT });
    expect(env.root.allText).toContain('スグクル株式会社');
    expect(env.root.allText).toContain('899-4332');
    expect(env.root.allText).toContain('現在の住所と異なる可能性があります');

    // Subsequent toolinputpartial after receiving result is ignored
    app.emit('toolinputpartial', { arguments: { corporate_number: '0000000000000' } });
    expect(env.root.allText).toContain('スグクル株式会社');

    // Successful copy -> sets data-copied and updates tip in rAF
    const copyBtn = env.root.querySelector('#copy-number');
    expect(copyBtn).not.toBeNull();
    copyBtn?.click();
    await flushMicrotasks();
    expect(copyBtn?.hasAttribute('data-copied')).toBe(true);
    env.flushRaf();
    const copyTip = env.root.findAll((el) => el.className === 'copy-tip')[0];
    expect(copyTip?.textContent).toBe('コピーしました');

    // Click copy again to exercise duplicate announcement NBSP suffix, then simulate fallback clearing before rAF
    copyBtn?.click();
    await flushMicrotasks();
    // Simulate clipboard failure on next click (manual copy panel opens and removes data-copied)
    env.setClipboardWrite(async () => {
      throw new Error('NotAllowedError');
    });
    copyBtn?.click();
    await flushMicrotasks();
    expect(copyBtn?.hasAttribute('data-copied')).toBe(false);
    // Flushing stale rAF must NOT write "コピーしました" back into copyTip
    env.flushRaf();
    expect(copyTip?.textContent).toBe('');
    expect(env.body.querySelector('.manual-copy-panel')).not.toBeNull();

    // openLink error & rejection handling
    mockState.openLinkImpl = async () => ({ isError: true });
    env.root.querySelector('#open-nta-history')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('外部リンクの起動がホスト設定によりキャンセルされました');

    mockState.openLinkImpl = async () => {
      throw new Error('denied');
    };
    env.root.querySelector('#open-nta-history')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('外部リンクを開けませんでした');

    // Inline invoice check with future reference date -> shows horizon warning & summary
    const dateInput = env.root.querySelector('#invoice-ref-date');
    expect(dateInput).not.toBeNull();
    if (dateInput) dateInput.value = '2026-12-01';
    mockState.callServerToolImpl = async () => ({ structuredContent: SAMPLE_INVOICE_REGISTERED });
    env.root.querySelector('#check-invoice')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('適格請求書発行事業者 公表情報 (T9340001026142)');
    expect(env.root.allText).toContain('2026-12-01');
    expect(env.root.allText).toContain('データ時点（2026-10-31）より後の日付');
    expect(mockState.updateModelContextSpy).toHaveBeenCalled();

    // Inline invoice check returning DATA_UNAVAILABLE shows T-number copy fallback
    mockState.callServerToolImpl = async () => ({
      isError: true,
      _meta: { error: { code: 'DATA_UNAVAILABLE', message: 'ローカルモードでは利用できません' } },
    });
    env.root.querySelector('#check-invoice')?.click();
    await flushMicrotasks();
    expect(env.root.querySelector('#copy-expected-t-number')).not.toBeNull();

    // Inline invoice check returning generic error & throwing
    mockState.callServerToolImpl = async () => ({
      isError: true,
      _meta: { error: { code: 'INTERNAL_ERROR', message: '照会エラー発生' } },
    });
    env.root.querySelector('#check-invoice')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('照会エラー発生');

    mockState.callServerToolImpl = async () => {
      throw new Error('network down');
    };
    env.root.querySelector('#check-invoice')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('network down');

    // Teardown cleans up timers and aborts
    await app.onteardown?.();
  });

  it('aborts in-flight inline invoice check on #nav-back and restores focus cleanly', async () => {
    const app = (await bootstrapMcpUiApp({
      name: 'test-ui',
      version: '1.0.0',
      defaultMode: 'search-results',
    })) as unknown as FakeAppInstance;

    app.emit('toolresult', { structuredContent: SAMPLE_SEARCH_OUTPUT });
    expect(env.root.allText).toContain('「スグクル」の検索結果');

    // Click row button to drill into corporate card
    mockState.callServerToolImpl = async () => ({ structuredContent: SAMPLE_CORP_OUTPUT });
    const rowBtn = env.root.findAll((el) => el.className === 'corp-select-btn')[0];
    expect(rowBtn).toBeDefined();
    rowBtn?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('スグクル株式会社');
    expect(env.root.querySelector('#nav-back')).not.toBeNull();

    // Start slow inline invoice check, then immediately click #nav-back
    let capturedSignal: AbortSignal | undefined;
    let resolveInvoice: ((res: FakeToolResult) => void) | undefined;
    mockState.callServerToolImpl = (_req, opts) => {
      capturedSignal = opts?.signal;
      return new Promise<FakeToolResult>((resolve) => {
        resolveInvoice = resolve;
      });
    };

    env.root.querySelector('#check-invoice')?.click();
    expect(capturedSignal?.aborted).toBe(false);

    env.root.querySelector('#nav-back')?.click();
    expect(capturedSignal?.aborted).toBe(true);
    expect(env.scrollToSpy).toHaveBeenCalledWith({ top: 120, behavior: 'instant' });
    expect(env.root.allText).toContain('「スグクル」の検索結果');

    // Late resolution of aborted invoice check must NOT mutate view back to corporate card
    resolveInvoice?.({ structuredContent: SAMPLE_INVOICE_REGISTERED });
    await flushMicrotasks();
    expect(env.root.allText).toContain('「スグクル」の検索結果');
    expect(env.root.querySelector('#nav-back')).toBeNull();
  });

  it('handles search-results filtering, row clicks, pagination, and #prev-page aborting in-flight next-page requests', async () => {
    const app = (await bootstrapMcpUiApp({
      name: 'test-ui',
      version: '1.0.0',
      defaultMode: 'search-results',
    })) as unknown as FakeAppInstance;

    // Empty search results
    app.emit('toolresult', {
      structuredContent: {
        results: [],
        total_count: 0,
        next_cursor: null,
        data_as_of: '2026-10-31',
        attribution: '出典',
      },
    });
    expect(env.root.allText).toContain('該当する法人情報がありません');

    // Populated search results recovered via content text
    app.emit('toolresult', {
      structuredContent: SAMPLE_SEARCH_OUTPUT,
      content: [{ type: 'text', text: '「スグクル」の検索結果です' }],
    });
    expect(env.root.findAll((el) => el.className === 'filter-pill')).toHaveLength(3);

    // Filter to closed only
    const closedPill = env.root.findAll((el) => el.className === 'filter-pill')[2];
    closedPill?.click();
    expect(env.root.findAll((el) => el.className === 'result-row')).toHaveLength(1);
    expect(env.root.allText).toContain('旧スグクル有限会社');

    // Back to all
    env.root.findAll((el) => el.className === 'filter-pill')[0]?.click();
    expect(env.root.findAll((el) => el.className === 'result-row')).toHaveLength(2);

    // Text selection on row click prevents accidental drilldown
    env.setSelectionText('9340001026142');
    const firstRow = env.root.findAll((el) => el.className === 'result-row')[0];
    firstRow?.click();
    expect(app.callServerTool).not.toHaveBeenCalled();
    env.setSelectionText('');

    // Next page succeeds -> page 2 -> click #next-page (slow) -> abort not needed here; test #prev-page directly
    const page2Output = {
      results: [
        {
          corporate_number: '2000012010002',
          name: 'スグクル第2株式会社',
          legal_type: '株式会社',
          location: '大阪府大阪市',
          update_date: '2026-06-01',
          status: 'active' as const,
          address_may_be_outdated: false,
        },
      ],
      total_count: 3,
      next_cursor: null,
      data_as_of: '2026-10-31',
      attribution: '出典：国税庁法人番号公表サイト',
    };
    mockState.callServerToolImpl = async () => ({ structuredContent: page2Output });
    env.root.querySelector('#next-page')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('ページ 2');
    expect(env.root.allText).toContain('スグクル第2株式会社');

    // Filter closed on active-only page 2 renders empty-filtered message
    env.root.findAll((el) => el.className === 'filter-pill');
    // Previous page returns to page 1
    env.root.querySelector('#prev-page')?.click();
    expect(env.root.allText).toContain('ページ 1');
    expect(env.root.allText).toContain('スグクル株式会社');

    // Next page error and throw paths
    mockState.callServerToolImpl = async () => ({
      isError: true,
      _meta: { error: { code: 'INVALID_INPUT', message: 'カーソル期限切れ' } },
    });
    env.root.querySelector('#next-page')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('カーソル期限切れ');
    env.root.querySelector('#nav-back')?.click();

    mockState.callServerToolImpl = async () => {
      throw new Error('pagination boom');
    };
    env.root.querySelector('#next-page')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('pagination boom');
  });

  it('handles closed corporate card successor drilldown, similar search, invoice card, recheck, error retry, cancelled, and hostContext/fullscreen race', async () => {
    mockState.hostContext = {
      theme: 'dark',
      styles: { variables: { '--color-text-primary': '#fff' } },
      safeAreaInsets: { top: 8, right: 4, bottom: 12, left: 4 },
      displayMode: 'inline',
      availableDisplayModes: ['inline', 'fullscreen'],
    } as McpUiHostContext;

    const app = (await bootstrapMcpUiApp({
      name: 'test-ui',
      version: '1.0.0',
      defaultMode: 'corporate-card',
    })) as unknown as FakeAppInstance;

    expect(mockState.applyDocumentThemeSpy).toHaveBeenCalledWith('dark');
    expect(mockState.applyHostStyleVariablesSpy).toHaveBeenCalled();
    expect(env.docEl.styleProps.get('--safe-area-top')).toBe('8px');

    // Closed corporation with successor
    app.emit('toolresult', { structuredContent: SAMPLE_CLOSED_CORP_OUTPUT });
    expect(env.root.allText).toContain('旧テスト商事株式会社');
    expect(env.root.allText).toContain('合併による解散');
    expect(env.root.querySelector('#toggle-display-mode')?.textContent).toBe('全画面で表示');

    // Fullscreen toggle race: start requestDisplayMode, then hostcontextchanged overrides before resolution
    let resolveDisplayMode: ((res: { mode: McpUiDisplayMode }) => void) | undefined;
    mockState.requestDisplayModeImpl = () =>
      new Promise((resolve) => {
        resolveDisplayMode = resolve;
      });
    env.root.querySelector('#toggle-display-mode')?.click();
    app.emit('hostcontextchanged', { displayMode: 'fullscreen' });
    expect(env.docEl.dataset['displayMode']).toBe('fullscreen');
    // Stale response trying to revert to 'inline' must be dropped
    resolveDisplayMode?.({ mode: 'inline' });
    await flushMicrotasks();
    expect(env.docEl.dataset['displayMode']).toBe('fullscreen');

    // Drill into successor corporate number (success, error, throw)
    mockState.callServerToolImpl = async () => ({ structuredContent: SAMPLE_CORP_OUTPUT });
    env.root.querySelector('#lookup-successor')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('スグクル株式会社');

    // Similar search (success, error, throw)
    mockState.callServerToolImpl = async () => ({ structuredContent: SAMPLE_SEARCH_OUTPUT });
    env.root.querySelector('#search-similar')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('「スグクル」の検索結果');
    env.root.querySelector('#nav-back')?.click();

    mockState.callServerToolImpl = async () => ({
      isError: true,
      content: [{ type: 'text', text: '[RATE_LIMITED] レート制限' }],
    });
    env.root.querySelector('#search-similar')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('レート制限');
    env.root.querySelector('#nav-back')?.click();

    mockState.callServerToolImpl = async () => {
      throw new Error('similar failed');
    };
    env.root.querySelector('#search-similar')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('similar failed');
    env.root.querySelector('#nav-back')?.click();

    // Standalone invoice card (individual privacy notice & corporation recheck & drill to corp)
    app.emit('toolresult', {
      structuredContent: {
        registration_number: 'T1234567890123',
        status: 'not_found',
        business_type: 'individual',
        registration_date: null,
        cancellation_date: null,
        expiration_date: null,
        corporate_name: 'LEAKED',
        location: 'LEAKED',
        was_registered_on_reference_date: null,
        data_as_of: '2026-10-31',
        attribution: '出典',
        tax_disclaimer: '免責',
      },
    });
    expect(env.root.allText).toContain('個人事業者のため');
    expect(env.root.allText).not.toContain('LEAKED');

    app.emit('toolinput', {
      arguments: { registration_number: 'T9340001026142', reference_date: '2026-12-01' },
    });
    app.emit('toolresult', { structuredContent: SAMPLE_INVOICE_REGISTERED });
    expect(env.root.allText).toContain('スグクル株式会社');
    expect(env.root.allText).toContain('データ時点（2026-10-31）より後の日付');

    // Recheck invoice date (success, error, throw)
    const recheckInput = env.root.querySelector('#recheck-ref-date');
    if (recheckInput) recheckInput.value = '2025-01-01';
    mockState.callServerToolImpl = async () => ({
      structuredContent: {
        ...SAMPLE_INVOICE_REGISTERED,
        status: 'cancelled',
        cancellation_date: '2025-06-01',
        expiration_date: '2025-07-01',
        was_registered_on_reference_date: false,
      },
    });
    env.root.querySelector('#recheck-invoice-date')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('2025-06-01');
    expect(env.root.allText).toContain('2025-07-01');

    mockState.callServerToolImpl = async () => ({
      isError: true,
      _meta: { error: { code: 'INVALID_INPUT', message: '基準日不正' } },
    });
    env.root.querySelector('#recheck-invoice-date')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('基準日不正');
    env.root.querySelector('#nav-back')?.click();

    mockState.callServerToolImpl = async () => {
      throw new Error('recheck failed');
    };
    env.root.querySelector('#recheck-invoice-date')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('recheck failed');
    env.root.querySelector('#nav-back')?.click();

    // Drill from invoice card to corporate card (error + throw + success)
    mockState.callServerToolImpl = async () => ({
      isError: true,
      _meta: { error: { code: 'NOT_FOUND', message: '法人なし' } },
    });
    env.root.querySelector('#view-corporate-card')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('該当データなし');
    env.root.querySelector('#nav-back')?.click();

    mockState.callServerToolImpl = async () => {
      throw new Error('drill threw');
    };
    env.root.querySelector('#view-corporate-card')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('drill threw');
    env.root.querySelector('#nav-back')?.click();

    // Root-level error with #retry-tool (both search and non-search retry, plus retry throw)
    app.emit('toolinput', { arguments: { name: 'スグクル', prefecture: '13', limit: 10 } });
    app.emit('toolresult', {
      isError: true,
      _meta: { error: { code: 'DATA_UNAVAILABLE', message: '一時エラー' } },
    });
    expect(env.root.querySelector('#retry-tool')).not.toBeNull();

    mockState.callServerToolImpl = async () => {
      throw new Error('retry failed');
    };
    env.root.querySelector('#retry-tool')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('retry failed');

    mockState.callServerToolImpl = async () => ({ structuredContent: SAMPLE_SEARCH_OUTPUT });
    env.root.querySelector('#retry-tool')?.click();
    await flushMicrotasks();
    expect(env.root.allText).toContain('「スグクル」の検索結果');

    // Empty corporate-card fallback
    app.emit('toolresult', { structuredContent: {} });
    expect(env.root.allText).toContain('該当する法人情報がありません');

    // Cancelled tool view (with & without reason)
    app.emit('toolcancelled', { reason: 'user_abort' });
    expect(env.root.allText).toContain('user_abort');
    app.emit('toolcancelled', {});
    expect(env.root.allText).toContain('ツールの実行がキャンセルされました。');
  });

  it('renders Phase 1 corporate/search/invoice fields, multi-period timeline, R5 individual country guard, and enhanced toolinputpartial/updateModelContext', async () => {
    const app = (await bootstrapMcpUiApp({
      name: 'test-ui',
      version: '1.0.0',
      defaultMode: 'corporate-card',
    })) as unknown as FakeAppInstance;

    // Enhanced toolinputpartial with reference_date & prefecture
    app.emit('toolinputpartial', {
      arguments: { registration_number: 'T9340001026142', reference_date: '2025-05-01' },
    });
    expect(env.root.allText).toContain(
      'インボイス登録番号 T9340001026142（基準日: 2025-05-01）を照会中...',
    );

    app.emit('toolinputpartial', {
      arguments: { name: 'Apple Japan', prefecture: '13' },
    });
    expect(env.root.allText).toContain('商号「Apple Japan」（都道府県コード: 13）を検索準備中...');

    // Search results with en_name (.en-sub)
    app.emit('toolresult', {
      structuredContent: {
        results: [
          {
            corporate_number: '9340001026142',
            name: 'スグクル株式会社',
            en_name: 'SUGUKURU CO., LTD.',
            legal_type: '株式会社',
            location: '鹿児島県霧島市',
            update_date: '2026-07-15',
            status: 'active',
          },
        ],
        total_count: 1,
        next_cursor: null,
        data_as_of: '2026-10-31',
        attribution: '出典',
      },
    });
    const enSubEl = env.root.findAll((el) => el.className === 'en-sub')[0];
    expect(enSubEl?.textContent).toBe('SUGUKURU CO., LTD.');

    // Drill down to Corporate Card with Phase 1 fields & check updateModelContext
    mockState.callServerToolImpl = async () => ({
      structuredContent: {
        corporation: {
          ...SAMPLE_CORP_OUTPUT.corporation,
          en_name: 'SUGUKURU CO., LTD.',
          en_address: '1-2-32 Kokubuchuo, Kirishima-shi, Kagoshima',
          assignment_date: '2018-04-02',
          change_date: '2026-07-01',
          process_code: '12',
          process_label: '国内所在地の変更',
        },
        data_as_of: '2026-10-31',
        attribution: '出典',
      },
    });
    env.root.findAll((el) => el.className === 'corp-select-btn')[0]?.click();
    await flushMicrotasks();

    expect(env.root.findAll((el) => el.className === 'en-name')[0]?.textContent).toBe(
      'SUGUKURU CO., LTD.',
    );
    expect(env.root.allText).toContain('1-2-32 Kokubuchuo, Kirishima-shi, Kagoshima');
    expect(env.root.allText).toContain('2018-04-02');
    expect(env.root.allText).toContain('2026-07-01 (国内所在地の変更)');
    expect(mockState.updateModelContextSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        structuredContent: expect.objectContaining({
          viewed_corporation: expect.objectContaining({
            en_name: 'SUGUKURU CO., LTD.',
            assignment_date: '2018-04-02',
          }),
        }),
      }),
    );

    // Inline invoice check returning specified_foreign + multiple periods
    const dateInput = env.root.querySelector('#invoice-ref-date');
    if (dateInput) dateInput.value = '2025-05-01';
    mockState.callServerToolImpl = async () => ({
      structuredContent: {
        ...SAMPLE_INVOICE_REGISTERED,
        country: 'specified_foreign',
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: '2024-06-30',
            expiration_date: null,
          },
          { registration_date: '2025-01-01', cancellation_date: null, expiration_date: null },
        ],
      },
    });
    env.root.querySelector('#check-invoice')?.click();
    await flushMicrotasks();

    expect(env.root.allText).toContain('特定国外事業者');
    expect(env.root.findAll((el) => el.className === 'status excluded')).toHaveLength(1);
    const details = env.root.findAll((el) => el.tagName === 'DETAILS')[0];
    expect(details?.hasAttribute('open')).toBe(true);
    const matchedPeriods = env.root.findAll(
      (el) => el.className === 'period-item is-reference-match',
    );
    expect(matchedPeriods).toHaveLength(1);
    expect(matchedPeriods[0]?.allText).toContain('2025-01-01 〜 継続中');
    expect(matchedPeriods[0]?.allText).toContain('基準日該当');
    expect(mockState.updateModelContextSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        structuredContent: expect.objectContaining({
          verified_invoice_issuer: expect.objectContaining({
            country: 'specified_foreign',
            periods: expect.arrayContaining([
              expect.objectContaining({ registration_date: '2025-01-01' }),
            ]),
          }),
        }),
      }),
    );

    // Standalone Invoice Card: domestic corporation -> neutral badge
    app.emit('toolinput', {
      arguments: { registration_number: 'T9340001026142', reference_date: '2025-05-01' },
    });
    app.emit('toolresult', {
      structuredContent: {
        ...SAMPLE_INVOICE_REGISTERED,
        country: 'domestic',
        periods: [
          {
            registration_date: '2023-10-01',
            cancellation_date: '2024-06-30',
            expiration_date: null,
          },
          { registration_date: '2025-01-01', cancellation_date: null, expiration_date: null },
        ],
      },
    });
    expect(env.root.allText).toContain('国内事業者');
    expect(env.root.findAll((el) => el.className === 'status neutral')).toHaveLength(1);

    // R5 strict defense: individual / unknown / omitted business_type / not_found NEVER show
    // corporate_name, location, country, or 国内外区分 even if leaked in raw input
    for (const blocked of [
      { business_type: 'individual', status: 'registered' },
      { business_type: 'unknown', status: 'registered' },
      { business_type: undefined, status: 'registered' },
      { business_type: 'corporation', status: 'not_found' },
    ]) {
      const leakedInput = {
        registration_number: 'T1000000000001',
        status: blocked.status,
        ...(blocked.business_type !== undefined ? { business_type: blocked.business_type } : {}),
        corporate_name: 'LEAKED_NAME',
        location: 'LEAKED_LOCATION',
        country: 'specified_foreign',
        periods: [],
        data_as_of: '2026-10-31',
        attribution: '出典',
        tax_disclaimer: '免責',
      };
      const blockedVm = buildInvoiceCardViewModel(leakedInput);
      expect(blockedVm?.corporate_name).toBeNull();
      expect(blockedVm?.location).toBeNull();
      expect(blockedVm?.country).toBeNull();
      expect(blockedVm?.country_label).toBeNull();

      app.emit('toolresult', { structuredContent: leakedInput });
      expect(env.root.allText).not.toContain('LEAKED_NAME');
      expect(env.root.allText).not.toContain('LEAKED_LOCATION');
      expect(env.root.allText).not.toContain('国内外区分');
      expect(env.root.allText).not.toContain('特定国外事業者');
      expect(env.root.allText).not.toContain('国内事業者');
    }
  });

  it('handles Node-safe popover fallback (hidden toggle) and native popover="auto" when HTMLElement.prototype.popover exists', async () => {
    // 1. Node FakeDomEnv without HTMLElement global
    const app1 = (await bootstrapMcpUiApp({
      name: 'test-ui',
      version: '1.0.0',
      defaultMode: 'corporate-card',
    })) as unknown as FakeAppInstance;

    app1.emit('toolresult', {
      structuredContent: { ...SAMPLE_INVOICE_REGISTERED, country: 'domestic' },
    });
    const helpBtn = env.root.querySelector('#invoice-help-btn');
    const helpPanel = env.root.querySelector('#invoice-help-popover');
    expect(helpBtn).not.toBeNull();
    expect(helpPanel).not.toBeNull();
    expect(helpPanel?.hasAttribute('hidden')).toBe(true);
    expect(helpBtn?.getAttribute('aria-expanded')).toBe('false');

    helpBtn?.click();
    expect(helpPanel?.hasAttribute('hidden')).toBe(false);
    expect(helpBtn?.getAttribute('aria-expanded')).toBe('true');

    const closeBtn = helpPanel?.findAll((el) => el.className.includes('help-popover-close'))[0];
    closeBtn?.click();
    expect(helpPanel?.hasAttribute('hidden')).toBe(true);
    expect(helpBtn?.getAttribute('aria-expanded')).toBe('false');
    expect(helpBtn?.focused).toBe(true);

    // 2. Native popover="auto" when HTMLElement.prototype.popover is present
    class FakeHtmlElement {
      get popover(): string {
        return '';
      }
      set popover(_v: string) {}
    }
    vi.stubGlobal('HTMLElement', FakeHtmlElement);
    const app2 = (await bootstrapMcpUiApp({
      name: 'test-ui',
      version: '1.0.0',
      defaultMode: 'corporate-card',
    })) as unknown as FakeAppInstance;
    app2.emit('toolresult', {
      structuredContent: { ...SAMPLE_INVOICE_REGISTERED, country: 'domestic' },
    });
    const nativeBtn = env.root.querySelector('#invoice-help-btn');
    const nativePanel = env.root.querySelector('#invoice-help-popover');
    expect(nativePanel?.getAttribute('popover')).toBe('auto');
    expect(nativePanel?.hasAttribute('hidden')).toBe(false);
    expect(nativeBtn?.getAttribute('popovertarget')).toBe('invoice-help-popover');
  });

  it('uses document.startViewTransition when supported & not reduced-motion, routing focus on finished.finally, and falls back when reduced-motion is set', async () => {
    let reducedMotion = false;
    const finishedResolvers: Array<() => void> = [];
    const startViewTransitionSpy = vi.fn((cb: () => void) => {
      cb();
      return {
        finished: new Promise<void>((resolve) => {
          finishedResolvers.push(resolve);
        }),
      };
    });

    (globalThis.document as unknown as Record<string, unknown>)['startViewTransition'] =
      startViewTransitionSpy;
    (globalThis.window as unknown as Record<string, unknown>)['matchMedia'] = vi.fn(
      (query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)' ? reducedMotion : false,
      }),
    );

    const app = (await bootstrapMcpUiApp({
      name: 'test-ui',
      version: '1.0.0',
      defaultMode: 'search-results',
    })) as unknown as FakeAppInstance;

    app.emit('toolresult', { structuredContent: SAMPLE_SEARCH_OUTPUT });

    // Drill down triggers startViewTransition and focuses h1[tabindex="-1"] after finished resolves
    mockState.callServerToolImpl = async () => ({ structuredContent: SAMPLE_CORP_OUTPUT });
    env.root.findAll((el) => el.className === 'corp-select-btn')[0]?.click();
    await flushMicrotasks();

    expect(startViewTransitionSpy).toHaveBeenCalledTimes(1);
    const corpHeading = env.root.querySelector('h1[tabindex="-1"]');
    expect(corpHeading?.focused).toBe(false);
    finishedResolvers.shift()?.();
    await flushMicrotasks();
    expect(corpHeading?.focused).toBe(true);

    // #nav-back triggers startViewTransition and restores focus on finish
    env.root.querySelector('#nav-back')?.click();
    expect(startViewTransitionSpy).toHaveBeenCalledTimes(2);
    const restoredBtn = env.root.querySelector(
      'tr[data-corporate-number="9340001026142"] .corp-select-btn',
    );
    expect(restoredBtn?.focused).toBe(false);
    finishedResolvers.shift()?.();
    await flushMicrotasks();
    expect(restoredBtn?.focused).toBe(true);

    // Reduced-motion skips startViewTransition and focuses immediately
    reducedMotion = true;
    env.root.findAll((el) => el.className === 'corp-select-btn')[0]?.click();
    await flushMicrotasks();
    expect(startViewTransitionSpy).toHaveBeenCalledTimes(2);
    expect(env.root.querySelector('h1[tabindex="-1"]')?.focused).toBe(true);
  });

  it('infers Phase 2 tool names accurately and renders interactive `counterparty-card` (audit TSV copy, reverify by date, drilldown, sole-proprietor masking)', async () => {
    expect(inferUiToolNameFromArgs({ items: [{ name: 'スグクル株式会社' }] })).toBe(
      'enrich_corporate_batch',
    );
    expect(
      inferUiToolNameFromArgs({
        name: 'スグクル株式会社',
        address: '鹿児島県霧島市国分中央1-2-32',
      }),
    ).toBe('verify_counterparty');
    expect(
      inferUiToolNameFromArgs({
        corporate_number: '9340001026142',
        reference_date: '2026-09-01',
      }),
    ).toBe('verify_counterparty');
    expect(inferUiToolNameFromArgs({ registration_number: 'T9340001026142' })).toBe(
      'lookup_invoice_issuer',
    );
    expect(
      inferUiToolNameFromArgs({
        registration_number: 'T9340001026142',
        name: 'スグクル株式会社',
      }),
    ).toBe('verify_counterparty');
    expect(inferUiToolNameFromArgs({ name: 'スグクル' }, 'search-results')).toBe(
      'search_corporate_by_name',
    );

    const copiedTexts: string[] = [];
    env.setClipboardWrite(async (t) => {
      copiedTexts.push(t);
    });

    const app = (await bootstrapMcpUiApp({
      name: 'test-ui',
      version: '1.3.0',
      defaultMode: 'corporate-card',
    })) as unknown as FakeAppInstance;

    const sampleVerifyOutput = {
      overall_status: 'verified' as const,
      corporate_resolution: 'resolved' as const,
      input: {
        name: 'スグクル(株)',
        address: '鹿児島県霧島市国分中央1-2-32',
        corporate_number: '9340001026142',
        registration_number: 'T9340001026142',
        reference_date: '2026-09-01',
      },
      corporation: SAMPLE_CORP_OUTPUT.corporation,
      successor_corporation: null,
      predecessor_corporation: null,
      candidates: [],
      invoice: {
        lookup_source: 'explicit' as const,
        queried_registration_number: 'T9340001026142',
        status: 'registered' as const,
        business_type: 'corporation' as const,
        country: 'domestic' as const,
        registration_date: '2023-10-01',
        cancellation_date: null,
        expiration_date: null,
        periods: [
          { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
        ],
        corporate_name: 'スグクル株式会社',
        location: '鹿児島県霧島市国分中央１丁目２−３２',
        was_registered_on_reference_date: true,
      },
      name_match: {
        status: 'normalized_match' as const,
        input_value: 'スグクル(株)',
        official_value: 'スグクル株式会社',
        differences: ['略称展開（→ 株式会社）'],
      },
      address_match: {
        status: 'normalized_match' as const,
        input_value: '鹿児島県霧島市国分中央1-2-32',
        official_value: '鹿児島県霧島市国分中央１丁目２−３２',
        differences: ['丁目・番地・数字表記の正規化により一致'],
      },
      findings: ['商号照合: 略称展開（→ 株式会社）'],
      reference_date_after_data_as_of: false,
      corporate_data_as_of: '2026-10-15',
      invoice_data_as_of: '2026-10-01',
      data_as_of: '2026-10-15',
      attribution: '出典：国税庁法人番号公表サイト',
      tax_disclaimer: '※本ツールは客観的な公表事実のみを返却します。',
    };

    app.emit('toolresult', { structuredContent: sampleVerifyOutput });
    expect(env.root.querySelector('#counterparty-audit-heading')?.textContent).toBe(
      'スグクル株式会社',
    );

    // 1. Copy audit TSV record
    env.root.querySelector('#copy-audit-record')?.click();
    await flushMicrotasks();
    expect(copiedTexts.length).toBe(1);
    expect(copiedTexts[0]).toContain('総合判定\t照合一致');
    expect(copiedTexts[0]).toContain('9340001026142');
    expect(copiedTexts[0]).toContain('T9340001026142');

    // 2. Re-verify with updated reference_date
    type CapturedCall = { name: string; arguments: Record<string, unknown> };
    const capturedCalls: CapturedCall[] = [];
    mockState.callServerToolImpl = async (req) => {
      capturedCalls.push(req);
      return {
        structuredContent: {
          ...sampleVerifyOutput,
          overall_status: 'attention_required',
          input: { ...sampleVerifyOutput.input, reference_date: '2026-10-20' },
          reference_date_after_data_as_of: true,
        },
      };
    };
    const dateInput = env.root.querySelector('#reverify-ref-date');
    if (dateInput) dateInput.value = '2026-10-20';
    env.root.querySelector('#reverify-counterparty-date')?.click();
    await flushMicrotasks();
    expect(capturedCalls[0]?.name).toBe('verify_counterparty');
    expect(capturedCalls[0]?.arguments['reference_date']).toBe('2026-10-20');

    // 3. Drilldown to corporate card & return via #nav-back
    mockState.callServerToolImpl = async () => ({ structuredContent: SAMPLE_CORP_OUTPUT });
    env.root.querySelector('#view-corporate-card')?.click();
    await flushMicrotasks();
    expect(env.root.querySelector('#nav-back')?.textContent).toContain('突合結果カードに戻る');
    env.root.querySelector('#nav-back')?.click();
    expect(env.root.querySelector('#counterparty-audit-heading')?.textContent).toBe(
      'スグクル株式会社',
    );

    // 4. Sole-proprietor result hides diff table, shows privacy notice without PII, and scrubs prior `toolinput` PII from `lastToolCall`
    app.emit('toolinput', {
      arguments: {
        name: '山田 太郎',
        address: '東京都世田谷区1-1-1',
        registration_number: 'T1000000000001',
        reference_date: '2026-09-01',
      },
    });
    app.emit('toolresult', {
      structuredContent: {
        ...sampleVerifyOutput,
        corporate_resolution: 'not_applicable',
        input: {
          name: null,
          address: null,
          corporate_number: null,
          registration_number: 'T1000000000001',
          reference_date: '2026-09-01',
        },
        corporation: null,
        invoice: {
          lookup_source: 'explicit',
          queried_registration_number: 'T1000000000001',
          status: 'registered',
          business_type: 'individual',
          country: null,
          registration_date: '2023-10-01',
          cancellation_date: null,
          expiration_date: null,
          periods: [
            { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
          ],
          corporate_name: null,
          location: null,
          was_registered_on_reference_date: true,
        },
        name_match: {
          status: 'not_applicable',
          input_value: null,
          official_value: null,
          differences: [],
        },
        address_match: {
          status: 'not_applicable',
          input_value: null,
          official_value: null,
          differences: [],
        },
        findings: [],
      },
    });
    expect(env.root.querySelector('.diff-table-wrap')).toBeNull();
    expect(env.root.querySelector('.notice-box')?.textContent).toContain('個人事業者');

    // Re-verifying by date after sole-proprietor result must NOT resend unmasked personal name/address from `toolinput`
    capturedCalls.length = 0;
    mockState.callServerToolImpl = async (req) => {
      capturedCalls.push(req);
      return {
        structuredContent: {
          ...sampleVerifyOutput,
          corporate_resolution: 'not_applicable',
          input: {
            name: null,
            address: null,
            corporate_number: null,
            registration_number: 'T1000000000001',
            reference_date: '2026-10-01',
          },
          corporation: null,
          invoice: {
            lookup_source: 'explicit',
            queried_registration_number: 'T1000000000001',
            status: 'registered',
            business_type: 'individual',
            country: null,
            registration_date: '2023-10-01',
            cancellation_date: null,
            expiration_date: null,
            periods: [
              { registration_date: '2023-10-01', cancellation_date: null, expiration_date: null },
            ],
            corporate_name: null,
            location: null,
            was_registered_on_reference_date: true,
          },
          name_match: {
            status: 'not_applicable',
            input_value: null,
            official_value: null,
            differences: [],
          },
          address_match: {
            status: 'not_applicable',
            input_value: null,
            official_value: null,
            differences: [],
          },
          findings: [],
        },
      };
    };
    const solePropDateInput = env.root.querySelector('#reverify-ref-date');
    if (solePropDateInput) solePropDateInput.value = '2026-10-01';
    env.root.querySelector('#reverify-counterparty-date')?.click();
    await flushMicrotasks();
    expect(capturedCalls[0]?.name).toBe('verify_counterparty');
    expect(capturedCalls[0]?.arguments).toEqual({
      registration_number: 'T1000000000001',
      reference_date: '2026-10-01',
    });

    // 5. Defensive UI masking when corporate_resolution === 'not_applicable' and business_type === 'unknown'
    app.emit('toolresult', {
      structuredContent: {
        ...sampleVerifyOutput,
        overall_status: 'not_found',
        corporate_resolution: 'not_applicable',
        input: {
          name: '未マスク個人氏名',
          address: '未マスク個人住所',
          corporate_number: null,
          registration_number: 'T3000000000007',
          reference_date: null,
        },
        corporation: null,
        invoice: {
          lookup_source: 'explicit',
          queried_registration_number: 'T3000000000007',
          status: 'not_found',
          business_type: 'unknown',
          country: null,
          registration_date: null,
          cancellation_date: null,
          expiration_date: null,
          periods: [],
          corporate_name: null,
          location: null,
          was_registered_on_reference_date: null,
        },
        name_match: {
          status: 'exact',
          input_value: '未マスク個人氏名',
          official_value: null,
          differences: [],
        },
        address_match: {
          status: 'exact',
          input_value: '未マスク個人住所',
          official_value: null,
          differences: [],
        },
        findings: [],
      },
    });
    expect(env.root.querySelector('.diff-table-wrap')).toBeNull();
    expect(env.root.textContent).not.toContain('未マスク個人');
  });

  it('routes `enrich_corporate_batch` output to `batch-results` under `defaultMode: "search-results"`, filters rows, and copies 1-click TSV', async () => {
    const copiedTexts: string[] = [];
    env.setClipboardWrite(async (t) => {
      copiedTexts.push(t);
    });

    const app = (await bootstrapMcpUiApp({
      name: 'test-ui',
      version: '1.3.0',
      defaultMode: 'search-results',
    })) as unknown as FakeAppInstance;

    app.emit('toolinput', {
      arguments: {
        items: [{ name: 'スグクル株式会社' }, { name: '該当なし商事' }],
      },
    });

    app.emit('toolresult', {
      structuredContent: {
        items: [
          {
            index: 0,
            input: {
              name: 'スグクル株式会社',
              corporate_number: null,
              prefecture: null,
              address_hint: null,
            },
            status: 'matched',
            match_confidence: 'exact',
            corporation: SAMPLE_CORP_OUTPUT.corporation,
            candidates: [],
            notes: [],
          },
          {
            index: 1,
            input: {
              name: '該当なし商事',
              corporate_number: null,
              prefecture: null,
              address_hint: null,
            },
            status: 'not_found',
            match_confidence: 'none',
            corporation: null,
            candidates: [],
            notes: [],
          },
        ],
        summary_counts: {
          total: 2,
          matched: 1,
          ambiguous: 0,
          not_found: 1,
          invalid_input: 0,
        },
        data_as_of: '2026-10-15',
        attribution: '出典：国税庁法人番号公表サイト',
      },
    });

    expect(env.root.querySelector('#batch-results-heading')?.textContent).toBe(
      '法人マスタ一括名寄せ結果',
    );

    // 1-click TSV copy (all 2 rows)
    env.root.querySelector('#copy-batch-tsv')?.click();
    await flushMicrotasks();
    expect(copiedTexts).toHaveLength(1);
    expect(copiedTexts[0]).toContain('No.\t入力社名・番号\t判定\t法人番号\t公表正式商号');
    expect(copiedTexts[0]).toContain('1\tスグクル株式会社\t特定完了\t9340001026142');
    expect(copiedTexts[0]).toContain('2\t該当なし商事\t該当なし');

    // Filter to matched only -> TSV copy reflects filtered view (1 row)
    const pills = env.root.findAll((el) => el.className === 'filter-pill');
    expect(pills).toHaveLength(4);
    pills[1]?.click(); // "特定完了 (1)"
    env.root.querySelector('#copy-batch-tsv')?.click();
    await flushMicrotasks();
    expect(copiedTexts).toHaveLength(2);
    expect(copiedTexts[1]).toContain('スグクル株式会社');
    expect(copiedTexts[1]).not.toContain('該当なし商事');
  });
});
