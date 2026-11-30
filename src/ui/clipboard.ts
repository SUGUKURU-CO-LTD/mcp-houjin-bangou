/** Clipboard copy with an accessible manual fallback for embedded MCP Apps. */

export const MANUAL_COPY_GUIDANCE = '選択済みのテキストを Ctrl+C / ⌘C でコピーしてください。';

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
  | { status: 'copied'; via: 'clipboard-api' }
  | {
      status: 'manual-fallback';
      reason: 'host-capability' | 'permissions-policy' | 'clipboard-error';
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

/** Require an explicit browser grant before attempting an automatic write. */
export function isClipboardAllowedByPolicy(doc: DocumentWithPermissionsPolicy): boolean {
  try {
    const policy = doc.permissionsPolicy ?? doc.featurePolicy;
    return policy?.allowsFeature?.('clipboard-write') === true;
  } catch {
    return false;
  }
}

export async function attemptClipboardCopy(
  text: string,
  env: ClipboardCopyEnv,
): Promise<ClipboardCopyOutcome> {
  if (isClipboardDisallowedByHost(env.hostCapabilities)) {
    return { status: 'manual-fallback', reason: 'host-capability' };
  }
  if (!isClipboardAllowedByPolicy(env.doc)) {
    return { status: 'manual-fallback', reason: 'permissions-policy' };
  }

  const clipboard = env.nav?.clipboard;
  if (typeof clipboard?.writeText !== 'function') {
    return { status: 'manual-fallback', reason: 'clipboard-error' };
  }
  try {
    await clipboard.writeText(text);
    return { status: 'copied', via: 'clipboard-api' };
  } catch {
    return { status: 'manual-fallback', reason: 'clipboard-error' };
  }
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

const copyInteractionSeq = new WeakMap<Document, number>();

/**
 * Orchestrates a copy button click: runs `attemptClipboardCopy`, drops stale
 * completions if the view re-rendered or a newer copy interaction started while
 * awaiting clipboard permission, and either reports a completed Clipboard API
 * write or opens the manual-copy panel.
 */
export async function executeCopyInteraction(
  options: CopyInteractionOptions,
): Promise<ClipboardCopyOutcome | null> {
  const nextSeq = (copyInteractionSeq.get(options.doc) ?? 0) + 1;
  copyInteractionSeq.set(options.doc, nextSeq);

  const outcome = await attemptClipboardCopy(options.text, {
    doc: options.doc,
    nav: options.nav,
    hostCapabilities: options.hostCapabilities,
  });

  if (!options.triggerButton.isConnected || copyInteractionSeq.get(options.doc) !== nextSeq) {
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
