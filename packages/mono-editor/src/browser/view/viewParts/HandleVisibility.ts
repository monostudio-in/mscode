/**
 * Teardrop handle visibility policy:
 * - Scroll: optional hide (off by default); when enabled, finger up + scroll fully stopped → show
 * - Typing: hide; 3s after last type → fade in (light)
 * - Touch/hover handle or caret move: full opacity
 * - Idle 10s → fade; idle 20s → hide
 */

export type HandleVisState = 'hidden' | 'faded' | 'visible';

export interface HandleVisibilityOptions {
  hideOnScroll?: boolean;
  hideOnBlur?: boolean;
  idleFadeMs?: number | 'never';
  idleHideMs?: number | 'never';
}

export class HandleVisibility {
  /** Fade opacity for "faded" state */
  static readonly FADE_ALPHA = 0.4;
  static readonly TYPE_FADE_MS = 3000;
  static readonly IDLE_FADE_MS = 10000;
  static readonly IDLE_HIDE_MS = 20000;

  private state: HandleVisState = 'visible';
  private timers: ReturnType<typeof setTimeout>[] = [];
  private scrolling = false;
  private typing = false;
  private focused = true;
  private hideOnScroll = false;
  private hideOnBlur = false;
  private idleFadeMs: number | 'never' = HandleVisibility.IDLE_FADE_MS;
  private idleHideMs: number | 'never' = HandleVisibility.IDLE_HIDE_MS;
  private onChange: (state: HandleVisState, alpha: number) => void;

  constructor(
    onChange: (state: HandleVisState, alpha: number) => void,
    options?: HandleVisibilityOptions,
  ) {
    this.onChange = onChange;
    if (options) {
      this.applyOptions(options);
    }
  }

  private applyOptions(options: HandleVisibilityOptions): void {
    if (options.hideOnScroll !== undefined) {
      this.hideOnScroll = options.hideOnScroll;
    }
    if (options.hideOnBlur !== undefined) {
      this.hideOnBlur = options.hideOnBlur;
    }
    if (options.idleFadeMs !== undefined) {
      this.idleFadeMs =
        options.idleFadeMs === 'never'
          ? 'never'
          : Number.isFinite(options.idleFadeMs) && options.idleFadeMs > 0
            ? Math.round(options.idleFadeMs)
            : 'never';
    }
    if (options.idleHideMs !== undefined) {
      this.idleHideMs =
        options.idleHideMs === 'never'
          ? 'never'
          : Number.isFinite(options.idleHideMs) && options.idleHideMs > 0
            ? Math.round(options.idleHideMs)
            : 'never';
    }
  }

  setOptions(options: HandleVisibilityOptions): void {
    this.applyOptions(options);
    if (this.hideOnBlur && !this.focused) {
      this.clearTimers();
      this.setState('hidden');
      return;
    }
    if (!this.hideOnScroll && this.scrolling && this.state === 'hidden') {
      this.setState('visible');
    }
    if (!this.scrolling && !this.typing) {
      if (this.idleFadeMs === 'never' && this.state === 'faded') {
        this.setState('visible');
      }
      if (this.idleHideMs === 'never' && this.state === 'hidden') {
        this.setState('visible');
      }
      this.scheduleIdle();
    }
  }

  getState(): HandleVisState {
    return this.state;
  }

  getAlpha(): number {
    if (this.state === 'hidden') return 0;
    if (this.state === 'faded') return HandleVisibility.FADE_ALPHA;
    return 1;
  }

  dispose(): void {
    this.clearTimers();
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  private emit(): void {
    this.onChange(this.state, this.getAlpha());
  }

  private setState(s: HandleVisState): void {
    if (this.state === s) return;
    this.state = s;
    this.emit();
  }

  private scheduleIdle(): void {
    this.clearTimers();
    if (this.scrolling || this.typing || (!this.focused && this.hideOnBlur)) return;
    const fadeMs = typeof this.idleFadeMs === 'number' && this.idleFadeMs > 0 ? this.idleFadeMs : null;
    const hideMs = typeof this.idleHideMs === 'number' && this.idleHideMs > 0 ? this.idleHideMs : null;

    if (fadeMs !== null && (hideMs === null || fadeMs < hideMs)) {
      this.timers.push(
        setTimeout(() => {
          if (this.scrolling || this.typing || (!this.focused && this.hideOnBlur)) return;
          this.setState('faded');
        }, fadeMs),
      );
    }
    if (hideMs !== null) {
      this.timers.push(
        setTimeout(() => {
          if (this.scrolling || this.typing || (!this.focused && this.hideOnBlur)) return;
          this.setState('hidden');
        }, hideMs),
      );
    }
  }

  onFocus(): void {
    this.focused = true;
    this.clearTimers();
    this.setState('visible');
    this.scheduleIdle();
  }

  onBlur(): void {
    this.focused = false;
    this.scrolling = false;
    this.typing = false;
    this.clearTimers();
    if (this.hideOnBlur) {
      this.setState('hidden');
    }
  }

  /** Finger scrolling / wheel */
  onScrollStart(): void {
    this.scrolling = true;
    this.clearTimers();
    if (this.hideOnScroll || (!this.focused && this.hideOnBlur)) {
      this.setState('hidden');
    }
  }

  /** Finger up + fling finished */
  onScrollEnd(): void {
    this.scrolling = false;
    if (!this.focused && this.hideOnBlur) {
      this.setState('hidden');
      return;
    }
    if (this.hideOnScroll) {
      this.setState('visible');
    }
    this.scheduleIdle();
  }

  /** Character typed / edit */
  onType(): void {
    this.typing = true;
    this.clearTimers();
    this.setState('hidden');
    this.timers.push(
      setTimeout(() => {
        this.typing = false;
        if (!this.focused && this.hideOnBlur) {
          this.setState('hidden');
          return;
        }
        this.setState(this.idleFadeMs === 'never' ? 'visible' : 'faded');
        this.scheduleIdle();
      }, HandleVisibility.TYPE_FADE_MS),
    );
  }

  /** Tap, select, handle touch, caret placed */
  onUserInteract(): void {
    this.focused = true;
    this.typing = false;
    this.scrolling = false;
    this.clearTimers();
    this.setState('visible');
    this.scheduleIdle();
  }
}
