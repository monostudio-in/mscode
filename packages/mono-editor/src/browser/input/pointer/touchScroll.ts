import type { ViewController } from '../../view/ViewController';

export type ScrollAxis = 'none' | 'x' | 'y' | 'both';

export const AXIS_LOCK_RATIO = 1.25;

// ============================================================================
// Exact AOSP OverScroller.SplineOverScroller physics constants & LUTs
// ============================================================================
const SCROLL_FRICTION = 0.015; // ViewConfiguration.getScrollFriction()
const GRAVITY_EARTH = 9.80665;
const INCH_PER_METER = 39.37;
const DP_PER_INCH = 160; // CSS px ≈ Android dp
const PHYSICAL_COEFF = GRAVITY_EARTH * INCH_PER_METER * DP_PER_INCH * 0.84; // ≈ 51890.19 px/s²
const DECELERATION_RATE = Math.log(0.78) / Math.log(0.9); // ≈ 2.3582018
const INFLEXION = 0.35;
const START_TENSION = 0.5;
const END_TENSION = 1.0;
const P1 = START_TENSION * INFLEXION;
const P2 = 1.0 - END_TENSION * (1.0 - INFLEXION);
const NB_SAMPLES = 100;

// ViewConfiguration scaled fling thresholds (dp/s ≈ CSS px/s)
const MIN_FLING_VELOCITY_PX_S = 135;
const MAX_FLING_VELOCITY_PX_S = 7500;
const FLING_CHAIN_WINDOW_MS = 240;
const MIN_SEGMENT_DT_MS = 3;

// Exact AOSP VelocityTracker (Impulse strategy, Android 10+) constants
const RING_CAP = 20;
const HORIZON_MS = 100;
const ASSUME_STOPPED_MS = 40;

// Precomputed 101-entry spline position & time tables (built once at module load)
const SPLINE_POSITION = new Float32Array(NB_SAMPLES + 1);
const SPLINE_TIME = new Float32Array(NB_SAMPLES + 1);

(function initSplineTables() {
  let xMin = 0.0;
  let yMin = 0.0;
  for (let i = 0; i < NB_SAMPLES; i++) {
    const alpha = i / NB_SAMPLES;
    let xMax = 1.0;
    let x = 0.0;
    let tx = 0.0;
    let coef = 0.0;
    while (true) {
      x = xMin + (xMax - xMin) / 2.0;
      coef = 3.0 * x * (1.0 - x);
      tx = coef * ((1.0 - x) * P1 + x * P2) + x * x * x;
      if (Math.abs(tx - alpha) < 1e-5) break;
      if (tx > alpha) xMax = x;
      else xMin = x;
    }
    SPLINE_POSITION[i] = coef * ((1.0 - x) * START_TENSION + x) + x * x * x;

    let yMax = 1.0;
    let y = 0.0;
    let dy = 0.0;
    while (true) {
      y = yMin + (yMax - yMin) / 2.0;
      coef = 3.0 * y * (1.0 - y);
      dy = coef * ((1.0 - y) * START_TENSION + y) + y * y * y;
      if (Math.abs(dy - alpha) < 1e-5) break;
      if (dy > alpha) yMax = y;
      else yMin = y;
    }
    SPLINE_TIME[i] = coef * ((1.0 - y) * P1 + y * P2) + y * y * y;
  }
  SPLINE_POSITION[NB_SAMPLES] = 1.0;
  SPLINE_TIME[NB_SAMPLES] = 1.0;
})();

function getSplineDeceleration(velocityPxPerSec: number): number {
  return Math.log((INFLEXION * Math.abs(velocityPxPerSec)) / (SCROLL_FRICTION * PHYSICAL_COEFF));
}

function getSplineFlingDistance(velocityPxPerSec: number): number {
  const l = getSplineDeceleration(velocityPxPerSec);
  const decelMinusOne = DECELERATION_RATE - 1.0;
  return SCROLL_FRICTION * PHYSICAL_COEFF * Math.exp((DECELERATION_RATE / decelMinusOne) * l);
}

function getSplineFlingDuration(velocityPxPerSec: number): number {
  const l = getSplineDeceleration(velocityPxPerSec);
  const decelMinusOne = DECELERATION_RATE - 1.0;
  return Math.round(1000.0 * Math.exp(l / decelMinusOne));
}

function sampleSplinePosition(t: number): { pos: number; vel: number } {
  if (t >= 1) return { pos: 1, vel: 0 };
  if (t <= 0) return { pos: 0, vel: 1 };
  const idx = Math.min(NB_SAMPLES - 1, Math.floor(NB_SAMPLES * t));
  const tInf = idx / NB_SAMPLES;
  const tSup = (idx + 1) / NB_SAMPLES;
  const dInf = SPLINE_POSITION[idx]!;
  const dSup = SPLINE_POSITION[idx + 1]!;
  const vel = (dSup - dInf) / (tSup - tInf);
  const pos = dInf + (t - tInf) * vel;
  return { pos, vel };
}

function kineticEnergyToVelocity(work: number): number {
  return (work < 0 ? -1 : 1) * Math.sqrt(Math.abs(work) * 2.0);
}

interface AxisFlingState {
  active: boolean;
  startPos: number;
  distance: number; // signed total distance
  durationMs: number;
  currentVelPxS: number; // signed instantaneous velocity (px/s)
}

/**
 * Exact Android OverScroller (SplineOverScroller) + Impulse VelocityTracker
 * with zero per-event heap allocations, chained-fling momentum, and
 * frame-rate-independent spline position evaluation (60Hz / 90Hz / 120Hz / 144Hz).
 */
export class TouchScrollPhysics {
  // Zero-allocation fixed ring buffer for velocity tracking
  private readonly bufT = new Float64Array(RING_CAP);
  private readonly bufX = new Float64Array(RING_CAP);
  private readonly bufY = new Float64Array(RING_CAP);
  private bufHead = 0;
  private bufCount = 0;

  private flingRaf = 0;
  private flingStartT = 0;
  private disposed = false;

  // Chained fling memory (native Android consecutive-flick momentum boost)
  private lastStopTs = 0;
  private lastResidualVx = 0;
  private lastResidualVy = 0;

  private readonly axisX: AxisFlingState = {
    active: false,
    startPos: 0,
    distance: 0,
    durationMs: 0,
    currentVelPxS: 0,
  };
  private readonly axisY: AxisFlingState = {
    active: false,
    startPos: 0,
    distance: 0,
    durationMs: 0,
    currentVelPxS: 0,
  };

  get isFlinging(): boolean {
    return this.flingRaf !== 0;
  }

  resetSamples(): void {
    this.bufHead = 0;
    this.bufCount = 0;
  }

  pushSample(x: number, y: number, t: number): void {
    if (this.bufCount > 0) {
      const lastIdx = (this.bufHead - 1 + RING_CAP) % RING_CAP;
      const dt = t - this.bufT[lastIdx]!;
      if (dt < 0.5) {
        // Coalesce simultaneous timestamp to latest coordinates
        this.bufX[lastIdx] = x;
        this.bufY[lastIdx] = y;
        return;
      }
      if (dt > ASSUME_STOPPED_MS) {
        // Finger paused > 40ms: reset window just like Android VelocityTracker
        this.bufHead = 0;
        this.bufCount = 0;
      }
    }
    this.bufT[this.bufHead] = t;
    this.bufX[this.bufHead] = x;
    this.bufY[this.bufHead] = y;
    this.bufHead = (this.bufHead + 1) % RING_CAP;
    if (this.bufCount < RING_CAP) this.bufCount++;
  }

  /**
   * Computes pointer velocity in CSS px/ms using Android's Impulse VelocityTracker algorithm.
   */
  computeVelocity(now: number): { vx: number; vy: number } {
    if (this.bufCount < 2) return { vx: 0, vy: 0 };
    const newestIdx = (this.bufHead - 1 + RING_CAP) % RING_CAP;
    const newestT = this.bufT[newestIdx]!;
    if (now - newestT > ASSUME_STOPPED_MS) return { vx: 0, vy: 0 };

    // Walk backward from newest sample to find the oldest sample within HORIZON_MS
    let validCount = 1;
    for (let i = 1; i < this.bufCount; i++) {
      const idx = (newestIdx - i + RING_CAP) % RING_CAP;
      const prevIdx = (newestIdx - (i - 1) + RING_CAP) % RING_CAP;
      const age = newestT - this.bufT[idx]!;
      const gap = this.bufT[prevIdx]! - this.bufT[idx]!;
      if (age > HORIZON_MS || gap > ASSUME_STOPPED_MS) break;
      validCount++;
    }
    if (validCount < 2) return { vx: 0, vy: 0 };

    const oldestOffset = validCount - 1;
    const oldestIdx = (newestIdx - oldestOffset + RING_CAP) % RING_CAP;

    // 2-sample fast path (require valid time delta to prevent frame-stutter burst spikes)
    if (validCount === 2) {
      const dt = newestT - this.bufT[oldestIdx]!;
      if (dt < MIN_SEGMENT_DT_MS) return { vx: 0, vy: 0 };
      const scale = dt < 10 ? 0.8 : 1;
      const maxPxMs = MAX_FLING_VELOCITY_PX_S * 0.001;
      const clampMs = (v: number) => Math.max(-maxPxMs, Math.min(maxPxMs, v));
      return {
        vx: clampMs(((this.bufX[newestIdx]! - this.bufX[oldestIdx]!) / dt) * scale),
        vy: clampMs(((this.bufY[newestIdx]! - this.bufY[oldestIdx]!) / dt) * scale),
      };
    }

    // Exact AOSP ImpulseVelocityTrackerStrategy kinetic energy accumulation (oldest → newest)
    let workX = 0;
    let workY = 0;
    const clampSegV = (v: number) => Math.max(-MAX_FLING_VELOCITY_PX_S, Math.min(MAX_FLING_VELOCITY_PX_S, v));
    for (let step = oldestOffset; step > 0; step--) {
      const i0 = (newestIdx - step + RING_CAP) % RING_CAP;
      const i1 = (newestIdx - (step - 1) + RING_CAP) % RING_CAP;
      const dtMs = this.bufT[i1]! - this.bufT[i0]!;
      if (dtMs < MIN_SEGMENT_DT_MS) continue;
      const dtSec = dtMs * 0.001;

      const vPrevX = kineticEnergyToVelocity(workX);
      const vCurrX = clampSegV((this.bufX[i1]! - this.bufX[i0]!) / dtSec);
      workX += (vCurrX - vPrevX) * Math.abs(vCurrX);
      if (step === oldestOffset) workX *= 0.5;

      const vPrevY = kineticEnergyToVelocity(workY);
      const vCurrY = clampSegV((this.bufY[i1]! - this.bufY[i0]!) / dtSec);
      workY += (vCurrY - vPrevY) * Math.abs(vCurrY);
      if (step === oldestOffset) workY *= 0.5;
    }

    // Convert px/s → px/ms to match public interface
    return {
      vx: kineticEnergyToVelocity(workX) * 0.001,
      vy: kineticEnergyToVelocity(workY) * 0.001,
    };
  }

  /**
   * Stops any active fling immediately. Records residual velocity briefly so
   * rapid consecutive flicks in the same direction chain smoothly like Android.
   */
  stop(): boolean {
    const wasFlinging = this.flingRaf !== 0;
    if (wasFlinging) {
      cancelAnimationFrame(this.flingRaf);
      this.flingRaf = 0;
      this.lastStopTs = performance.now();
      this.lastResidualVx = this.axisX.active ? this.axisX.currentVelPxS : 0;
      this.lastResidualVy = this.axisY.active ? this.axisY.currentVelPxS : 0;
    } else {
      this.lastResidualVx = 0;
      this.lastResidualVy = 0;
    }
    this.axisX.active = false;
    this.axisY.active = false;
    this.axisX.currentVelPxS = 0;
    this.axisY.currentVelPxS = 0;
    return wasFlinging;
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
  }

  startFling(
    vxPxPerMs: number,
    vyPxPerMs: number,
    axis: ScrollAxis,
    view: ViewController,
    onTick: () => void,
    onEnd: () => void,
  ): void {
    const now = performance.now();
    const canChain = now - this.lastStopTs <= FLING_CHAIN_WINDOW_MS;
    const prevVx = canChain ? this.lastResidualVx : 0;
    const prevVy = canChain ? this.lastResidualVy : 0;
    this.stop();

    // Content scroll velocity is opposite to finger velocity (px/s)
    let sx = axis === 'y' ? 0 : -vxPxPerMs * 1000;
    let sy = axis === 'x' ? 0 : -vyPxPerMs * 1000;

    if (axis !== 'both') {
      const ax = Math.abs(sx);
      const ay = Math.abs(sy);
      if (ay > ax * AXIS_LOCK_RATIO) sx = 0;
      else if (ax > ay * AXIS_LOCK_RATIO) sy = 0;
    }

    // Apply Android chained-fling momentum boost if flicking in the same direction
    if (sx !== 0 && prevVx !== 0 && Math.sign(sx) === Math.sign(prevVx)) {
      sx += prevVx * 0.45;
    }
    if (sy !== 0 && prevVy !== 0 && Math.sign(sy) === Math.sign(prevVy)) {
      sy += prevVy * 0.45;
    }

    const clampVel = (v: number) => Math.max(-MAX_FLING_VELOCITY_PX_S, Math.min(MAX_FLING_VELOCITY_PX_S, v));
    sx = clampVel(sx);
    sy = clampVel(sy);

    const allowX = Math.abs(sx) >= MIN_FLING_VELOCITY_PX_S && view.getWordWrap() === 'off';
    const allowY = Math.abs(sy) >= MIN_FLING_VELOCITY_PX_S;
    if (!allowX && !allowY) return;

    if (allowX) {
      const dist = getSplineFlingDistance(sx);
      const dur = getSplineFlingDuration(sx);
      this.axisX.active = dur > 16 && dist > 0.5;
      this.axisX.startPos = view.scrollLeft;
      this.axisX.distance = Math.sign(sx) * dist;
      this.axisX.durationMs = dur;
      this.axisX.currentVelPxS = sx;
    }
    if (allowY) {
      const dist = getSplineFlingDistance(sy);
      const dur = getSplineFlingDuration(sy);
      this.axisY.active = dur > 16 && dist > 0.5;
      this.axisY.startPos = view.scrollTop;
      this.axisY.distance = Math.sign(sy) * dist;
      this.axisY.durationMs = dur;
      this.axisY.currentVelPxS = sy;
    }

    if (!this.axisX.active && !this.axisY.active) return;

    this.flingStartT = 0;
    const step = (ts: number) => {
      if (this.disposed) return;
      if (this.flingStartT === 0) {
        // Rebase frame 1 if main-thread stutter delayed rAF so the fling never teleports
        this.flingStartT = ts - now > 32 ? ts - 16 : now;
      }
      const elapsed = Math.max(0, ts - this.flingStartT);
      const prevTop = view.scrollTop;
      const prevLeft = view.scrollLeft;
      let anyActive = false;

      if (this.axisY.active) {
        if (elapsed >= this.axisY.durationMs) {
          view.scrollTop = Math.max(0, this.axisY.startPos + this.axisY.distance);
          this.axisY.active = false;
          this.axisY.currentVelPxS = 0;
        } else {
          const t = elapsed / this.axisY.durationMs;
          const sp = sampleSplinePosition(t);
          view.scrollTop = Math.max(0, this.axisY.startPos + this.axisY.distance * sp.pos);
          this.axisY.currentVelPxS = (this.axisY.distance * sp.vel) / (this.axisY.durationMs * 0.001);
          anyActive = true;
        }
      }

      if (this.axisX.active) {
        if (elapsed >= this.axisX.durationMs) {
          view.scrollLeft = Math.max(0, this.axisX.startPos + this.axisX.distance);
          this.axisX.active = false;
          this.axisX.currentVelPxS = 0;
        } else {
          const t = elapsed / this.axisX.durationMs;
          const sp = sampleSplinePosition(t);
          view.scrollLeft = Math.max(0, this.axisX.startPos + this.axisX.distance * sp.pos);
          this.axisX.currentVelPxS = (this.axisX.distance * sp.vel) / (this.axisX.durationMs * 0.001);
          anyActive = true;
        }
      }

      view.clampScrollPublic();
      // If we hit a scroll boundary on an active axis, terminate that axis cleanly
      if (this.axisY.active && elapsed > 20 && Math.abs(view.scrollTop - prevTop) < 0.01) {
        this.axisY.active = false;
        this.axisY.currentVelPxS = 0;
      }
      if (this.axisX.active && elapsed > 20 && Math.abs(view.scrollLeft - prevLeft) < 0.01) {
        this.axisX.active = false;
        this.axisX.currentVelPxS = 0;
      }

      view.paint();
      onTick();

      if (!anyActive || (!this.axisX.active && !this.axisY.active)) {
        this.flingRaf = 0;
        onEnd();
        return;
      }
      this.flingRaf = requestAnimationFrame(step);
    };
    this.flingRaf = requestAnimationFrame(step);
  }
}
