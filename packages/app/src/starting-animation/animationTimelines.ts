export type AnimationVariant = 'startup' | 'short-loop' | 'long-loop';

export type ScenePhaseId =
  | 'short-drop'
  | 'long-drop'
  | 'high-drop'
  | 'ball-drop'
  | 'ball-stretch'
  | 'wings-unfold'
  | 'm-hold'
  | 'final-m-hold'
  | 'pendulum-erase-left'
  | 'pendulum-draw-left'
  | 'pendulum-return'
  | 'glide-erase-right-arm'
  | 'sweep-erase-right-pillar'
  | 'wings-fold'
  | 'pillar-collapse'
  | 'ball-bounces'
  | 'drop-and-collapse';

export type PenToolMode = 'none' | 'eraser' | 'pen';

export interface SceneState {
  phase: ScenePhaseId;
  phaseLabel: string;
  toolMode: PenToolMode;
  centerPillar: {
    visible: boolean;
    topY: number;
    bottomY: number;
    scaleX: number;
    opacity: number;
  };
  leftPillar: {
    visible: boolean;
    x: number;
    opacity: number;
    eraseClipTopY: number;
  };
  rightPillar: {
    visible: boolean;
    x: number;
    opacity: number;
    eraseClipTopY: number;
  };
  rightUpArm: {
    visible: boolean;
    hingeX: number;
    hingeY: number;
    angleDeg: number;
    scaleY: number;
    opacity: number;
    eraseProgress: number;
  };
  penEraser: {
    visible: boolean;
    pivotX: number;
    pivotY: number;
    angleDeg: number;
    spanLength: number;
    sleeveLength: number;
    sleeveCenterRatio: number;
    opacity: number;
    borderStrength: number;
    scaleX: number;
    scaleY: number;
  };
}

/**
 * Modified startup sequence duration (16.26s total, non-looping):
 *   0..380ms      (380ms)  : small drop (`short-drop`)
 *   380..840ms    (460ms)  : deeper drop (`long-drop`)
 *   840..1480ms   (640ms)  : high rise & drop (`high-drop`)
 *   1480..1800ms  (320ms)  : immediately stands into center pillar | (`ball-stretch`)
 *   1800..2320ms  (520ms)  : unfolds into M (`wings-unfold`)
 *   2320..10320ms (8000ms) : holds steady at M (`m-hold` — full 8 seconds)
 *   10320..10740ms(420ms)  : M folds into | (`wings-fold`)
 *   10740..11020ms(280ms)  : | collapses into ball (`pillar-collapse`)
 *   11020..15420ms(4400ms) : ball bounces 10 times (`ball-bounces`)
 *   15420..15740ms(320ms)  : ball rises into | (`ball-stretch`)
 *   15740..16260ms(520ms)  : unfolds into permanent final M (`wings-unfold` -> `final-m-hold`)
 */
export const DEFAULT_STARTUP_DURATION_MS = 16260;
export const STARTUP_M_HOLD_DURATION_MS = 8000;
export const STARTUP_BOUNCE_COUNT = 10;

const T_SHORT_DROP_END = 380 / DEFAULT_STARTUP_DURATION_MS;
const T_LONG_DROP_END = 840 / DEFAULT_STARTUP_DURATION_MS;
const T_HIGH_DROP_END = 1480 / DEFAULT_STARTUP_DURATION_MS;
const T_PILLAR_UP_END = 1800 / DEFAULT_STARTUP_DURATION_MS;
const T_INITIAL_UNFOLD_END = 2320 / DEFAULT_STARTUP_DURATION_MS;
const T_HOLD_8S_END = 10320 / DEFAULT_STARTUP_DURATION_MS;
const T_FOLD_END = 10740 / DEFAULT_STARTUP_DURATION_MS;
const T_COLLAPSE_END = 11020 / DEFAULT_STARTUP_DURATION_MS;
const T_BOUNCES_END = 15420 / DEFAULT_STARTUP_DURATION_MS;
const T_FINAL_PILLAR_END = 15740 / DEFAULT_STARTUP_DURATION_MS;

export const STARTUP_INITIAL_M_PROGRESS = T_INITIAL_UNFOLD_END;
export const STARTUP_HOLD_END_PROGRESS = T_HOLD_8S_END;
export const STARTUP_BOUNCES_START_PROGRESS = T_COLLAPSE_END;
export const STARTUP_BOUNCES_END_PROGRESS = T_BOUNCES_END;

export const DEFAULT_SHORT_LOOP_DURATION_MS = 5800;
export const DEFAULT_LONG_LOOP_DURATION_MS = 6400;

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const invLerp = (a: number, b: number, v: number): number => clamp01((v - a) / (b - a));

const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
const easeInOutCubic = (t: number): number => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const easeInOutSine = (t: number): number => -(Math.cos(Math.PI * clamp01(t)) - 1) / 2;
const easeInQuad = (t: number): number => {
  const x = clamp01(t);
  return x * x;
};

const FULL_ARM_SPAN = 107.48;
const FULL_SLEEVE_LEN = 37.5;
const TOP_TIP_LEN = 49.18;
const BOT_TIP_LEN = 20.8;

/**
 * True parabolic gravity arc with natural mid-air hang-time and floor-pinned squash.
 */
function computeSingleBounce(u: number, height: number, squashAmount = 0.17) {
  if (u < 0.76) {
    const air = u / 0.76;
    const arc = 4 * air * (1 - air);
    const y = 202 - height * arc;
    const speedNorm = Math.abs(1 - 2 * air);
    const stretch = 0.08 * speedNorm;
    return {
      y,
      scaleX: 1 - stretch * 0.65,
      scaleY: 1 + stretch,
    };
  }
  const impact = (u - 0.76) / 0.24;
  const squash = Math.sin(impact * Math.PI) * squashAmount;
  const scaleX = 1 + squash;
  const scaleY = 1 - squash * 0.85;
  return {
    y: 202 + 21 * (1 - scaleY),
    scaleX,
    scaleY,
  };
}

function buildBallScene(
  phase: ScenePhaseId,
  phaseLabel: string,
  b: { y: number; scaleX: number; scaleY: number },
): SceneState {
  return {
    phase,
    phaseLabel,
    toolMode: 'none',
    centerPillar: { visible: false, topY: 202, bottomY: 202, scaleX: 1, opacity: 0 },
    leftPillar: { visible: false, x: 120, opacity: 0, eraseClipTopY: 17 },
    rightPillar: { visible: false, x: 120, opacity: 0, eraseClipTopY: 17 },
    rightUpArm: {
      visible: false,
      hingeX: 120,
      hingeY: 38,
      angleDeg: 0,
      scaleY: 0.45,
      opacity: 0,
      eraseProgress: 0,
    },
    penEraser: {
      visible: true,
      pivotX: 120,
      pivotY: b.y,
      angleDeg: 0,
      spanLength: 0,
      sleeveLength: 0,
      sleeveCenterRatio: 0.5,
      opacity: 1,
      borderStrength: 0,
      scaleX: b.scaleX,
      scaleY: b.scaleY,
    },
  };
}

function buildPillarStretchScene(u: number, phaseLabel = 'Rises into center pillar'): SceneState {
  const stretch = easeInOutCubic(u);
  return {
    phase: 'ball-stretch',
    phaseLabel,
    toolMode: 'none',
    centerPillar: {
      visible: true,
      topY: lerp(202, 38, stretch),
      bottomY: 202,
      scaleX: 1 - 0.1 * Math.sin(u * Math.PI),
      opacity: 1,
    },
    leftPillar: { visible: false, x: 120, opacity: 0, eraseClipTopY: 17 },
    rightPillar: { visible: false, x: 120, opacity: 0, eraseClipTopY: 17 },
    rightUpArm: {
      visible: false,
      hingeX: 120,
      hingeY: 38,
      angleDeg: 0,
      scaleY: 0.45,
      opacity: 0,
      eraseProgress: 0,
    },
    penEraser: {
      visible: false,
      pivotX: 120,
      pivotY: 202,
      angleDeg: 0,
      spanLength: 0,
      sleeveLength: 0,
      sleeveCenterRatio: 0.5,
      opacity: 0,
      borderStrength: 0,
      scaleX: 1,
      scaleY: 1,
    },
  };
}

function buildUnfoldedMScene(
  u: number,
  phase: ScenePhaseId,
  phaseLabel: string,
): SceneState {
  const eased = easeInOutCubic(u);
  const leftX = lerp(120, 44, eased);
  const rightX = lerp(120, 196, eased);

  return {
    phase,
    phaseLabel,
    toolMode: 'none',
    centerPillar: {
      visible: eased < 0.08,
      topY: 38,
      bottomY: 202,
      scaleX: 1,
      opacity: clamp01(1 - eased / 0.08),
    },
    leftPillar: {
      visible: true,
      x: leftX,
      opacity: clamp01(eased / 0.18),
      eraseClipTopY: 17,
    },
    rightPillar: {
      visible: true,
      x: rightX,
      opacity: 1,
      eraseClipTopY: 17,
    },
    rightUpArm: {
      visible: true,
      hingeX: rightX - 3.5 * eased,
      hingeY: 37.5,
      angleDeg: lerp(0, 43.46, eased),
      scaleY: lerp(0.45, 1, eased),
      opacity: clamp01(eased / 0.2),
      eraseProgress: 0,
    },
    penEraser: {
      visible: true,
      pivotX: 120,
      pivotY: 114,
      angleDeg: lerp(0, -45, eased),
      spanLength: lerp(34, FULL_ARM_SPAN, eased),
      sleeveLength: lerp(0, FULL_SLEEVE_LEN, clamp01((eased - 0.18) / 0.82)),
      sleeveCenterRatio: lerp(0.5, 0.632, eased),
      opacity: clamp01(eased / 0.22),
      borderStrength: 0,
      scaleX: 1,
      scaleY: 1,
    },
  };
}

function buildStaticMScene(phase: ScenePhaseId, phaseLabel: string): SceneState {
  return {
    phase,
    phaseLabel,
    toolMode: 'none',
    centerPillar: { visible: false, topY: 38, bottomY: 202, scaleX: 1, opacity: 0 },
    leftPillar: { visible: true, x: 44, opacity: 1, eraseClipTopY: 17 },
    rightPillar: { visible: true, x: 196, opacity: 1, eraseClipTopY: 17 },
    rightUpArm: {
      visible: true,
      hingeX: 192.5,
      hingeY: 37.5,
      angleDeg: 43.46,
      scaleY: 1,
      opacity: 1,
      eraseProgress: 0,
    },
    penEraser: {
      visible: true,
      pivotX: 120,
      pivotY: 114,
      angleDeg: -45,
      spanLength: FULL_ARM_SPAN,
      sleeveLength: FULL_SLEEVE_LEN,
      sleeveCenterRatio: 0.632,
      opacity: 1,
      borderStrength: 0,
      scaleX: 1,
      scaleY: 1,
    },
  };
}

/**
 * Keeps the outer pen/eraser tip aligned along the left bar (x = 44) by compressing
 * the middle #0060ad sleeve as the arm swings through horizontal (-90deg).
 */
function computeConstrainedLeftPendulum(angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  const sinNeg = Math.max(0.5, Math.sin(-rad));
  const spanLength = Math.min(FULL_ARM_SPAN, 76 / sinNeg);
  const sleeveLength = Math.max(4, spanLength - (TOP_TIP_LEN + BOT_TIP_LEN));
  const sleeveCenterRatio = (TOP_TIP_LEN + sleeveLength / 2) / spanLength;
  const tipY = 114 - spanLength * Math.cos(rad);
  const progressY = clamp01((tipY - 38) / (190 - 38));
  const clipTopY = lerp(17, 226, progressY);
  return { spanLength, sleeveLength, sleeveCenterRatio, clipTopY };
}

/**
 * CUSTOM MONO STUDIO STARTING ANIMATION (16.26s non-looping timeline):
 * 1. Small initial drop (`short-drop`: 22px)
 * 2. Slightly bigger second drop (`long-drop`: 50px)
 * 3. High rise & drop (`high-drop`: 118px) -> immediately rises into vertical bar `|` -> unfolds to `M`
 * 4. Holds stably at `M` for 8 full seconds (`m-hold`)
 * 5. Folds `M` -> collapses into ball -> ball bounces 10 times (`ball-bounces`)
 * 6. Rises into `|` -> unfolds back into `M` and remains statically settled forever (`final-m-hold`, no loop)
 */
export function computeFinalStartupScene(rawT: number): SceneState {
  const t = clamp01(rawT);

  // Beat 1: Small initial drop (height 22px)
  if (t < T_SHORT_DROP_END) {
    const u = invLerp(0, T_SHORT_DROP_END, t);
    return buildBallScene('short-drop', 'Small initial drop', computeSingleBounce(u, 22, 0.14));
  }

  // Beat 2: Deeper second drop (height 50px)
  if (t < T_LONG_DROP_END) {
    const u = invLerp(T_SHORT_DROP_END, T_LONG_DROP_END, t);
    return buildBallScene('long-drop', 'Deeper second drop', computeSingleBounce(u, 50, 0.18));
  }

  // Beat 3: High rise + drop (height 118px)
  if (t < T_HIGH_DROP_END) {
    const u = invLerp(T_LONG_DROP_END, T_HIGH_DROP_END, t);
    return buildBallScene('high-drop', 'High rise drop', computeSingleBounce(u, 118, 0.22));
  }

  // Beat 4: Rebounds straight from the high drop into center vertical bar |
  if (t < T_PILLAR_UP_END) {
    const u = invLerp(T_HIGH_DROP_END, T_PILLAR_UP_END, t);
    return buildPillarStretchScene(u, 'Rises into center pillar');
  }

  // Beat 5: Unfolds into Mono Studio M
  if (t < T_INITIAL_UNFOLD_END) {
    const u = invLerp(T_PILLAR_UP_END, T_INITIAL_UNFOLD_END, t);
    return buildUnfoldedMScene(u, 'wings-unfold', 'Unfolds smoothly into M');
  }

  // Beat 6: Holds stably at M for 8 seconds
  if (t < T_HOLD_8S_END) {
    return buildStaticMScene('m-hold', 'Mono Studio M (stable hold)');
  }

  // Beat 7: Folds M cleanly back into center bar |
  if (t < T_FOLD_END) {
    const u = easeInOutCubic(invLerp(T_HOLD_8S_END, T_FOLD_END, t));
    const leftX = lerp(44, 120, u);
    const rightX = lerp(196, 120, u);

    return {
      phase: 'wings-fold',
      phaseLabel: 'Folds back into center bar',
      toolMode: 'none',
      centerPillar: {
        visible: u > 0.92,
        topY: 38,
        bottomY: 202,
        scaleX: 1,
        opacity: clamp01((u - 0.92) / 0.08),
      },
      leftPillar: {
        visible: u < 0.95,
        x: leftX,
        opacity: clamp01(1 - (u - 0.78) / 0.17),
        eraseClipTopY: 17,
      },
      rightPillar: {
        visible: true,
        x: rightX,
        opacity: 1,
        eraseClipTopY: 17,
      },
      rightUpArm: {
        visible: u < 0.95,
        hingeX: rightX - 3.5 * (1 - u),
        hingeY: 37.5,
        angleDeg: lerp(43.46, 0, u),
        scaleY: lerp(1, 0.45, u),
        opacity: clamp01(1 - (u - 0.76) / 0.19),
        eraseProgress: 0,
      },
      penEraser: {
        visible: u < 0.95,
        pivotX: 120,
        pivotY: 114,
        angleDeg: lerp(-45, 0, u),
        spanLength: lerp(FULL_ARM_SPAN, 34, u),
        sleeveLength: lerp(FULL_SLEEVE_LEN, 0, clamp01(u / 0.75)),
        sleeveCenterRatio: lerp(0.632, 0.5, u),
        opacity: clamp01(1 - (u - 0.75) / 0.2),
        borderStrength: 0,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  // Beat 8: Collapses center bar into ball
  if (t < T_COLLAPSE_END) {
    const u = invLerp(T_FOLD_END, T_COLLAPSE_END, t);
    const collapse = easeInOutCubic(u);
    return {
      phase: 'pillar-collapse',
      phaseLabel: 'Drops into bouncing ball',
      toolMode: 'none',
      centerPillar: {
        visible: true,
        topY: lerp(38, 202, collapse),
        bottomY: 202,
        scaleX: 1 + 0.12 * Math.sin(u * Math.PI),
        opacity: 1,
      },
      leftPillar: { visible: false, x: 120, opacity: 0, eraseClipTopY: 17 },
      rightPillar: { visible: false, x: 120, opacity: 0, eraseClipTopY: 17 },
      rightUpArm: {
        visible: false,
        hingeX: 120,
        hingeY: 38,
        angleDeg: 0,
        scaleY: 0.45,
        opacity: 0,
        eraseProgress: 0,
      },
      penEraser: {
        visible: false,
        pivotX: 120,
        pivotY: 202,
        angleDeg: 0,
        spanLength: 0,
        sleeveLength: 0,
        sleeveCenterRatio: 0.5,
        opacity: 0,
        borderStrength: 0,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  // Beat 9: Ball bounces 10 times
  if (t < T_BOUNCES_END) {
    const bounceTotalU = invLerp(T_COLLAPSE_END, T_BOUNCES_END, t);
    const scaled = bounceTotalU * STARTUP_BOUNCE_COUNT;
    const bounceIdx = Math.min(STARTUP_BOUNCE_COUNT - 1, Math.floor(scaled));
    const localU = scaled - bounceIdx;
    const bounceHeights = [56, 50, 45, 40, 35, 30, 26, 22, 18, 15];
    const b = computeSingleBounce(localU, bounceHeights[bounceIdx], 0.18);
    return buildBallScene(
      'ball-bounces',
      `Ball bounce ${bounceIdx + 1} of ${STARTUP_BOUNCE_COUNT}`,
      b,
    );
  }

  // Beat 10: Rises back into vertical bar |
  if (t < T_FINAL_PILLAR_END) {
    const u = invLerp(T_BOUNCES_END, T_FINAL_PILLAR_END, t);
    return buildPillarStretchScene(u, 'Reforms center pillar');
  }

  // Beat 11: Unfolds back into final M and stops permanently (no further change or loop)
  if (t < 0.998) {
    const u = invLerp(T_FINAL_PILLAR_END, 1.0, t);
    return buildUnfoldedMScene(u, 'wings-unfold', 'Returns cleanly to M');
  }

  return buildStaticMScene('final-m-hold', 'Mono Studio ready');
}

/**
 * SHORT LOOP ANIMATION (~5.8s):
 * 1 drop -> pillar -> M -> downswing erase / upswing pen-draw -> fold -> 6 slow drops -> loop
 */
export function computeShortLoopScene(rawT: number): SceneState {
  const t = ((rawT % 1) + 1) % 1;

  if (t < 0.125) {
    if (t < 0.075) {
      const u = invLerp(0, 0.075, t);
      const b = computeSingleBounce(u, 38);
      return buildBallScene('ball-drop', 'Ball drops gracefully at center', b);
    }

    const u = invLerp(0.075, 0.125, t);
    return buildPillarStretchScene(u, 'Rises into center pillar');
  }

  if (t < 0.22) {
    const u = easeInOutCubic(invLerp(0.125, 0.22, t));
    const leftX = lerp(120, 44, u);
    const rightX = lerp(120, 196, u);

    return {
      phase: 'wings-unfold',
      phaseLabel: 'Folded wings open to M',
      toolMode: 'none',
      centerPillar: {
        visible: u < 0.08,
        topY: 38,
        bottomY: 202,
        scaleX: 1,
        opacity: clamp01(1 - u / 0.08),
      },
      leftPillar: {
        visible: true,
        x: leftX,
        opacity: clamp01(u / 0.2),
        eraseClipTopY: 17,
      },
      rightPillar: {
        visible: true,
        x: rightX,
        opacity: 1,
        eraseClipTopY: 17,
      },
      rightUpArm: {
        visible: true,
        hingeX: rightX - 3.5 * u,
        hingeY: 37.5,
        angleDeg: lerp(0, 43.46, u),
        scaleY: lerp(0.45, 1, u),
        opacity: clamp01(u / 0.22),
        eraseProgress: 0,
      },
      penEraser: {
        visible: true,
        pivotX: 120,
        pivotY: 114,
        angleDeg: lerp(0, -45, u),
        spanLength: lerp(34, FULL_ARM_SPAN, u),
        sleeveLength: lerp(0, FULL_SLEEVE_LEN, clamp01((u - 0.18) / 0.82)),
        sleeveCenterRatio: lerp(0.5, 0.632, u),
        opacity: clamp01(u / 0.24),
        borderStrength: clamp01((u - 0.7) / 0.3) * 0.55,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.25) {
    const u = invLerp(0.22, 0.25, t);
    return {
      phase: 'm-hold',
      phaseLabel: 'Mono Studio M',
      toolMode: 'none',
      centerPillar: { visible: false, topY: 114, bottomY: 114, scaleX: 1, opacity: 0 },
      leftPillar: { visible: true, x: 44, opacity: 1, eraseClipTopY: 17 },
      rightPillar: { visible: true, x: 196, opacity: 1, eraseClipTopY: 17 },
      rightUpArm: {
        visible: true,
        hingeX: 192.5,
        hingeY: 37.5,
        angleDeg: 43.46,
        scaleY: 1,
        opacity: 1,
        eraseProgress: 0,
      },
      penEraser: {
        visible: true,
        pivotX: 120,
        pivotY: 114,
        angleDeg: -45,
        spanLength: FULL_ARM_SPAN,
        sleeveLength: FULL_SLEEVE_LEN,
        sleeveCenterRatio: 0.632,
        opacity: 1,
        borderStrength: lerp(0.55, 1, easeOutCubic(u)),
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.355) {
    const u = invLerp(0.25, 0.355, t);
    const angleDeg = lerp(-45, -135, easeInOutSine(u));
    const pend = computeConstrainedLeftPendulum(angleDeg);

    return {
      phase: 'pendulum-erase-left',
      phaseLabel: 'Downswing compresses & erases left bar',
      toolMode: 'eraser',
      centerPillar: { visible: false, topY: 114, bottomY: 114, scaleX: 1, opacity: 0 },
      leftPillar: {
        visible: pend.clipTopY < 224,
        x: 44,
        opacity: 1,
        eraseClipTopY: pend.clipTopY,
      },
      rightPillar: { visible: true, x: 196, opacity: 1, eraseClipTopY: 17 },
      rightUpArm: {
        visible: true,
        hingeX: 192.5,
        hingeY: 37.5,
        angleDeg: 43.46,
        scaleY: 1,
        opacity: 1,
        eraseProgress: 0,
      },
      penEraser: {
        visible: true,
        pivotX: 120,
        pivotY: 114,
        angleDeg,
        spanLength: pend.spanLength,
        sleeveLength: pend.sleeveLength,
        sleeveCenterRatio: pend.sleeveCenterRatio,
        opacity: 1,
        borderStrength: 1,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.46) {
    const u = invLerp(0.355, 0.46, t);
    const swingUp = easeInOutSine(clamp01(u / 0.88));
    const catchBounce =
      u > 0.88 ? Math.sin(((u - 0.88) / 0.12) * Math.PI) * 1.8 : 0;
    const angleDeg = lerp(-135, -45, swingUp) + catchBounce;
    const pend = computeConstrainedLeftPendulum(angleDeg);
    const drawRevealTopY = u >= 0.88 ? 17 : pend.clipTopY;

    return {
      phase: 'pendulum-draw-left',
      phaseLabel: 'Upswing pen redraws left bar',
      toolMode: 'pen',
      centerPillar: { visible: false, topY: 114, bottomY: 114, scaleX: 1, opacity: 0 },
      leftPillar: {
        visible: drawRevealTopY < 224,
        x: 44,
        opacity: 1,
        eraseClipTopY: drawRevealTopY,
      },
      rightPillar: { visible: true, x: 196, opacity: 1, eraseClipTopY: 17 },
      rightUpArm: {
        visible: true,
        hingeX: 192.5,
        hingeY: 37.5,
        angleDeg: 43.46,
        scaleY: 1,
        opacity: 1,
        eraseProgress: 0,
      },
      penEraser: {
        visible: true,
        pivotX: 120,
        pivotY: 114,
        angleDeg,
        spanLength: pend.spanLength,
        sleeveLength: pend.sleeveLength,
        sleeveCenterRatio: pend.sleeveCenterRatio,
        opacity: 1,
        borderStrength: 1,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.525) {
    const u = easeInOutCubic(invLerp(0.46, 0.525, t));
    const leftX = lerp(44, 120, u);
    const rightX = lerp(196, 120, u);

    return {
      phase: 'wings-fold',
      phaseLabel: 'M folds back into center bar',
      toolMode: 'none',
      centerPillar: {
        visible: u > 0.92,
        topY: 38,
        bottomY: 202,
        scaleX: 1,
        opacity: clamp01((u - 0.92) / 0.08),
      },
      leftPillar: {
        visible: u < 0.95,
        x: leftX,
        opacity: clamp01(1 - (u - 0.78) / 0.17),
        eraseClipTopY: 17,
      },
      rightPillar: {
        visible: true,
        x: rightX,
        opacity: 1,
        eraseClipTopY: 17,
      },
      rightUpArm: {
        visible: u < 0.95,
        hingeX: rightX - 3.5 * (1 - u),
        hingeY: 37.5,
        angleDeg: lerp(43.46, 0, u),
        scaleY: lerp(1, 0.45, u),
        opacity: clamp01(1 - (u - 0.76) / 0.19),
        eraseProgress: 0,
      },
      penEraser: {
        visible: u < 0.95,
        pivotX: 120,
        pivotY: 114,
        angleDeg: lerp(-45, 0, u),
        spanLength: lerp(FULL_ARM_SPAN, 34, u),
        sleeveLength: lerp(FULL_SLEEVE_LEN, 0, clamp01(u / 0.75)),
        sleeveCenterRatio: lerp(0.632, 0.5, u),
        opacity: clamp01(1 - (u - 0.75) / 0.2),
        borderStrength: clamp01(1 - u * 2.5),
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.565) {
    const u = invLerp(0.525, 0.565, t);
    const collapse = easeInOutCubic(u);
    return {
      phase: 'pillar-collapse',
      phaseLabel: 'Center bar compresses to ball',
      toolMode: 'none',
      centerPillar: {
        visible: true,
        topY: lerp(38, 202, collapse),
        bottomY: 202,
        scaleX: 1 + 0.12 * Math.sin(u * Math.PI),
        opacity: 1,
      },
      leftPillar: { visible: false, x: 120, opacity: 0, eraseClipTopY: 17 },
      rightPillar: { visible: false, x: 120, opacity: 0, eraseClipTopY: 17 },
      rightUpArm: {
        visible: false,
        hingeX: 120,
        hingeY: 38,
        angleDeg: 0,
        scaleY: 0.45,
        opacity: 0,
        eraseProgress: 0,
      },
      penEraser: {
        visible: false,
        pivotX: 120,
        pivotY: 202,
        angleDeg: 0,
        spanLength: 0,
        sleeveLength: 0,
        sleeveCenterRatio: 0.5,
        opacity: 0,
        borderStrength: 0,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  const bounceTotalU = invLerp(0.565, 1.0, t);
  const bounceCount = 6;
  const scaled = bounceTotalU * bounceCount;
  const bounceIdx = Math.min(bounceCount - 1, Math.floor(scaled));
  const localU = scaled - bounceIdx;
  const bounceHeights = [42, 36, 31, 26, 21, 16];
  const b = computeSingleBounce(localU, bounceHeights[bounceIdx]);

  return buildBallScene('ball-bounces', `Ball drop ${bounceIdx + 1} of 6`, b);
}

/**
 * LONG MASTERPIECE LOOP (~6.4s):
 * Ball -> Center bar -> Folded wings M -> Pendulum erase left -> Swing up & catch ->
 * Fixed-angle wipe right arm -> Sweep right bar -> Drop center & collapse into Ball
 */
export function computeLongMasterpieceScene(rawT: number): SceneState {
  const t = ((rawT % 1) + 1) % 1;

  if (t < 0.09) {
    const u = invLerp(0.02, 0.09, t);
    const stretch = easeInOutCubic(u);
    const topY = lerp(202, 38, stretch);
    const squashX = 1 - 0.09 * Math.sin(u * Math.PI);

    return {
      phase: 'ball-stretch',
      phaseLabel: 'Ball rises into center bar',
      toolMode: 'none',
      centerPillar: {
        visible: t >= 0.015,
        topY,
        bottomY: 202,
        scaleX: squashX,
        opacity: 1,
      },
      leftPillar: { visible: false, x: 120, opacity: 0, eraseClipTopY: 17 },
      rightPillar: { visible: false, x: 120, opacity: 0, eraseClipTopY: 17 },
      rightUpArm: {
        visible: false,
        hingeX: 120,
        hingeY: 38,
        angleDeg: 0,
        scaleY: 0.4,
        opacity: 0,
        eraseProgress: 0,
      },
      penEraser: {
        visible: t < 0.015,
        pivotX: 120,
        pivotY: 202,
        angleDeg: -90,
        spanLength: 0,
        sleeveLength: 0,
        sleeveCenterRatio: 0.5,
        opacity: 1,
        borderStrength: 0,
        scaleX: 1 + 0.04 * Math.sin(invLerp(0, 0.015, t) * Math.PI),
        scaleY: 1 - 0.04 * Math.sin(invLerp(0, 0.015, t) * Math.PI),
      },
    };
  }

  if (t < 0.24) {
    const u = easeInOutCubic(invLerp(0.09, 0.24, t));
    const leftX = lerp(120, 44, u);
    const rightX = lerp(120, 196, u);
    const penAngle = lerp(0, -45, u);
    const penSpan = lerp(34, FULL_ARM_SPAN, u);
    const penSleeve = lerp(0, FULL_SLEEVE_LEN, clamp01((u - 0.2) / 0.8));

    return {
      phase: 'wings-unfold',
      phaseLabel: 'Folded wings open into M',
      toolMode: 'none',
      centerPillar: {
        visible: u < 0.06,
        topY: 38,
        bottomY: 202,
        scaleX: 1,
        opacity: clamp01(1 - u / 0.06),
      },
      leftPillar: {
        visible: true,
        x: leftX,
        opacity: clamp01(u / 0.2),
        eraseClipTopY: 17,
      },
      rightPillar: {
        visible: true,
        x: rightX,
        opacity: 1,
        eraseClipTopY: 17,
      },
      rightUpArm: {
        visible: true,
        hingeX: rightX - 3.5 * u,
        hingeY: 37.5,
        angleDeg: lerp(0, 43.46, u),
        scaleY: lerp(0.45, 1, u),
        opacity: clamp01(u / 0.22),
        eraseProgress: 0,
      },
      penEraser: {
        visible: true,
        pivotX: 120,
        pivotY: 114,
        angleDeg: penAngle,
        spanLength: penSpan,
        sleeveLength: penSleeve,
        sleeveCenterRatio: lerp(0.5, 0.632, u),
        opacity: clamp01(u / 0.25),
        borderStrength: clamp01((u - 0.72) / 0.28) * 0.45,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.29) {
    const u = invLerp(0.24, 0.29, t);
    return {
      phase: 'm-hold',
      phaseLabel: 'Mono Studio M',
      toolMode: 'none',
      centerPillar: { visible: false, topY: 114, bottomY: 114, scaleX: 1, opacity: 0 },
      leftPillar: { visible: true, x: 44, opacity: 1, eraseClipTopY: 17 },
      rightPillar: { visible: true, x: 196, opacity: 1, eraseClipTopY: 17 },
      rightUpArm: {
        visible: true,
        hingeX: 192.5,
        hingeY: 37.5,
        angleDeg: 43.46,
        scaleY: 1,
        opacity: 1,
        eraseProgress: 0,
      },
      penEraser: {
        visible: true,
        pivotX: 120,
        pivotY: 114,
        angleDeg: -45,
        spanLength: FULL_ARM_SPAN,
        sleeveLength: FULL_SLEEVE_LEN,
        sleeveCenterRatio: 0.632,
        opacity: 1,
        borderStrength: lerp(0.45, 1, easeOutCubic(u)),
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.41) {
    const u = invLerp(0.29, 0.41, t);
    const swing = easeInOutSine(u);
    const angleDeg = lerp(-45, -135, swing);
    const pend = computeConstrainedLeftPendulum(angleDeg);

    return {
      phase: 'pendulum-erase-left',
      phaseLabel: 'Pen eraser compresses & erases left bar',
      toolMode: 'eraser',
      centerPillar: { visible: false, topY: 114, bottomY: 114, scaleX: 1, opacity: 0 },
      leftPillar: {
        visible: pend.clipTopY < 224,
        x: 44,
        opacity: 1,
        eraseClipTopY: pend.clipTopY,
      },
      rightPillar: { visible: true, x: 196, opacity: 1, eraseClipTopY: 17 },
      rightUpArm: {
        visible: true,
        hingeX: 192.5,
        hingeY: 37.5,
        angleDeg: 43.46,
        scaleY: 1,
        opacity: 1,
        eraseProgress: 0,
      },
      penEraser: {
        visible: true,
        pivotX: 120,
        pivotY: 114,
        angleDeg,
        spanLength: pend.spanLength,
        sleeveLength: pend.sleeveLength,
        sleeveCenterRatio: pend.sleeveCenterRatio,
        opacity: 1,
        borderStrength: 1,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.51) {
    const u = invLerp(0.41, 0.51, t);
    const mainReturn = easeInOutSine(clamp01(u / 0.85));
    const catchSettle =
      u > 0.85 ? Math.sin(((u - 0.85) / 0.15) * Math.PI) * 1.8 : 0;
    const angleDeg = lerp(-135, -45, mainReturn) + catchSettle;
    const pend = computeConstrainedLeftPendulum(angleDeg);

    return {
      phase: 'pendulum-return',
      phaseLabel: 'Swings back up & catches cleanly',
      toolMode: 'eraser',
      centerPillar: { visible: false, topY: 114, bottomY: 114, scaleX: 1, opacity: 0 },
      leftPillar: { visible: false, x: 44, opacity: 0, eraseClipTopY: 226 },
      rightPillar: { visible: true, x: 196, opacity: 1, eraseClipTopY: 17 },
      rightUpArm: {
        visible: true,
        hingeX: 192.5,
        hingeY: 37.5,
        angleDeg: 43.46,
        scaleY: 1,
        opacity: 1,
        eraseProgress: 0,
      },
      penEraser: {
        visible: true,
        pivotX: 120,
        pivotY: 114,
        angleDeg,
        spanLength: pend.spanLength,
        sleeveLength: pend.sleeveLength,
        sleeveCenterRatio: pend.sleeveCenterRatio,
        opacity: 1,
        borderStrength: 1,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.65) {
    const u = easeInOutCubic(invLerp(0.51, 0.65, t));
    const pivotX = lerp(120, 196, u);
    const pivotY = lerp(114, 38, u);

    return {
      phase: 'glide-erase-right-arm',
      phaseLabel: 'Erases right diagonal at fixed angle',
      toolMode: 'eraser',
      centerPillar: { visible: false, topY: 114, bottomY: 114, scaleX: 1, opacity: 0 },
      leftPillar: { visible: false, x: 44, opacity: 0, eraseClipTopY: 226 },
      rightPillar: { visible: true, x: 196, opacity: 1, eraseClipTopY: 17 },
      rightUpArm: {
        visible: u < 0.98,
        hingeX: 192.5,
        hingeY: 37.5,
        angleDeg: 43.46,
        scaleY: 1,
        opacity: 1,
        eraseProgress: u,
      },
      penEraser: {
        visible: true,
        pivotX,
        pivotY,
        angleDeg: -45,
        spanLength: FULL_ARM_SPAN,
        sleeveLength: FULL_SLEEVE_LEN,
        sleeveCenterRatio: 0.632,
        opacity: 1,
        borderStrength: 1,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.78) {
    const u = easeInOutCubic(invLerp(0.65, 0.78, t));
    const pivotY = lerp(38, 202, u);
    const eraseClipTopY = Math.max(17, Math.min(226, pivotY + 6));

    return {
      phase: 'sweep-erase-right-pillar',
      phaseLabel: 'Sweeps down to erase right bar',
      toolMode: 'eraser',
      centerPillar: { visible: false, topY: 114, bottomY: 114, scaleX: 1, opacity: 0 },
      leftPillar: { visible: false, x: 44, opacity: 0, eraseClipTopY: 226 },
      rightPillar: {
        visible: eraseClipTopY < 224,
        x: 196,
        opacity: 1,
        eraseClipTopY,
      },
      rightUpArm: {
        visible: false,
        hingeX: 192.5,
        hingeY: 37.5,
        angleDeg: 43.46,
        scaleY: 1,
        opacity: 0,
        eraseProgress: 1,
      },
      penEraser: {
        visible: true,
        pivotX: 196,
        pivotY,
        angleDeg: -45,
        spanLength: FULL_ARM_SPAN,
        sleeveLength: FULL_SLEEVE_LEN,
        sleeveCenterRatio: 0.632,
        opacity: 1,
        borderStrength: 1,
        scaleX: 1,
        scaleY: 1,
      },
    };
  }

  if (t < 0.89) {
    const u = invLerp(0.78, 0.89, t);
    const move = easeInQuad(clamp01(u / 0.78));
    const bounce =
      u > 0.78
        ? Math.abs(Math.sin(((u - 0.78) / 0.22) * Math.PI)) * -9 * (1 - (u - 0.78) / 0.22)
        : -22 * Math.sin(clamp01(u / 0.78) * Math.PI);

    const midX = lerp(158, 120, move);
    const midY = lerp(164, 202, move) + bounce;
    const angleDeg = lerp(-45, -90, easeOutCubic(clamp01(u / 0.82)));

    const rad = (angleDeg * Math.PI) / 180;
    const halfSpan = FULL_ARM_SPAN / 2;
    const pivotX = midX - halfSpan * Math.sin(rad);
    const pivotY = midY + halfSpan * Math.cos(rad);
    const impactWave = u > 0.75 ? Math.sin(clamp01((u - 0.75) / 0.25) * Math.PI) : 0;

    return {
      phase: 'drop-and-collapse',
      phaseLabel: 'Drops between legs & lands',
      toolMode: 'eraser',
      centerPillar: { visible: false, topY: 114, bottomY: 114, scaleX: 1, opacity: 0 },
      leftPillar: { visible: false, x: 44, opacity: 0, eraseClipTopY: 226 },
      rightPillar: { visible: false, x: 196, opacity: 0, eraseClipTopY: 226 },
      rightUpArm: {
        visible: false,
        hingeX: 192.5,
        hingeY: 37.5,
        angleDeg: 43.46,
        scaleY: 1,
        opacity: 0,
        eraseProgress: 1,
      },
      penEraser: {
        visible: true,
        pivotX,
        pivotY,
        angleDeg,
        spanLength: FULL_ARM_SPAN,
        sleeveLength: FULL_SLEEVE_LEN,
        sleeveCenterRatio: lerp(0.632, 0.5, easeInOutCubic(u)),
        opacity: 1,
        borderStrength: 1,
        scaleX: 1 - 0.08 * impactWave,
        scaleY: 1 + 0.06 * impactWave,
      },
    };
  }

  const u = easeInOutCubic(invLerp(0.89, 0.985, t));
  const spanLength = lerp(FULL_ARM_SPAN, 0, u);
  const sleeveLength = lerp(FULL_SLEEVE_LEN, 0, clamp01(u / 0.82));
  const pivotX = 120 + spanLength / 2;
  const pivotY = 202;
  const pop = t > 0.96 ? Math.sin(invLerp(0.96, 1, t) * Math.PI) * 0.05 : 0;

  return {
    phase: 'drop-and-collapse',
    phaseLabel: 'Ends swallow center into ball',
    toolMode: 'none',
    centerPillar: { visible: false, topY: 114, bottomY: 114, scaleX: 1, opacity: 0 },
    leftPillar: { visible: false, x: 44, opacity: 0, eraseClipTopY: 226 },
    rightPillar: { visible: false, x: 196, opacity: 0, eraseClipTopY: 226 },
    rightUpArm: {
      visible: false,
      hingeX: 192.5,
      hingeY: 37.5,
      angleDeg: 43.46,
      scaleY: 1,
      opacity: 0,
      eraseProgress: 1,
    },
    penEraser: {
      visible: true,
      pivotX,
      pivotY,
      angleDeg: -90,
      spanLength,
      sleeveLength,
      sleeveCenterRatio: 0.5,
      opacity: 1,
      borderStrength: clamp01(1 - u * 1.15),
      scaleX: 1 - pop,
      scaleY: 1 + pop,
    },
  };
}

export function computeAnimationScene(variant: AnimationVariant, t: number): SceneState {
  if (variant === 'long-loop') {
    return computeLongMasterpieceScene(t);
  }
  if (variant === 'short-loop') {
    return computeShortLoopScene(t);
  }
  return computeFinalStartupScene(t);
}
