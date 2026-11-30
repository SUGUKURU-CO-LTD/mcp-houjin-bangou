/**
 * Regression tests for MCP Apps UI clipboard handling & manual-copy fallback panel.
 *
 * Ensures that when `clipboard-write` is blocked (e.g. Claude Connectors sandboxed
 * iframe), `document.execCommand('copy')` is NEVER invoked and `"コピーしました"` is
 * NEVER shown falsely; instead an accessible, pre-selected inline manual-copy panel
 * renders with the exact target text (both single-line corporate/invoice numbers
 * and multi-line master-record TSV).
 */

import { describe, it, expect, vi } from 'vitest';
import {
  MANUAL_COPY_GUIDANCE,
  attemptClipboardCopy,
  closeManualCopyPanel,
  executeCopyInteraction,
  isClipboardDisallowedByHost,
  isClipboardAllowedByPolicy,
  openManualCopyPanel,
  type DocumentWithPermissionsPolicy,
} from '../../src/ui/clipboard.js';
import { buildCorporateCardViewModel, buildCorporateMasterCopyText } from '../../src/ui/shared.js';

interface MockListener {
  (event: { key?: string; preventDefault?: () => void }): void;
}

class MockElement {
  readonly tagName: string;
  id = '';
  className = '';
  type = '';
  value = '';
  readOnly = false;
  rows = 0;
  textContent = '';
  parentNode: MockElement | null = null;
  readonly children: MockElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, MockListener[]>();
  focused = false;
  selected = false;
  selectionStart = 0;
  selectionEnd = 0;

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get nextSibling(): MockElement | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    if (idx < 0 || idx + 1 >= this.parentNode.children.length) return null;
    return this.parentNode.children[idx + 1] ?? null;
  }

  get isConnected(): boolean {
    let curr: MockElement | null = this;
    while (curr !== null) {
      if (curr.tagName === 'BODY') return true;
      curr = curr.parentNode;
    }
    return false;
  }

  appendChild(child: MockElement): MockElement {
    child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: MockElement[]): void {
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  insertBefore(newNode: MockElement, referenceNode: MockElement | null): MockElement {
    newNode.remove();
    newNode.parentNode = this;
    if (!referenceNode) {
      this.children.push(newNode);
      return newNode;
    }
    const idx = this.children.indexOf(referenceNode);
    if (idx < 0) {
      this.children.push(newNode);
    } else {
      this.children.splice(idx, 0, newNode);
    }
    return newNode;
  }

  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) {
      this.parentNode.children.splice(idx, 1);
    }
    this.parentNode = null;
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

  addEventListener(eventName: string, fn: MockListener): void {
    const list = this.listeners.get(eventName) ?? [];
    list.push(fn);
    this.listeners.set(eventName, list);
  }

  dispatchEvent(
    eventName: string,
    event: { key?: string; preventDefault?: () => void } = {},
  ): void {
    for (const fn of this.listeners.get(eventName) ?? []) {
      fn(event);
    }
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

  findAll(predicate: (el: MockElement) => boolean): MockElement[] {
    const matches: MockElement[] = [];
    const walk = (node: MockElement): void => {
      if (predicate(node)) matches.push(node);
      for (const child of node.children) {
        walk(child);
      }
    };
    walk(this);
    return matches;
  }
}

function createMockDocument(options?: {
  execCommandResult?: boolean;
  allowsClipboardWrite?: boolean;
}): {
  doc: DocumentWithPermissionsPolicy;
  body: MockElement;
  execCommandSpy: ReturnType<typeof vi.fn>;
} {
  const body = new MockElement('body');
  const execCommandSpy = vi.fn(() => options?.execCommandResult ?? true);

  const doc = {
    body,
    createElement: (tag: string) => new MockElement(tag),
    querySelector: (selector: string) => {
      if (selector.startsWith('.')) {
        const cls = selector.slice(1);
        return body.findAll((el) => el.className.split(/\s+/).includes(cls))[0] ?? null;
      }
      if (selector.startsWith('#')) {
        const id = selector.slice(1);
        return body.findAll((el) => el.id === id)[0] ?? null;
      }
      return null;
    },
    getElementById: (id: string) => body.findAll((el) => el.id === id)[0] ?? null,
    execCommand: execCommandSpy,
    ...(options?.allowsClipboardWrite !== undefined
      ? {
          permissionsPolicy: {
            allowsFeature: (feature: string) =>
              feature === 'clipboard-write' ? options.allowsClipboardWrite === true : true,
          },
        }
      : {}),
  } as unknown as DocumentWithPermissionsPolicy;

  return { doc, body, execCommandSpy };
}

describe('UI Clipboard Helper & Manual-Copy Fallback (Claude Sandbox Regression)', () => {
  it('never calls execCommand and returns manual-fallback when navigator.clipboard.writeText throws NotAllowedError', async () => {
    const { doc, execCommandSpy } = createMockDocument({
      execCommandResult: true,
      allowsClipboardWrite: true,
    });
    const notAllowed = new Error('Write permission denied.');
    notAllowed.name = 'NotAllowedError';
    const writeText = vi.fn(async () => {
      throw notAllowed;
    });

    const outcome = await attemptClipboardCopy('9340001026142', {
      doc,
      nav: { clipboard: { writeText } },
      hostCapabilities: { sandbox: { permissions: { clipboardWrite: {} } } },
    });

    expect(writeText).toHaveBeenCalledWith('9340001026142');
    expect(execCommandSpy).not.toHaveBeenCalled();
    expect(outcome).toEqual({ status: 'manual-fallback', reason: 'clipboard-error' });
  });

  it('never calls execCommand and returns manual-fallback when navigator.clipboard.writeText throws SecurityError', async () => {
    const { doc, execCommandSpy } = createMockDocument({
      execCommandResult: true,
      allowsClipboardWrite: true,
    });
    const secErr = new Error('Blocked by sandbox.');
    secErr.name = 'SecurityError';
    const writeText = vi.fn(async () => {
      throw secErr;
    });

    const outcome = await attemptClipboardCopy('T9340001026142', {
      doc,
      nav: { clipboard: { writeText } },
    });

    expect(writeText).toHaveBeenCalledWith('T9340001026142');
    expect(execCommandSpy).not.toHaveBeenCalled();
    expect(outcome).toEqual({ status: 'manual-fallback', reason: 'clipboard-error' });
  });

  it('immediately falls back to manual copy when host sandbox.permissions omits clipboardWrite', async () => {
    const { doc, execCommandSpy } = createMockDocument({ execCommandResult: true });
    const writeText = vi.fn(async () => undefined);

    expect(isClipboardDisallowedByHost({ sandbox: { permissions: {} } })).toBe(true);
    expect(
      isClipboardDisallowedByHost({ sandbox: { permissions: { clipboardWrite: false } } }),
    ).toBe(true);
    expect(
      isClipboardDisallowedByHost({ sandbox: { permissions: { clipboardWrite: null } } }),
    ).toBe(true);
    expect(isClipboardDisallowedByHost({ sandbox: { permissions: { clipboardWrite: {} } } })).toBe(
      false,
    );
    expect(isClipboardDisallowedByHost(undefined)).toBe(false);

    const outcome = await attemptClipboardCopy('9340001026142', {
      doc,
      nav: { clipboard: { writeText } },
      hostCapabilities: { sandbox: { permissions: {} } },
    });

    expect(writeText).not.toHaveBeenCalled();
    expect(execCommandSpy).not.toHaveBeenCalled();
    expect(outcome).toEqual({ status: 'manual-fallback', reason: 'host-capability' });
  });

  it('immediately falls back to manual copy when document.permissionsPolicy disallows clipboard-write', async () => {
    const { doc, execCommandSpy } = createMockDocument({
      execCommandResult: true,
      allowsClipboardWrite: false,
    });
    const writeText = vi.fn(async () => undefined);

    expect(isClipboardAllowedByPolicy(doc)).toBe(false);

    const outcome = await attemptClipboardCopy('9340001026142', {
      doc,
      nav: { clipboard: { writeText } },
    });

    expect(writeText).not.toHaveBeenCalled();
    expect(execCommandSpy).not.toHaveBeenCalled();
    expect(outcome).toEqual({ status: 'manual-fallback', reason: 'permissions-policy' });
  });

  it('returns copied strictly when navigator.clipboard.writeText resolves', async () => {
    const { doc, execCommandSpy } = createMockDocument({
      execCommandResult: false,
      allowsClipboardWrite: true,
    });
    const writeText = vi.fn(async () => undefined);

    const outcome = await attemptClipboardCopy('9340001026142', {
      doc,
      nav: { clipboard: { writeText } },
      hostCapabilities: { sandbox: { permissions: { clipboardWrite: {} } } },
    });

    expect(writeText).toHaveBeenCalledWith('9340001026142');
    expect(execCommandSpy).not.toHaveBeenCalled();
    expect(outcome).toEqual({ status: 'copied', via: 'clipboard-api' });
  });

  it.each([false, true])(
    'opens the manual panel with no policy grant (Clipboard API present: %s)',
    async (hasClipboardApi) => {
      const { doc, body, execCommandSpy } = createMockDocument({ execCommandResult: true });
      const button = new MockElement('button');
      body.append(button);
      const writeText = vi.fn(async () => undefined);
      const onCopied = vi.fn();
      const onFallback = vi.fn();
      const text = '9340001026142';

      const outcome = await executeCopyInteraction({
        doc,
        nav: hasClipboardApi ? { clipboard: { writeText } } : {},
        anchor: button as unknown as Element,
        triggerButton: button as unknown as HTMLButtonElement,
        sourceLabel: '法人番号をコピー',
        text,
        onCopied,
        onFallback,
      });

      expect(outcome).toEqual({ status: 'manual-fallback', reason: 'permissions-policy' });
      expect(writeText).not.toHaveBeenCalled();
      expect(execCommandSpy).not.toHaveBeenCalled();
      expect(onCopied).not.toHaveBeenCalled();
      expect(onFallback).toHaveBeenCalledTimes(1);
      const input = body.findAll((el) => el.tagName === 'INPUT')[0];
      expect(input?.value).toBe(text);
      expect(input?.readOnly).toBe(true);
      expect(input?.selectionEnd).toBe(text.length);
    },
  );

  it('never uses execCommand when the policy grants access but Clipboard API is unavailable', async () => {
    const { doc, execCommandSpy } = createMockDocument({
      execCommandResult: true,
      allowsClipboardWrite: true,
    });
    expect(await attemptClipboardCopy('9340001026142', { doc, nav: {} })).toEqual({
      status: 'manual-fallback',
      reason: 'clipboard-error',
    });
    expect(execCommandSpy).not.toHaveBeenCalled();
  });

  it('orchestrates copy interaction on NotAllowedError: clears prior "コピーしました", never calls execCommand, and renders pre-selected readonly <input type="text">', async () => {
    const { doc, body, execCommandSpy } = createMockDocument({
      execCommandResult: true,
      allowsClipboardWrite: true,
    });
    const card = new MockElement('article');
    const actions = new MockElement('section');
    actions.className = 'actions';
    const btn = new MockElement('button');
    btn.id = 'copy-number';
    btn.setAttribute('data-copied', '');
    const tip = new MockElement('span');
    tip.className = 'copy-tip';
    tip.textContent = 'コピーしました';
    actions.append(btn, tip);
    card.append(actions);
    body.append(card);

    const onCopied = vi.fn(() => {
      btn.setAttribute('data-copied', '');
      tip.textContent = 'コピーしました';
    });
    const onFallback = vi.fn(() => {
      btn.removeAttribute('data-copied');
      tip.textContent = '';
    });

    const notAllowed = new Error('NotAllowedError');
    notAllowed.name = 'NotAllowedError';
    const outcome = await executeCopyInteraction({
      doc,
      nav: {
        clipboard: {
          writeText: async () => {
            throw notAllowed;
          },
        },
      },
      anchor: actions as unknown as Element,
      triggerButton: btn as unknown as HTMLButtonElement,
      sourceLabel: '法人番号をコピー',
      text: '9340001026142',
      onCopied,
      onFallback,
    });

    expect(outcome).toEqual({ status: 'manual-fallback', reason: 'clipboard-error' });
    expect(execCommandSpy).not.toHaveBeenCalled();
    expect(onCopied).not.toHaveBeenCalled();
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(btn.hasAttribute('data-copied')).toBe(false);
    expect(tip.textContent).not.toContain('コピーしました');

    const panel = body.findAll((el) => el.className === 'manual-copy-panel')[0];
    expect(panel).toBeDefined();
    if (!panel) return;
    expect(panel.getAttribute('role')).toBe('region');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(btn.getAttribute('aria-controls')).toBe('manual-copy-panel');

    const guidance = body.findAll((el) => el.className === 'manual-copy-guidance')[0];
    expect(guidance?.textContent).toBe(MANUAL_COPY_GUIDANCE);

    const inputs = panel.findAll((el) => el.tagName === 'INPUT');
    expect(inputs).toHaveLength(1);
    const input = inputs[0];
    expect(input).toBeDefined();
    if (!input) return;
    expect(input.type).toBe('text');
    expect(input.readOnly).toBe(true);
    expect(input.hasAttribute('readonly')).toBe(true);
    expect(input.value).toBe('9340001026142');
    expect(input.focused).toBe(true);
    expect(input.selected).toBe(true);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('9340001026142'.length);

    // Close button dismisses panel and restores focus to trigger button
    const closeBtn = panel.findAll((el) => el.className.includes('manual-copy-close'))[0];
    expect(closeBtn?.textContent).toBe('閉じる');
    closeBtn?.dispatchEvent('click');

    expect(body.findAll((el) => el.className === 'manual-copy-panel')).toHaveLength(0);
    expect(btn.hasAttribute('aria-expanded')).toBe(false);
    expect(btn.focused).toBe(true);
  });

  it('ignores stale async copy completion if the trigger button was detached by a re-render', async () => {
    const { doc, body } = createMockDocument({
      execCommandResult: true,
      allowsClipboardWrite: true,
    });
    const actions = new MockElement('section');
    actions.className = 'actions';
    const staleBtn = new MockElement('button');
    staleBtn.id = 'copy-number';
    actions.append(staleBtn);
    body.append(actions);

    let rejectWrite: ((err: Error) => void) | undefined;
    const writeText = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectWrite = reject;
        }),
    );

    const onCopied = vi.fn();
    const onFallback = vi.fn();

    const pending = executeCopyInteraction({
      doc,
      nav: { clipboard: { writeText } },
      anchor: actions as unknown as Element,
      triggerButton: staleBtn as unknown as HTMLButtonElement,
      sourceLabel: '法人番号をコピー',
      text: '9340001026142',
      onCopied,
      onFallback,
    });

    // Simulate view transition detaching the previous DOM before writeText settles
    actions.remove();
    expect(staleBtn.isConnected).toBe(false);

    const notAllowed = new Error('NotAllowedError');
    notAllowed.name = 'NotAllowedError';
    rejectWrite?.(notAllowed);

    const result = await pending;
    expect(result).toBeNull();
    expect(onCopied).not.toHaveBeenCalled();
    expect(onFallback).not.toHaveBeenCalled();
    expect(body.findAll((el) => el.className === 'manual-copy-panel')).toHaveLength(0);
  });

  it('closes any existing manual-copy panel and calls onCopied when writeText succeeds', async () => {
    const { doc, body } = createMockDocument({ allowsClipboardWrite: true });
    const actions = new MockElement('section');
    actions.className = 'actions';
    const btn = new MockElement('button');
    btn.id = 'copy-number';
    actions.append(btn);
    body.append(actions);

    openManualCopyPanel({
      doc,
      anchor: actions as unknown as Element,
      triggerButton: btn as unknown as HTMLButtonElement,
      sourceLabel: '法人番号をコピー',
      text: '9340001026142',
    });
    expect(body.findAll((el) => el.className === 'manual-copy-panel')).toHaveLength(1);

    const onCopied = vi.fn();
    const onFallback = vi.fn();
    const outcome = await executeCopyInteraction({
      doc,
      nav: { clipboard: { writeText: async () => undefined } },
      anchor: actions as unknown as Element,
      triggerButton: btn as unknown as HTMLButtonElement,
      sourceLabel: '法人番号をコピー',
      text: '9340001026142',
      onCopied,
      onFallback,
    });

    expect(outcome).toEqual({ status: 'copied', via: 'clipboard-api' });
    expect(onCopied).toHaveBeenCalledTimes(1);
    expect(onFallback).not.toHaveBeenCalled();
    expect(body.findAll((el) => el.className === 'manual-copy-panel')).toHaveLength(0);
    expect(btn.hasAttribute('aria-expanded')).toBe(false);
  });

  it('renders a pre-selected readonly <textarea> for multi-line master-record TSV and supports Escape dismissal & replacement', async () => {
    const { doc, body } = createMockDocument({ execCommandResult: true });
    const card = new MockElement('article');
    const actions = new MockElement('section');
    actions.className = 'actions';
    const numBtn = new MockElement('button');
    numBtn.id = 'copy-number';
    const masterBtn = new MockElement('button');
    masterBtn.id = 'copy-master-record';
    actions.append(numBtn, masterBtn);
    card.append(actions);
    body.append(card);

    const vm = buildCorporateCardViewModel({
      corporation: {
        corporate_number: '9340001026142',
        name: 'スグクル株式会社',
        name_kana: 'スグクル',
        legal_type: '株式会社',
        location: '鹿児島県霧島市国分中央１丁目２−３２',
        post_code: '8994332',
        update_date: '2026-07-15',
        status: 'active',
        close_date: null,
        close_cause: null,
        successor_corporate_number: null,
        address_may_be_outdated: false,
      },
      data_as_of: '2026-10-31',
      attribution: '出典：国税庁法人番号公表サイト',
    });
    expect(vm).not.toBeNull();
    if (!vm) return;
    const masterTsv = buildCorporateMasterCopyText(vm);
    expect(masterTsv).toContain('\n');
    expect(masterTsv).toContain('商号又は名称\tスグクル株式会社');
    expect(masterTsv).toContain('法人番号\t9340001026142');

    // Open single-line panel first, then open multi-line panel and verify replacement (only 1 panel)
    openManualCopyPanel({
      doc,
      anchor: actions as unknown as Element,
      triggerButton: numBtn as unknown as HTMLButtonElement,
      sourceLabel: '法人番号をコピー',
      text: '9340001026142',
    });

    const panel = openManualCopyPanel({
      doc,
      anchor: actions as unknown as Element,
      triggerButton: masterBtn as unknown as HTMLButtonElement,
      sourceLabel: 'マスタ登録用に一括コピー',
      text: masterTsv,
    }) as unknown as MockElement;

    expect(body.findAll((el) => el.className === 'manual-copy-panel')).toHaveLength(1);
    expect(numBtn.hasAttribute('aria-expanded')).toBe(false);
    expect(masterBtn.getAttribute('aria-expanded')).toBe('true');

    const textareas = panel.findAll((el) => el.tagName === 'TEXTAREA');
    expect(textareas).toHaveLength(1);
    const textarea = textareas[0];
    expect(textarea).toBeDefined();
    if (!textarea) return;
    expect(textarea.readOnly).toBe(true);
    expect(textarea.hasAttribute('readonly')).toBe(true);
    expect(textarea.value).toBe(masterTsv);
    expect(textarea.focused).toBe(true);
    expect(textarea.selected).toBe(true);
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(masterTsv.length);
    expect(textarea.rows).toBeGreaterThanOrEqual(4);

    // Pressing Escape dismisses panel and restores focus
    const preventDefault = vi.fn();
    panel.dispatchEvent('keydown', { key: 'Escape', preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(body.findAll((el) => el.className === 'manual-copy-panel')).toHaveLength(0);
    expect(masterBtn.focused).toBe(true);

    // Calling closeManualCopyPanel when already closed is a safe no-op
    expect(() => closeManualCopyPanel(doc)).not.toThrow();
  });

  it('drops an older pending copy interaction when a newer copy click completes first', async () => {
    const { doc, body } = createMockDocument({
      execCommandResult: true,
      allowsClipboardWrite: true,
    });
    const actions = new MockElement('section');
    actions.className = 'actions';
    const numBtn = new MockElement('button');
    numBtn.id = 'copy-number';
    const masterBtn = new MockElement('button');
    masterBtn.id = 'copy-master-record';
    actions.append(numBtn, masterBtn);
    body.append(actions);

    let resolveFirst: (() => void) | undefined;
    const slowWriteText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const onCopiedFirst = vi.fn();
    const onFallbackFirst = vi.fn();
    const firstPending = executeCopyInteraction({
      doc,
      nav: { clipboard: { writeText: slowWriteText } },
      anchor: actions as unknown as Element,
      triggerButton: numBtn as unknown as HTMLButtonElement,
      sourceLabel: '法人番号をコピー',
      text: '9340001026142',
      onCopied: onCopiedFirst,
      onFallback: onFallbackFirst,
    });

    // Second click fails immediately and opens manual-copy panel for masterBtn
    const onCopiedSecond = vi.fn();
    const onFallbackSecond = vi.fn();
    const secondOutcome = await executeCopyInteraction({
      doc,
      nav: {
        clipboard: {
          writeText: async () => {
            throw new Error('NotAllowedError');
          },
        },
      },
      anchor: actions as unknown as Element,
      triggerButton: masterBtn as unknown as HTMLButtonElement,
      sourceLabel: 'マスタ登録用に一括コピー',
      text: '商号又は名称\tスグクル株式会社\n法人番号\t9340001026142',
      onCopied: onCopiedSecond,
      onFallback: onFallbackSecond,
    });

    expect(secondOutcome).toEqual({ status: 'manual-fallback', reason: 'clipboard-error' });
    expect(body.findAll((el) => el.className === 'manual-copy-panel')).toHaveLength(1);

    // Late resolution of the first click must be dropped and must NOT close the second button's panel
    resolveFirst?.();
    const firstOutcome = await firstPending;
    expect(firstOutcome).toBeNull();
    expect(onCopiedFirst).not.toHaveBeenCalled();
    expect(onFallbackFirst).not.toHaveBeenCalled();
    expect(body.findAll((el) => el.className === 'manual-copy-panel')).toHaveLength(1);
    expect(masterBtn.getAttribute('aria-expanded')).toBe('true');
  });
});
