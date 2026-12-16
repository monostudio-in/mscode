import type {
  CursorBlinkingMode,
  CursorSmoothCaretAnimationMode,
} from '../../common/config/editorOptions';
import type { VirtualSide } from '../../common/core/SelectionState';

export type CaretMotionHint = 'explicit' | 'edit' | 'immediate';

export interface CursorPrepareArgs {
  hasSelection: boolean;
  hasMultipleCursors: boolean;
  freeHandleActive: boolean;
  caretLine: number;
  caretCol: number;
  virtualSide: VirtualSide;
  modelVersion: number;
  targetDocX: number;
  targetDocY: number;
  renderLeft: number;
  renderTop: number;
}

export interface CursorPaintState {
  opacity: number;
  scaleY: number;
  animPos: { x: number; y: number } | null;
}

const BLINK_PERIOD_MS = 1000;
const BLINK_IDLE_DELAY_MS = 500;
/**
 * Smooth caret = exponential follow (time constant, not a fixed-length tween): every frame the drawn
 * caret covers `1 - e^(-dt/TAU)` of the remaining distance to the *live* target. Fast typing or
 * key-repeat just keeps moving the target, so the caret glides instead of restarting an ease on
 * every keystroke (which looked like stutter/lag).
 */
const SMOOTH_TAU_MS = 38;
const SMOOTH_EPSILON_PX = 0.35;
/** Beyond this distance the caret jumps (scrolling to a far line should not make it fly across). */
const SMOOTH_MAX_TRAVEL_PX = 900;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export class CursorAnimationController {
  private onFrame: () => void;
  private blinkingMode: CursorBlinkingMode = 'blink';
  private smoothMode: CursorSmoothCaretAnimationMode = 'off';
  private focused = false;
  private hideOnBlur = false;
  private pointerHeld = false;
  private lastActivityAt = 0;
  private pendingHint: CaretMotionHint = 'immediate';

  private lastKey = '';
  private lastModelVersion = -1;
  private lastDocX = 0;
  private lastDocY = 0;
  private hasTrackedPos = false;

  private animCurX = 0;
  private animCurY = 0;
  private animToX = 0;
  private animToY = 0;
  private animLastAt = 0;
  private animActive = false;

  private blinkTimer: ReturnType<typeof setTimeout> | null = null;
  private rafId = 0;
  private disposed = false;

  constructor(onFrame: () => void) {
    this.onFrame = onFrame;
    this.lastActivityAt = nowMs();
  }

  setBlinkingMode(mode: CursorBlinkingMode): void {
    this.blinkingMode = mode;
    this.restartTimers();
  }

  getBlinkingMode(): CursorBlinkingMode {
    return this.blinkingMode;
  }

  setSmoothCaretMode(mode: CursorSmoothCaretAnimationMode): void {
    this.smoothMode = mode;
    if (mode === 'off') {
      this.animActive = false;
    }
  }

  setHideOnBlur(hide: boolean): void {
    this.hideOnBlur = hide;
  }

  setFocused(focused: boolean): void {
    this.focused = focused;
    this.lastActivityAt = nowMs();
    if (!focused) {
      this.clearTimers();
    } else {
      this.restartTimers();
    }
  }

  setPointerHeld(held: boolean): void {
    this.pointerHeld = held;
    this.lastActivityAt = nowMs();
    if (held) {
      this.animActive = false;
      this.clearTimers();
    } else if (this.focused) {
      this.restartTimers();
    }
  }

  notifyActivity(hint: CaretMotionHint = 'explicit'): void {
    this.lastActivityAt = nowMs();
    this.pendingHint = hint;
    if (hint === 'immediate') {
      this.animActive = false;
    }
    if (this.focused && !this.pointerHeld) {
      this.restartTimers();
    }
  }

  resetTracking(modelVersion: number): void {
    this.lastModelVersion = modelVersion;
    this.hasTrackedPos = false;
    this.animActive = false;
    this.lastKey = '';
    this.pendingHint = 'immediate';
  }

  preparePaint(args: CursorPrepareArgs): CursorPaintState {
    const now = nowMs();
    const key = `${args.caretLine}:${args.caretCol}:${args.virtualSide ?? ''}`;
    const shouldSmooth =
      !args.hasSelection &&
      !args.hasMultipleCursors &&
      !args.freeHandleActive &&
      !this.pointerHeld &&
      this.smoothMode !== 'off' &&
      (this.smoothMode === 'on' || this.pendingHint === 'explicit') &&
      this.pendingHint !== 'immediate';

    if (this.hasTrackedPos && (key !== this.lastKey || args.modelVersion !== this.lastModelVersion)) {
      const dx = Math.abs(args.targetDocX - this.lastDocX);
      const dy = Math.abs(args.targetDocY - this.lastDocY);
      if (shouldSmooth && (dx > 0.5 || dy > 0.5)) {
        if (!this.animActive) {
          this.animCurX = this.lastDocX;
          this.animCurY = this.lastDocY;
          this.animLastAt = now;
          this.animActive = true;
        }
        if (
          Math.abs(args.targetDocX - this.animCurX) > SMOOTH_MAX_TRAVEL_PX ||
          Math.abs(args.targetDocY - this.animCurY) > SMOOTH_MAX_TRAVEL_PX
        ) {
          this.animActive = false;
        }
      } else if (!shouldSmooth) {
        this.animActive = false;
      }
      // (same doc position after an edit/layout pass: keep any glide in progress — never snap)
    }

    this.lastKey = key;
    this.lastModelVersion = args.modelVersion;
    this.lastDocX = args.targetDocX;
    this.lastDocY = args.targetDocY;
    this.hasTrackedPos = true;
    this.pendingHint = 'explicit';

    let animPos: { x: number; y: number } | null = null;
    if (this.animActive) {
      // follow the live target (layout / scroll can move it mid-glide)
      this.animToX = args.targetDocX;
      this.animToY = args.targetDocY;
      const dt = Math.max(1, Math.min(48, now - this.animLastAt));
      this.animLastAt = now;
      const k = 1 - Math.exp(-dt / SMOOTH_TAU_MS);
      this.animCurX += (this.animToX - this.animCurX) * k;
      this.animCurY += (this.animToY - this.animCurY) * k;
      if (
        Math.abs(this.animToX - this.animCurX) < SMOOTH_EPSILON_PX &&
        Math.abs(this.animToY - this.animCurY) < SMOOTH_EPSILON_PX
      ) {
        this.animActive = false;
      } else {
        animPos = { x: this.animCurX - args.renderLeft, y: this.animCurY - args.renderTop };
        this.scheduleRaf();
      }
    }

    const { opacity, scaleY, needsContinuousRaf } = this.computeBlink(now);
    if (needsContinuousRaf) {
      this.scheduleRaf();
    } else if (this.focused && !this.pointerHeld && this.blinkingMode === 'blink') {
      this.scheduleBlinkTick(now);
    }

    return { opacity, scaleY, animPos };
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
  }

  private computeBlink(now: number): { opacity: number; scaleY: number; needsContinuousRaf: boolean } {
    if (!this.focused) return { opacity: this.hideOnBlur ? 0 : 0.45, scaleY: 1, needsContinuousRaf: false };
    if (this.pointerHeld || this.blinkingMode === 'solid') {
      return { opacity: 1, scaleY: 1, needsContinuousRaf: false };
    }
    const elapsed = now - this.lastActivityAt;
    if (elapsed < BLINK_IDLE_DELAY_MS) {
      return { opacity: 1, scaleY: 1, needsContinuousRaf: false };
    }
    const phase = ((elapsed - BLINK_IDLE_DELAY_MS) % BLINK_PERIOD_MS) / BLINK_PERIOD_MS;
    switch (this.blinkingMode) {
      case 'blink':
        return { opacity: phase < 0.5 ? 1 : 0, scaleY: 1, needsContinuousRaf: false };
      case 'smooth': {
        const wave = 0.5 + 0.5 * Math.cos(phase * Math.PI * 2);
        return { opacity: wave, scaleY: 1, needsContinuousRaf: true };
      }
      case 'phase': {
        const opacity = phase < 0.35 ? 1 : phase < 0.5 ? 1 - (phase - 0.35) / 0.15 : phase < 0.85 ? 0 : (phase - 0.85) / 0.15;
        return { opacity, scaleY: 1, needsContinuousRaf: true };
      }
      case 'expand': {
        const wave = 0.5 + 0.5 * Math.cos(phase * Math.PI * 2);
        return { opacity: 1, scaleY: 0.2 + 0.8 * wave, needsContinuousRaf: true };
      }
      default:
        return { opacity: 1, scaleY: 1, needsContinuousRaf: false };
    }
  }

  private scheduleRaf(): void {
    if (this.disposed || this.rafId || typeof requestAnimationFrame !== 'function') return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0;
      if (!this.disposed) this.onFrame();
    });
  }

  private scheduleBlinkTick(now: number): void {
    if (this.disposed || this.blinkTimer) return;
    const elapsed = now - this.lastActivityAt;
    let delay: number;
    if (elapsed < BLINK_IDLE_DELAY_MS) {
      delay = BLINK_IDLE_DELAY_MS - elapsed + 16;
    } else {
      const half = BLINK_PERIOD_MS / 2;
      const into = (elapsed - BLINK_IDLE_DELAY_MS) % half;
      delay = Math.max(16, half - into + 8);
    }
    this.blinkTimer = setTimeout(() => {
      this.blinkTimer = null;
      if (!this.disposed && this.focused) this.onFrame();
    }, delay);
  }

  private restartTimers(): void {
    this.clearTimers();
    if (!this.focused || this.pointerHeld || this.blinkingMode === 'solid') return;
    if (this.blinkingMode === 'blink') {
      this.scheduleBlinkTick(nowMs());
    } else {
      this.blinkTimer = setTimeout(() => {
        this.blinkTimer = null;
        if (!this.disposed && this.focused) this.scheduleRaf();
      }, BLINK_IDLE_DELAY_MS);
    }
  }

  private clearTimers(): void {
    if (this.blinkTimer) {
      clearTimeout(this.blinkTimer);
      this.blinkTimer = null;
    }
    if (this.rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }
}
