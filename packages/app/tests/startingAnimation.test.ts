// packages/app/tests/startingAnimation.test.ts
import { describe, expect, it } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  computeFinalStartupScene,
  DEFAULT_STARTUP_DURATION_MS,
  STARTUP_BOUNCE_COUNT,
  STARTUP_BOUNCES_END_PROGRESS,
  STARTUP_BOUNCES_START_PROGRESS,
  STARTUP_HOLD_END_PROGRESS,
  STARTUP_INITIAL_M_PROGRESS,
  STARTUP_M_HOLD_DURATION_MS,
} from '@/starting-animation/animationTimelines';
import { StartingAnimation } from '@/starting-animation/StartingAnimation';

describe('Mono Studio custom startup animation timeline', () => {
  it('progresses from small drop -> deeper drop -> high drop -> center bar | -> initial M', () => {
    const samplePeakMinY = (tStart: number, tEnd: number) => {
      let minY = Infinity;
      const phases = new Set<string>();
      for (let i = 0; i <= 40; i++) {
        const t = tStart + ((tEnd - tStart) * i) / 40;
        const s = computeFinalStartupScene(t);
        phases.add(s.phase);
        if (s.penEraser.visible) {
          minY = Math.min(minY, s.penEraser.pivotY);
        }
      }
      return { minY, phases: Array.from(phases) };
    };

    const shortBeat = samplePeakMinY(0.001, 370 / DEFAULT_STARTUP_DURATION_MS);
    const longBeat = samplePeakMinY(390 / DEFAULT_STARTUP_DURATION_MS, 830 / DEFAULT_STARTUP_DURATION_MS);
    const highBeat = samplePeakMinY(850 / DEFAULT_STARTUP_DURATION_MS, 1470 / DEFAULT_STARTUP_DURATION_MS);

    expect(shortBeat.phases).toEqual(['short-drop']);
    expect(longBeat.phases).toEqual(['long-drop']);
    expect(highBeat.phases).toEqual(['high-drop']);

    // Lower pivotY means higher jump height: short < long < high
    expect(shortBeat.minY).toBeGreaterThan(longBeat.minY);
    expect(longBeat.minY).toBeGreaterThan(highBeat.minY);
    expect(highBeat.minY).toBeLessThan(100);

    // Immediately stands into vertical bar | after high drop
    const pillarScene = computeFinalStartupScene(1640 / DEFAULT_STARTUP_DURATION_MS);
    expect(pillarScene.phase).toBe('ball-stretch');
    expect(pillarScene.centerPillar.visible).toBe(true);
    expect(pillarScene.centerPillar.topY).toBeLessThan(pillarScene.centerPillar.bottomY);

    // Unfolds into Mono Studio M
    const unfoldScene = computeFinalStartupScene(2060 / DEFAULT_STARTUP_DURATION_MS);
    expect(unfoldScene.phase).toBe('wings-unfold');
    expect(unfoldScene.leftPillar.visible).toBe(true);
    expect(unfoldScene.rightPillar.visible).toBe(true);
  });

  it('holds stably at M for exact 8 seconds before folding and bouncing 10 times, then stays permanently at M with no loop', () => {
    const holdDurationMs = Math.round(
      (STARTUP_HOLD_END_PROGRESS - STARTUP_INITIAL_M_PROGRESS) * DEFAULT_STARTUP_DURATION_MS,
    );
    expect(holdDurationMs).toBe(STARTUP_M_HOLD_DURATION_MS);
    expect(holdDurationMs).toBe(8000);

    const holdStart = computeFinalStartupScene(STARTUP_INITIAL_M_PROGRESS + 0.01);
    const holdEnd = computeFinalStartupScene(STARTUP_HOLD_END_PROGRESS - 0.01);
    expect(holdStart.phase).toBe('m-hold');
    expect(holdEnd.phase).toBe('m-hold');
    expect(holdStart.leftPillar.x).toBe(holdEnd.leftPillar.x);
    expect(holdStart.rightPillar.x).toBe(holdEnd.rightPillar.x);

    // Collect distinct bounce labels across Beat 9
    const seenBounceLabels = new Set<string>();
    for (let i = 0; i <= 200; i++) {
      const t =
        STARTUP_BOUNCES_START_PROGRESS +
        ((STARTUP_BOUNCES_END_PROGRESS - STARTUP_BOUNCES_START_PROGRESS) * i) / 200;
      if (t >= STARTUP_BOUNCES_END_PROGRESS) continue;
      const s = computeFinalStartupScene(t);
      expect(s.phase).toBe('ball-bounces');
      seenBounceLabels.add(s.phaseLabel);
    }
    expect(seenBounceLabels.size).toBe(STARTUP_BOUNCE_COUNT);
    expect(seenBounceLabels.has('Ball bounce 1 of 10')).toBe(true);
    expect(seenBounceLabels.has('Ball bounce 10 of 10')).toBe(true);

    // Returns to M and never loops when t >= 1
    const finalM = computeFinalStartupScene(1.0);
    const pastEnd1 = computeFinalStartupScene(1.45);
    const pastEnd2 = computeFinalStartupScene(3.2);
    expect(finalM.phase).toBe('final-m-hold');
    expect(pastEnd1).toEqual(finalM);
    expect(pastEnd2).toEqual(finalM);
  });
});

describe('StartingAnimation UI, progress status, Safe Mode corner fallback, and legacy splash removal', () => {
  it('renders determinate loading bar and active loading component text beneath it', () => {
    const html = renderToStaticMarkup(
      React.createElement(StartingAnimation, {
        theme: 'dark',
        appReady: false,
        progress: 52,
        loadingLabel: 'Loading files...',
        showSafeModeButton: true,
        onStartSafeMode: () => {},
      }),
    );

    expect(html).toContain('Mono Studio');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="52"');
    expect(html).toContain('width:52%');
    expect(html).toContain('Loading files...');
    expect(html).toContain('ms-splash-top-actions');
    expect(html).toContain('Start in Safe Mode');
  });

  it('wires StartingAnimation gating across settings, sidebar, files, and tabs in App.tsx and removes old dialog splash in MainActivity.java', () => {
    const appSrc = readFileSync(resolve(import.meta.dir, '../src/App.tsx'), 'utf8');
    expect(appSrc).toContain('StartingAnimation');
    expect(appSrc).toContain('preloadWorkspaceFiles');
    expect(appSrc).toContain('Loading settings...');
    expect(appSrc).toContain('Loading sidebar...');
    expect(appSrc).toContain('Loading files...');
    expect(appSrc).toContain('Loading editor tabs...');
    expect(appSrc).toContain('setAppReady(true)');
    expect(appSrc).toContain('handleStartSafeMode');

    const mainActivitySrc = readFileSync(
      resolve(import.meta.dir, '../android/app/src/main/java/com/editor/mscode/MainActivity.java'),
      'utf8',
    );
    expect(mainActivitySrc).not.toContain('showSplashDialog');
    expect(mainActivitySrc).not.toContain('dialog_splash');
    expect(mainActivitySrc).toContain('releaseSystemSplash');
  });
});
