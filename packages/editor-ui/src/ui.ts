export type ToastKind = 'info' | 'success' | 'error';

let toastHost: HTMLElement | null = null;

function host(): HTMLElement {
  if (!toastHost) {
    toastHost = document.createElement('div');
    toastHost.className = 'toast-host';
    document.body.appendChild(toastHost);
  }
  return toastHost;
}

/** Create a DOM element with optional class name and text content. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Transient status / error message shown in the top-right corner. */
export function toast(message: string, kind: ToastKind = 'info', timeoutMs = 7000): void {
  const node = el('div', `toast toast-${kind}`);
  const text = el('span', 'toast-text', message);
  const close = el('button', 'toast-close', '×');
  close.type = 'button';
  close.title = 'Dismiss';
  close.addEventListener('click', () => node.remove());
  node.append(text, close);
  host().appendChild(node);
  if (timeoutMs > 0) {
    window.setTimeout(() => node.remove(), timeoutMs);
  }
}

export function clearToasts(): void {
  host().innerHTML = '';
}

export function formatTime(value: string | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString();
}

export function formatJson(value: unknown): string {
  if (value === undefined) return '';
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}
