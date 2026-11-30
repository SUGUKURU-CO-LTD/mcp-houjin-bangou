/**
 * Clipboard copy helper & accessible inline manual-copy fallback panel.
 *
 * In sandboxed iframes where `clipboard-write` is disabled by the host or
 * browser Permissions Policy (e.g. Claude Connectors sandbox),
 * `navigator.clipboard.writeText()` rejects with `NotAllowedError` /
 * `SecurityError`, while `document.execCommand('copy')` can still return `true`
 * in Chromium without writing anything to the OS clipboard.
 *
 * This module prevents that false positive by:
 * 1. Checking host sandbox capabilities (`sandbox.permissions.clipboardWrite`)
 *    and `document.permissionsPolicy?.allowsFeature?.('clipboard-write')`.
 * 2. Never calling `document.execCommand('copy')` when `navigator.clipboard`
 *    exists or after any permission/API error.
 * 3. Opening a CSP-safe, accessible inline manual-copy panel with a
 *    pre-selected readonly `<input type="text">` (single-line) or `<textarea>`
 *    (multi-line TSV) whenever automatic copy is unavailable or rejected.
 */

export const MANUAL_COPY_GUIDANCE =
  'この環境では自動コピーが制限されています。選択済みのテキストを Ctrl+C / ⌘C でコピーしてください。';

export interface ClipboardHostCapabilities {
  sandbox?: {
    permissions?: {
      clipboardWrite?: unknown;
    };
  };
}

export interface DocumentWithPermissionsPolicy extends Document {
  permissionsPolicy?: {
    allowsFeature?: (feature: string) => boolean;
  };
  featurePolicy?: {
    allowsFeature?: (feature: string) => boolean;
  };
}

export interface ClipboardCopyEnv {
  doc: DocumentWithPermissionsPolicy;
  nav?: {
    clipboard?: {
      writeText?: (text: string) => Promise<void>;
    };
  };
  hostCapabilities?: ClipboardHostCapabilities;
}

export type ClipboardCopyOutcome =
  | { status: 'copied'; via: 'clipboard-api' | 'legacy-exec-command' }
  | {
      status: 'manual-fallback';
      reason: 'host-capability' | 'permissions-policy' | 'clipboard-error' | 'legacy-failed';
    };

/**
 * Returns true if the MCP host explicitly advertised `sandbox.permissions`
 * without granting `clipboardWrite`.
 */
export function isClipboardDisallowedByHost(
  hostCapabilities: ClipboardHostCapabilities | undefined,
): boolean {
  const permissions = hostCapabilities?.sandbox?.permissions;
  if (permissions === undefined) return false;
  return (
    permissions.clipboardWrite === undefined ||
    permissions.clipboardWrite === null ||
    permissions.clipboardWrite === false
  );
}

/**
 * Returns true if the browser Permissions Policy explicitly disallows
 * `clipboard-write` in the current document.
 */
export function isClipboardDisallowedByPolicy(doc: DocumentWithPermissionsPolicy): boolean {
  try {
    const policy = doc.permissionsPolicy ?? doc.featurePolicy;
    if (policy && typeof policy.allowsFeature === 'function') {
      return policy.allowsFeature('clipboard-write') === false;
    }
  } catch {
    // Ignore non-standard Permissions Policy access errors and fall through to runtime check.
  }
  return false;
}

/**
 * Legacy `execCommand('copy')` fallback — strictly restricted to environments
 * where `navigator.clipboard` itself does not exist and clipboard-write is not
 * disallowed by host capability or browser Permissions Policy.
 */
function legacyCopyText(doc: Document, text: string): boolean {
  const field = doc.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.setAttribute('readonly', '');
  field.className = 'visually-hidden';
  doc.body.appendChild(field);
  field.select();
  try {
    return typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

/**
 * Attempts to copy `text` to the clipboard without ever falsely succeeding
 * when `clipboard-write` is restricted.
 */
export async function attemptClipboardCopy(
  text: string,
  env: ClipboardCopyEnv,
): Promise<ClipboardCopyOutcome> {
  if (isClipboardDisallowedByHost(env.hostCapabilities)) {
    return { status: 'manual-fallback', reason: 'host-capability' };
  }

  if (isClipboardDisallowedByPolicy(env.doc)) {
    return { status: 'manual-fallback', reason: 'permissions-policy' };
  }

  const clipboard = env.nav?.clipboard;
  if (clipboard !== undefined) {
    if (typeof clipboard.writeText !== 'function') {
      return { status: 'manual-fallback', reason: 'clipboard-error' };
    }
    try {
      await clipboard.writeText(text);
      return { status: 'copied', via: 'clipboard-api' };
    } catch {
      // Never fall back to document.execCommand('copy') after a Clipboard API
      // rejection (NotAllowedError, SecurityError, etc.).
      return { status: 'manual-fallback', reason: 'clipboard-error' };
    }
  }

  // Only when `navigator.clipboard` itself does not exist at all, and never
  // inside a sandboxed host that has not explicitly granted `clipboardWrite`.
  if (
    env.hostCapabilities?.sandbox !== undefined &&
    (env.hostCapabilities.sandbox.permissions?.clipboardWrite === undefined ||
      env.hostCapabilities.sandbox.permissions?.clipboardWrite === null ||
      env.hostCapabilities.sandbox.permissions?.clipboardWrite === false)
  ) {
    return { status: 'manual-fallback', reason: 'host-capability' };
  }
  const ok = legacyCopyText(env.doc, text);
  if (ok) {
    return { status: 'copied', via: 'legacy-exec-command' };
  }
  return { status: 'manual-fallback', reason: 'legacy-failed' };
}

export interface ManualCopyPanelOptions {
  doc: Document;
  anchor: Element;
  triggerButton: HTMLButtonElement;
  sourceLabel: string;
  text: string;
}

/**
 * Removes any currently open manual-copy panel in the document and resets
 * disclosure attributes on its triggering button.
 */
export function closeManualCopyPanel(doc: Document): void {
  const existing = doc.querySelector<HTMLElement>('.manual-copy-panel');
  if (!existing) return;
  const sourceId = existing.getAttribute('data-copy-source');
  if (sourceId) {
    const prevTrigger = doc.getElementById(sourceId);
    prevTrigger?.removeAttribute('aria-expanded');
    prevTrigger?.removeAttribute('aria-controls');
  }
  existing.remove();
}

/**
 * Opens an accessible, CSP-safe inline manual-copy fallback panel immediately
 * after `anchor`, containing a pre-selected readonly `<textarea>` (for
 * multi-line text such as master-record TSV) or `<input type="text">` (for
 * single-line values such as corporate or invoice numbers).
 */
export function openManualCopyPanel(options: ManualCopyPanelOptions): HTMLElement {
  const { doc, anchor, triggerButton, sourceLabel, text } = options;
  closeManualCopyPanel(doc);

  const panel = doc.createElement('section');
  panel.id = 'manual-copy-panel';
  panel.className = 'manual-copy-panel';
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', '手動コピーパネル');
  if (triggerButton.id) {
    panel.setAttribute('data-copy-source', triggerButton.id);
  }

  const header = doc.createElement('div');
  header.className = 'manual-copy-header';

  const guidance = doc.createElement('p');
  guidance.id = 'manual-copy-guidance';
  guidance.className = 'manual-copy-guidance';
  guidance.setAttribute('role', 'status');
  guidance.textContent = MANUAL_COPY_GUIDANCE;

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn-ghost manual-copy-close';
  closeBtn.textContent = '閉じる';
  closeBtn.setAttribute('aria-label', '手動コピーパネルを閉じる');

  const dismiss = (): void => {
    panel.remove();
    triggerButton.removeAttribute('aria-expanded');
    triggerButton.removeAttribute('aria-controls');
    triggerButton.focus();
  };

  closeBtn.addEventListener('click', dismiss);
  header.append(guidance, closeBtn);

  const fieldLabel = doc.createElement('label');
  fieldLabel.className = 'visually-hidden';
  fieldLabel.setAttribute('for', 'manual-copy-field');
  fieldLabel.textContent = `コピー対象テキスト（${sourceLabel}）`;

  const isMultiline = text.includes('\n');
  let field: HTMLInputElement | HTMLTextAreaElement;
  if (isMultiline) {
    const textarea = doc.createElement('textarea');
    textarea.className = 'manual-copy-field manual-copy-textarea';
    const lineCount = text.split('\n').length;
    textarea.rows = Math.min(Math.max(lineCount, 4), 12);
    field = textarea;
  } else {
    const input = doc.createElement('input');
    input.type = 'text';
    input.className = 'manual-copy-field manual-copy-input';
    field = input;
  }

  field.id = 'manual-copy-field';
  field.readOnly = true;
  field.setAttribute('readonly', '');
  field.value = text;
  field.setAttribute('aria-describedby', 'manual-copy-guidance');

  const selectAll = (): void => {
    field.select();
    if (typeof field.setSelectionRange === 'function') {
      try {
        field.setSelectionRange(0, field.value.length);
      } catch {
        // Ignore if selection range is unsupported in a particular environment.
      }
    }
  };

  field.addEventListener('focus', selectAll);
  field.addEventListener('click', selectAll);

  panel.addEventListener('keydown', (ev: Event) => {
    const keyEv = ev as KeyboardEvent;
    if (keyEv.key === 'Escape') {
      keyEv.preventDefault();
      dismiss();
    }
  });

  panel.append(header, fieldLabel, field);

  const parent = anchor.parentNode;
  if (parent) {
    parent.insertBefore(panel, anchor.nextSibling);
  } else {
    doc.body.appendChild(panel);
  }

  triggerButton.setAttribute('aria-expanded', 'true');
  triggerButton.setAttribute('aria-controls', panel.id);

  field.focus();
  selectAll();

  return panel;
}

export interface CopyInteractionOptions {
  doc: DocumentWithPermissionsPolicy;
  nav?: ClipboardCopyEnv['nav'];
  hostCapabilities?: ClipboardHostCapabilities;
  anchor: Element;
  triggerButton: HTMLButtonElement;
  sourceLabel: string;
  text: string;
  onCopied: () => void;
  onFallback: () => void;
}

/**
 * Orchestrates a copy button click: runs `attemptClipboardCopy`, drops stale
 * completions if the view re-rendered while awaiting clipboard permission, and
 * either reports verified copy success or opens the inline manual-copy panel
 * without ever displaying a false-positive copy confirmation.
 */
export async function executeCopyInteraction(
  options: CopyInteractionOptions,
): Promise<ClipboardCopyOutcome | null> {
  const outcome = await attemptClipboardCopy(options.text, {
    doc: options.doc,
    nav: options.nav,
    hostCapabilities: options.hostCapabilities,
  });

  if (!options.triggerButton.isConnected) {
    return null;
  }

  if (outcome.status === 'copied') {
    closeManualCopyPanel(options.doc);
    options.onCopied();
    return outcome;
  }

  options.onFallback();
  openManualCopyPanel({
    doc: options.doc,
    anchor: options.anchor,
    triggerButton: options.triggerButton,
    sourceLabel: options.sourceLabel,
    text: options.text,
  });
  return outcome;
}
