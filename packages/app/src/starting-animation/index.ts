export { MonoLogoAnimation, type MonoLogoAnimationProps } from './MonoLogoAnimation';
export { StartingAnimation, type StartingAnimationProps } from './StartingAnimation';
export {
  StartingAnimationPreview,
  type StartingAnimationPreviewProps,
} from './StartingAnimationPreview';
export {
  computeAnimationScene,
  computeFinalStartupScene,
  computeLongMasterpieceScene,
  computeShortLoopScene,
  DEFAULT_LONG_LOOP_DURATION_MS,
  DEFAULT_SHORT_LOOP_DURATION_MS,
  DEFAULT_STARTUP_DURATION_MS,
  STARTUP_BOUNCE_COUNT,
  STARTUP_BOUNCES_END_PROGRESS,
  STARTUP_BOUNCES_START_PROGRESS,
  STARTUP_HOLD_END_PROGRESS,
  STARTUP_INITIAL_M_PROGRESS,
  STARTUP_M_HOLD_DURATION_MS,
  type AnimationVariant,
  type PenToolMode,
  type ScenePhaseId,
  type SceneState,
} from './animationTimelines';
export {
  classifyThemeId,
  getSplashSurfaceTokens,
  resolveSplashTheme,
  type ResolvedSplashTheme,
  type SplashSurfaceTokens,
  type SplashThemeMode,
} from './themeResolver';
