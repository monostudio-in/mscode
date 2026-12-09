import React, { useCallback, useState } from 'react';
import { StartingAnimation } from './StartingAnimation';
import {
  DEFAULT_LONG_LOOP_DURATION_MS,
  DEFAULT_SHORT_LOOP_DURATION_MS,
  DEFAULT_STARTUP_DURATION_MS,
  STARTUP_BOUNCES_START_PROGRESS,
  STARTUP_HOLD_END_PROGRESS,
  STARTUP_INITIAL_M_PROGRESS,
  type AnimationVariant,
} from './animationTimelines';
import { resolveSplashTheme, type SplashThemeMode } from './themeResolver';
import './startingAnimationPreview.css';

export interface StartingAnimationPreviewProps {
  /** Active app theme ID if wired into MSCode */
  activeThemeId?: string | null;
  /** Optional handler to dismiss preview and enter the editor */
  onOpenEditor?: () => void;
  /** Optional callback to replay the fullscreen startup overlay */
  onTriggerFullscreenSplash?: (
    themeOverride?: SplashThemeMode,
    variantOverride?: AnimationVariant,
  ) => void;
}

type FrameMode = 'desktop' | 'mobile';

const STARTUP_PRESETS: Array<{ label: string; scrub: number | null }> = [
  { label: 'Play', scrub: null },
  { label: 'Small Drop', scrub: 0.012 },
  { label: 'High Drop', scrub: 0.072 },
  { label: 'M (8s Hold)', scrub: Math.min(0.6, STARTUP_INITIAL_M_PROGRESS + 0.05) },
  { label: '10 Bounces', scrub: (STARTUP_BOUNCES_START_PROGRESS + STARTUP_HOLD_END_PROGRESS + 0.25) / 2 },
  { label: 'Final M', scrub: 1.0 },
];

const SHORT_LOOP_PRESETS: Array<{ label: string; scrub: number | null }> = [
  { label: 'Loop', scrub: null },
  { label: '1 Drop', scrub: 0.035 },
  { label: 'M', scrub: 0.235 },
  { label: 'Erase ↓', scrub: 0.31 },
  { label: 'Draw ↑', scrub: 0.41 },
  { label: '6 Drops', scrub: 0.7 },
];

const LONG_LOOP_PRESETS: Array<{ label: string; scrub: number | null }> = [
  { label: 'Loop', scrub: null },
  { label: 'Ball', scrub: 0.01 },
  { label: 'M', scrub: 0.26 },
  { label: 'Swing', scrub: 0.36 },
  { label: 'Wipe R', scrub: 0.59 },
  { label: 'Drop', scrub: 0.87 },
];

export const StartingAnimationPreview: React.FC<StartingAnimationPreviewProps> = ({
  activeThemeId = null,
  onOpenEditor,
  onTriggerFullscreenSplash,
}) => {
  const [variant, setVariant] = useState<AnimationVariant>('startup');
  const [themeMode, setThemeMode] = useState<SplashThemeMode>('auto');
  const [frameMode, setFrameMode] = useState<FrameMode>('desktop');
  const [speed, setSpeed] = useState<number>(1);
  const [replayKey, setReplayKey] = useState<number>(0);
  const [scrubProgress, setScrubProgress] = useState<number | null>(null);
  const [phaseLabel, setPhaseLabel] = useState<string>('Small initial drop');

  const resolvedTheme = resolveSplashTheme(themeMode, activeThemeId);
  const baseDuration =
    variant === 'long-loop'
      ? DEFAULT_LONG_LOOP_DURATION_MS
      : variant === 'short-loop'
        ? DEFAULT_SHORT_LOOP_DURATION_MS
        : DEFAULT_STARTUP_DURATION_MS;
  const durationMs = Math.round(baseDuration / speed);

  const presets =
    variant === 'long-loop'
      ? LONG_LOOP_PRESETS
      : variant === 'short-loop'
        ? SHORT_LOOP_PRESETS
        : STARTUP_PRESETS;

  const handleReplay = () => {
    setScrubProgress(null);
    setReplayKey((prev) => prev + 1);
  };

  const handlePhaseChange = useCallback((_phase: string, label: string) => {
    setPhaseLabel(label);
  }, []);

  return (
    <div className="ms-preview-root" data-ui-theme={resolvedTheme}>
      <header className="ms-preview-header">
        <div className="ms-preview-brand">
          <h1 className="ms-preview-title">Mono Studio Starting Animation</h1>
          <p className="ms-preview-subtitle">{phaseLabel}</p>
        </div>

        <div className="ms-preview-header-actions">
          {onTriggerFullscreenSplash && (
            <button
              type="button"
              className="ms-preview-btn"
              onClick={() => onTriggerFullscreenSplash(themeMode, variant)}
            >
              Fullscreen
            </button>
          )}
          <button
            type="button"
            className="ms-preview-btn ms-preview-btn--primary"
            onClick={handleReplay}
          >
            Replay
          </button>
          {onOpenEditor && (
            <button
              type="button"
              className="ms-preview-btn"
              onClick={onOpenEditor}
            >
              Open Editor
            </button>
          )}
        </div>
      </header>

      <div className="ms-preview-body">
        <main className="ms-preview-stage-wrap">
          <div
            className={
              frameMode === 'mobile'
                ? 'ms-preview-canvas-mobile'
                : 'ms-preview-canvas-desktop'
            }
          >
            <StartingAnimation
              contained
              variant={variant}
              theme={themeMode}
              activeThemeId={activeThemeId}
              replayKey={replayKey}
              durationMs={durationMs}
              scrubProgress={scrubProgress}
              loadingLabel={phaseLabel}
              logoSize={frameMode === 'mobile' ? 136 : 168}
              onPhaseChange={handlePhaseChange}
            />
          </div>
        </main>

        <aside className="ms-preview-controls" aria-label="Splash animation controls">
          <div className="ms-preview-section">
            <span className="ms-preview-label">Animation Sequence</span>
            <div className="ms-preview-seg">
              <button
                type="button"
                className="ms-preview-seg-btn"
                data-active={variant === 'startup'}
                onClick={() => {
                  setVariant('startup');
                  handleReplay();
                }}
              >
                Startup (Final)
              </button>
              <button
                type="button"
                className="ms-preview-seg-btn"
                data-active={variant === 'short-loop'}
                onClick={() => {
                  setVariant('short-loop');
                  handleReplay();
                }}
              >
                Short Loop
              </button>
              <button
                type="button"
                className="ms-preview-seg-btn"
                data-active={variant === 'long-loop'}
                onClick={() => {
                  setVariant('long-loop');
                  handleReplay();
                }}
              >
                Long Loop
              </button>
            </div>
          </div>

          <div className="ms-preview-section">
            <span className="ms-preview-label">Splash Theme</span>
            <div className="ms-preview-seg">
              <button
                type="button"
                className="ms-preview-seg-btn"
                data-active={themeMode === 'auto'}
                onClick={() => setThemeMode('auto')}
              >
                Auto
              </button>
              <button
                type="button"
                className="ms-preview-seg-btn"
                data-active={themeMode === 'dark'}
                onClick={() => setThemeMode('dark')}
              >
                Dark
              </button>
              <button
                type="button"
                className="ms-preview-seg-btn"
                data-active={themeMode === 'light'}
                onClick={() => setThemeMode('light')}
              >
                Light
              </button>
            </div>
          </div>

          <div className="ms-preview-section">
            <span className="ms-preview-label">Viewport Frame</span>
            <div className="ms-preview-seg">
              <button
                type="button"
                className="ms-preview-seg-btn"
                data-active={frameMode === 'desktop'}
                onClick={() => setFrameMode('desktop')}
              >
                Desktop
              </button>
              <button
                type="button"
                className="ms-preview-seg-btn"
                data-active={frameMode === 'mobile'}
                onClick={() => setFrameMode('mobile')}
              >
                Mobile
              </button>
            </div>
          </div>

          <div className="ms-preview-section">
            <span className="ms-preview-label">Playback Speed</span>
            <div className="ms-preview-seg">
              {[0.6, 1, 1.4].map((factor) => (
                <button
                  key={factor}
                  type="button"
                  className="ms-preview-seg-btn"
                  data-active={speed === factor}
                  onClick={() => {
                    setSpeed(factor);
                    setScrubProgress(null);
                    setReplayKey((prev) => prev + 1);
                  }}
                >
                  {factor}x
                </button>
              ))}
            </div>
          </div>

          <div className="ms-preview-section">
            <span className="ms-preview-label">Scene Inspector</span>
            <div className="ms-preview-seg">
              {presets.slice(0, 3).map((preset) => {
                const isActive =
                  preset.scrub === null
                    ? scrubProgress === null
                    : scrubProgress !== null && Math.abs(scrubProgress - preset.scrub) < 0.03;

                return (
                  <button
                    key={preset.label}
                    type="button"
                    className="ms-preview-seg-btn"
                    data-active={isActive}
                    onClick={() => {
                      if (preset.scrub === null) {
                        handleReplay();
                      } else {
                        setScrubProgress(preset.scrub);
                      }
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <div className="ms-preview-seg">
              {presets.slice(3).map((preset) => {
                const isActive =
                  preset.scrub !== null &&
                  scrubProgress !== null &&
                  Math.abs(scrubProgress - preset.scrub) < 0.03;

                return (
                  <button
                    key={preset.label}
                    type="button"
                    className="ms-preview-seg-btn"
                    data-active={isActive}
                    onClick={() => setScrubProgress(preset.scrub)}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="ms-preview-range-row">
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round((scrubProgress ?? 0) * 100)}
                onChange={(e) => setScrubProgress(Number(e.target.value) / 100)}
                className="ms-preview-range"
                aria-label="Timeline scrub percentage"
              />
              <span className="ms-preview-pct">
                {scrubProgress === null ? 'Live' : `${Math.round(scrubProgress * 100)}%`}
              </span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
