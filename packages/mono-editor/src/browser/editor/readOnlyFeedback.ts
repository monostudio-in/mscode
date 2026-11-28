import type { ReadOnlyMessageOption } from '../../common/config/editorOptions';

const DEFAULT_READ_ONLY_MESSAGE = 'Cannot edit in read-only editor';
const HIDE_DELAY_MS = 2200;

export function resolveReadOnlyMessageText(opt: ReadOnlyMessageOption | undefined): string {
  if (!opt) return DEFAULT_READ_ONLY_MESSAGE;
  const raw = typeof opt === 'string' ? opt : opt.value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : DEFAULT_READ_ONLY_MESSAGE;
}

/**
 * Lightweight floating hint displayed inside the editor when a user attempts to
 * mutate content while `readOnly: true` is active.
 */
export class ReadOnlyFeedbackWidget {
  private readonly host: HTMLElement;
  private el: HTMLDivElement | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(host: HTMLElement) {
    this.host = host;
  }

  show(
    messageOpt: ReadOnlyMessageOption | undefined,
    caretCoords: { x: number; y: number } | null,
    theme: { background: string; foreground: string; border: string },
  ): void {
    if (this.disposed) return;
    const text = resolveReadOnlyMessageText(messageOpt);
    if (!this.el) {
      const div = document.createElement('div');
      div.setAttribute('role', 'status');
      div.setAttribute('aria-live', 'polite');
      div.style.position = 'absolute';
      div.style.zIndex = '45';
      div.style.pointerEvents = 'none';
      div.style.padding = '4px 10px';
      div.style.borderRadius = '4px';
      div.style.fontSize = '12px';
      div.style.lineHeight = '1.35';
      div.style.maxWidth = '320px';
      div.style.whiteSpace = 'nowrap';
      div.style.overflow = 'hidden';
      div.style.textOverflow = 'ellipsis';
      div.style.boxShadow = '0 4px 14px rgba(0,0,0,0.28)';
      div.style.transition = 'opacity 140ms ease';
      this.host.appendChild(div);
      this.el = div;
    }

    const el = this.el;
    el.textContent = text;
    el.style.background = theme.background;
    el.style.color = theme.foreground;
    el.style.border = `1px solid ${theme.border}`;
    el.style.display = 'block';
    el.style.opacity = '1';

    const hostW = this.host.clientWidth || 320;
    const hostH = this.host.clientHeight || 200;
    if (caretCoords) {
      const left = Math.max(8, Math.min(hostW - 220, Math.round(caretCoords.x)));
      const top = caretCoords.y > 36
        ? Math.round(caretCoords.y - 32)
        : Math.min(hostH - 32, Math.round(caretCoords.y + 24));
      el.style.left = `${left}px`;
      el.style.top = `${Math.max(6, top)}px`;
    } else {
      el.style.left = '12px';
      el.style.top = '10px';
    }

    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.el) {
        this.el.style.opacity = '0';
        this.el.style.display = 'none';
      }
      this.timer = null;
    }, HIDE_DELAY_MS);
  }

  hide(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.el) {
      this.el.style.display = 'none';
      this.el.style.opacity = '0';
    }
  }

  dispose(): void {
    this.disposed = true;
    this.hide();
    if (this.el && this.el.parentElement) {
      this.el.parentElement.removeChild(this.el);
    }
    this.el = null;
  }
}
