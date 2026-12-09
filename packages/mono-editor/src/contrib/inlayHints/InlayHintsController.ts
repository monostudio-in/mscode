import {
  ContributionIds,
  type IEditorContribution,
  type IEditorContributionHost,
} from '../../browser/editor/editorTypes';
import type { InlayHintClickMeta } from '../../browser/input/pointer/PointerController';
import type { InlayHintHit } from '../../browser/render/CanvasRenderer';
import type { MonoEditorOptions } from '../../common/config/editorOptions';
import type { VirtualSide } from '../../common/core/SelectionState';
import type { IPosition } from '../../common/core/types';
import { languageFeatures } from '../../common/languages/languageFeaturesService';
import type { IInlayHintClickEvent, InlayHint, InlayHintLabelPart } from '../../common/languages/providers/types';
import type { TextModel } from '../../common/model/TextModel';
import {
  INLAY_CHIP_PAD_X,
  INLAY_OUTER_MARGIN,
  type ResolvedInlayHint,
} from '../../common/virtualText';

type InlayClickMode = 'placeCursor' | 'bubble' | 'none';

interface LiftAnimState {
  progress: number;
  target: number;
  startVal: number;
  startTs: number;
}

const LIFT_DURATION_MS = 120;

function flattenHintLabel(hint: InlayHint): string {
  if (typeof hint.label === 'string') return hint.label;
  return hint.label.map((p) => p.label).join('');
}

function hintKey(line: number, column: number, idx: number, text: string): string {
  return `${line}:${column}:${idx}:${text}`;
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

function easeOutCubic(t: number): number {
  const u = 1 - Math.max(0, Math.min(1, t));
  return 1 - u * u * u;
}

/**
 * Viewport-debounced LSP Inlay Hints controller (`registerInlayHintsProvider`).
 * Supports public `onDidClickInlayHint` (with `clickCount`, `source`, `part`, `preventDefault`),
 * `inlayHints.onClick: 'placeCursor' | 'bubble' | 'none'`, and animated bubble lifting
 * that collapses inline advance smoothly (`chipWidth * (1 - liftProgress)`) so caret,
 * selection, and teardrops stay glued on every frame.
 */
export class InlayHintsController implements IEditorContribution {
  readonly id = ContributionIds.InlayHints;
  private readonly host: IEditorContributionHost;
  private enabled: boolean;
  private onClickMode: InlayClickMode;
  private byLine = new Map<number, ResolvedInlayHint[]>();
  private cachedModelVersion = -1;
  private cachedModelUri = '';
  private measureCache = new Map<string, number>();
  private fetchedLines = new Set<number>();
  private isScrolling = false;
  private scrollIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private liftState = new Map<string, LiftAnimState>();
  private liftRaf = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;
  private featuresSub: { dispose(): void } | null = null;
  private providerSubs: Array<{ dispose(): void }> = [];

  constructor(host: IEditorContributionHost) {
    this.host = host;
    const optEnabled = host.initialOptions.inlayHints?.enabled as unknown;
    this.enabled = optEnabled !== false && optEnabled !== 'off';
    this.onClickMode = host.initialOptions.inlayHints?.onClick ?? 'placeCursor';
    host.view.setLineInlayHintsProvider((ln) => this.getHintsForLine(ln));
    this.featuresSub = languageFeatures.onDidChange(() => {
      this.bindProviderEmitters();
      this.fetchedLines.clear();
      this.scheduleFetch(40);
    });
    this.bindProviderEmitters();
    this.scheduleFetch(60);
  }

  private bindProviderEmitters(): void {
    for (const s of this.providerSubs) {
      try { s.dispose(); } catch { /* ignore */ }
    }
    this.providerSubs = [];
    if (this.host.isDisposed()) return;
    const providers = languageFeatures.getInlayHintsProviders(this.host.getModel().getLanguageId());
    for (const p of providers) {
      const ev = (p as { onDidChangeInlayHints?: (l: () => void) => { dispose(): void } }).onDidChangeInlayHints;
      if (typeof ev === 'function') {
        const sub = ev(() => {
          this.fetchedLines.clear();
          this.scheduleFetch(40);
        });
        if (sub && typeof sub.dispose === 'function') this.providerSubs.push(sub);
      }
    }
  }

  onModelChange(_model: TextModel): void {
    this.byLine.clear();
    this.fetchedLines.clear();
    this.cachedModelVersion = -1;
    this.cachedModelUri = '';
    this.liftState.clear();
    this.stopLiftAnim();
    this.bindProviderEmitters();
    this.scheduleFetch(60);
  }

  onModelContentChange(_versionId: number): void {
    this.fetchedLines.clear();
    this.scheduleFetch(140);
  }

  onCursorChange(_source: string): void {
    if (this.enabled && this.onClickMode === 'bubble') {
      this.syncBubbleTargets(false);
    }
  }

  onScroll(): void {
    // Mark scrolling active and defer any inlay fetch until scrolling settles
    // so mid-scroll frames never stall or trigger wrap/layout jumps.
    this.isScrolling = true;
    if (this.scrollIdleTimer) clearTimeout(this.scrollIdleTimer);
    this.scrollIdleTimer = setTimeout(() => {
      this.scrollIdleTimer = null;
      this.isScrolling = false;
      if (this.needsViewportFetch()) {
        this.scheduleFetch(50);
      }
    }, 140);
  }

  onScrollEnd(): void {
    if (this.scrollIdleTimer) {
      clearTimeout(this.scrollIdleTimer);
      this.scrollIdleTimer = null;
    }
    this.isScrolling = false;
    if (this.needsViewportFetch()) {
      this.scheduleFetch(45);
    }
  }

  onLayout(): void {
    if (this.needsViewportFetch()) {
      this.scheduleFetch(120);
    }
  }

  private needsViewportFetch(): boolean {
    if (!this.enabled || this.host.isDisposed()) return false;
    const model = this.host.getModel();
    const version = model.getVersionId();
    const uri = String(this.host.modelAsFeatureLike().uri ?? '');
    if (version !== this.cachedModelVersion || uri !== this.cachedModelUri) return true;
    const vis = this.host.view.getVisibleLineRange();
    const startLine = Math.max(1, vis.startLineNumber - 8);
    const endLine = Math.min(model.getLineCount(), vis.endLineNumber + 8);
    for (let ln = startLine; ln <= endLine; ln++) {
      if (!this.fetchedLines.has(ln)) return true;
    }
    const stickies = this.host.view.lastSticky;
    if (stickies?.some((s) => !this.fetchedLines.has(s.lineNumber))) return true;
    return false;
  }

  onOptionsChange(patch: Partial<MonoEditorOptions>): void {
    if (patch.inlayHints?.enabled !== undefined) {
      const val = patch.inlayHints.enabled as unknown;
      this.enabled = val !== false && val !== 'off';
      if (!this.enabled) {
        this.byLine.clear();
        this.fetchedLines.clear();
        this.liftState.clear();
        this.stopLiftAnim();
        this.host.view.invalidateVirtualLayout();
      } else {
        this.bindProviderEmitters();
        this.fetchedLines.clear();
        this.scheduleFetch(30);
      }
    }
    if (patch.inlayHints?.onClick !== undefined) {
      this.onClickMode = patch.inlayHints.onClick;
      if (this.onClickMode !== 'bubble') {
        this.liftState.clear();
        this.stopLiftAnim();
        this.host.view.schedulePaint();
      } else {
        this.syncBubbleTargets(false);
      }
    }
    if (patch.fontSize !== undefined || patch.fontFamily !== undefined) {
      this.measureCache.clear();
      this.fetchedLines.clear();
      this.scheduleFetch(20);
    }
  }

  onInlayHintClick(hit: InlayHintHit, meta?: InlayHintClickMeta): void {
    const h = hit.hint;
    const rawHint: InlayHint = h.rawHint ?? {
      position: { lineNumber: h.lineNumber, column: h.column },
      label: h.parts.length === 1 ? h.parts[0]!.label : h.parts,
      kind: h.kind,
      tooltip: h.tooltip,
      paddingLeft: h.paddingLeft,
      paddingRight: h.paddingRight,
    };

    const clickedPart = this.resolveClickedPart(hit, meta?.localX);
    let prevented = false;
    const ev: IInlayHintClickEvent = {
      hint: rawHint,
      part: clickedPart,
      position: { lineNumber: h.lineNumber, column: h.column },
      clickCount: meta?.clickCount ?? 1,
      source: meta?.source ?? 'mouse',
      preventDefault() {
        prevented = true;
      },
    };
    this.host.emitInlayHintClick(ev);
    if (prevented) return;

    // Run command/location on clicked part first, then fallback across parts
    const partsToCheck = clickedPart
      ? [clickedPart, ...h.parts.filter((p) => p !== clickedPart)]
      : h.parts;
    for (const part of partsToCheck) {
      if (part.command) {
        void this.host.executeCommand(part.command.id, ...(part.command.arguments ?? []));
        return;
      }
      if (part.location) {
        this.host.jumpToLocation(part.location);
        return;
      }
    }

    if (this.onClickMode === 'none') return;

    const side: VirtualSide =
      meta?.localX !== undefined && meta.localX < hit.x + hit.w / 2 ? 'before' : 'after';

    // Default 'placeCursor' and 'bubble' both place caret on the clicked side of the hint
    this.host.setPosition({ lineNumber: h.lineNumber, column: h.column, virtualSide: side } as IPosition);
    this.host.focus();
    if (this.onClickMode === 'bubble') {
      this.syncBubbleTargets(false);
    }
  }

  dispose(): void {
    this.cancelTimer();
    if (this.scrollIdleTimer) {
      clearTimeout(this.scrollIdleTimer);
      this.scrollIdleTimer = null;
    }
    this.stopLiftAnim();
    this.featuresSub?.dispose();
    this.featuresSub = null;
    for (const s of this.providerSubs) {
      try { s.dispose(); } catch { /* ignore */ }
    }
    this.providerSubs = [];
    this.host.view.setLineInlayHintsProvider(null);
    this.byLine.clear();
    this.fetchedLines.clear();
    this.measureCache.clear();
    this.liftState.clear();
  }

  private resolveClickedPart(hit: InlayHintHit, localX?: number): InlayHintLabelPart | undefined {
    const parts = hit.hint.parts;
    if (!parts.length) return undefined;
    if (parts.length === 1 || localX == null) return parts[0];
    let relX = localX - (hit.x + INLAY_CHIP_PAD_X);
    if (relX <= 0) return parts[0];
    for (const p of parts) {
      const measured =
        typeof this.host.view.measureInlayTextWidth === 'function'
          ? this.host.view.measureInlayTextWidth(p.label)
          : this.host.view.measureTextWidth(p.label) * 0.86;
      const w = Math.max(4, measured);
      if (relX <= w) return p;
      relX -= w;
    }
    return parts[parts.length - 1];
  }

  /** Returns hints for a line with effective `totalAdvancePx` & `liftProgress` applied. */
  private getHintsForLine(ln: number): readonly ResolvedInlayHint[] {
    if (!this.enabled) return [];
    const base = this.byLine.get(ln);
    if (!base || !base.length) return [];
    if (this.onClickMode !== 'bubble' || !this.liftState.size) return base;

    let anyLifted = false;
    const perCol = new Map<number, number>();
    const out = base.map((h) => {
      const idx = perCol.get(h.column) ?? 0;
      perCol.set(h.column, idx + 1);
      const st = this.liftState.get(hintKey(h.lineNumber, h.column, idx, h.text));
      const p = st ? Math.max(0, Math.min(1, st.progress)) : 0;
      if (p <= 0.001) return h;
      anyLifted = true;
      return {
        ...h,
        totalAdvancePx: Math.max(0, h.totalAdvancePx * (1 - p)),
        liftProgress: p,
      };
    });
    return anyLifted ? out : base;
  }

  /**
   * Computes active anchor set from every caret and every non-empty selection's start edge,
   * updating lift targets and starting the rAF ease-out animation only when needed.
   */
  syncBubbleTargets(instant = false): void {
    if (!this.enabled || this.onClickMode !== 'bubble') return;
    const anchors = new Set<string>();
    for (const sel of this.host.selection.selections) {
      anchors.add(`${sel.active.lineNumber}:${sel.active.column}`);
      const a = sel.anchor;
      const b = sel.active;
      if (a.lineNumber !== b.lineNumber || a.column !== b.column) {
        const aBefore = a.lineNumber < b.lineNumber || (a.lineNumber === b.lineNumber && a.column <= b.column);
        const start = aBefore ? a : b;
        anchors.add(`${start.lineNumber}:${start.column}`);
      }
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const useInstant = instant || prefersReducedMotion() || typeof requestAnimationFrame === 'undefined';
    const liveKeys = new Set<string>();
    let needsAnim = false;
    let changed = false;

    for (const list of this.byLine.values()) {
      const perCol = new Map<number, number>();
      for (const h of list) {
        const idx = perCol.get(h.column) ?? 0;
        perCol.set(h.column, idx + 1);
        const key = hintKey(h.lineNumber, h.column, idx, h.text);
        liveKeys.add(key);
        const target = anchors.has(`${h.lineNumber}:${h.column}`) ? 1 : 0;
        const cur = this.liftState.get(key);
        const curProg = cur ? cur.progress : 0;

        if (target === 0 && curProg <= 0.001) {
          if (cur) { this.liftState.delete(key); changed = true; }
          continue;
        }
        if (useInstant) {
          if (curProg !== target) changed = true;
          if (target === 0) this.liftState.delete(key);
          else this.liftState.set(key, { progress: target, target, startVal: target, startTs: now });
          continue;
        }
        if (!cur || cur.target !== target) {
          this.liftState.set(key, { progress: curProg, target, startVal: curProg, startTs: now });
          changed = true;
          needsAnim = true;
        } else if (Math.abs(cur.progress - cur.target) > 0.001) {
          needsAnim = true;
        }
      }
    }

    for (const key of this.liftState.keys()) {
      if (!liveKeys.has(key)) {
        this.liftState.delete(key);
        changed = true;
      }
    }

    if (needsAnim) {
      this.startLiftAnim();
    } else if (changed) {
      this.host.view.schedulePaint();
    }
  }

  private startLiftAnim(): void {
    if (this.liftRaf) return;
    const step = (ts: number) => {
      this.liftRaf = 0;
      if (this.host.isDisposed() || !this.enabled || this.onClickMode !== 'bubble') return;
      let more = false;
      for (const [key, st] of this.liftState) {
        const rawT = Math.min(1, Math.max(0, (ts - st.startTs) / LIFT_DURATION_MS));
        const eased = easeOutCubic(rawT);
        st.progress = st.startVal + (st.target - st.startVal) * eased;
        if (rawT < 1) {
          more = true;
        } else {
          st.progress = st.target;
          if (st.target === 0) this.liftState.delete(key);
        }
      }
      this.host.view.paint();
      if (more) {
        this.liftRaf = requestAnimationFrame(step);
      }
    };
    this.liftRaf = requestAnimationFrame(step);
  }

  private stopLiftAnim(): void {
    if (this.liftRaf) {
      cancelAnimationFrame(this.liftRaf);
      this.liftRaf = 0;
    }
  }

  private cancelTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleFetch(delayMs: number): void {
    if (!this.enabled || this.host.isDisposed()) return;
    this.cancelTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.fetchViewportHints();
    }, delayMs);
  }

  private measureHintWidth(text: string): number {
    const cached = this.measureCache.get(text);
    if (cached !== undefined) return cached;
    const width = Math.ceil(
      typeof this.host.view.measureInlayTextWidth === 'function'
        ? this.host.view.measureInlayTextWidth(text)
        : this.host.view.measureTextWidth(text) * 0.86,
    );
    if (this.measureCache.size >= 1024) this.measureCache.clear();
    this.measureCache.set(text, width);
    return width;
  }

  private areHintListsEqual(a: readonly ResolvedInlayHint[] | undefined, b: readonly ResolvedInlayHint[] | undefined): boolean {
    const lenA = a?.length ?? 0;
    const lenB = b?.length ?? 0;
    if (lenA !== lenB) return false;
    if (lenA === 0) return true;
    for (let i = 0; i < lenA; i++) {
      const ha = a![i]!;
      const hb = b![i]!;
      if (ha.column !== hb.column || ha.text !== hb.text || ha.totalAdvancePx !== hb.totalAdvancePx) {
        return false;
      }
    }
    return true;
  }

  async fetchViewportHints(): Promise<void> {
    if (!this.enabled || this.host.isDisposed()) return;
    if (this.isScrolling) {
      this.scheduleFetch(140);
      return;
    }
    const model = this.host.getModel();
    const providers = languageFeatures.getInlayHintsProviders(model.getLanguageId());
    if (!providers.length) {
      if (this.byLine.size > 0) {
        this.byLine.clear();
        this.fetchedLines.clear();
        this.liftState.clear();
        this.host.view.invalidateVirtualLayout();
      }
      return;
    }

    const my = ++this.seq;
    const modelVersion = model.getVersionId();
    const modelUri = String(this.host.modelAsFeatureLike().uri ?? '');
    const vis = this.host.view.getVisibleLineRange();
    // Generous ±40 line prefetch margin prevents repeated fetches during normal scrolling
    const startLine = Math.max(1, vis.startLineNumber - 40);
    const endLine = Math.min(model.getLineCount(), vis.endLineNumber + 40);
    const range = {
      startLineNumber: startLine,
      startColumn: 1,
      endLineNumber: endLine,
      endColumn: model.getLineContent(endLine).length + 1,
    };

    const modelLike = this.host.modelAsFeatureLike();
    const token = { isCancellationRequested: false };
    const fetchedMap = new Map<number, ResolvedInlayHint[]>();

    const resolveHint = (h: InlayHint, ln: number): ResolvedInlayHint | null => {
      const text = flattenHintLabel(h);
      if (!text) return null;
      const parts = typeof h.label === 'string' ? [{ label: h.label }] : h.label;
      const textW = this.measureHintWidth(text);
      const chipW = textW + INLAY_CHIP_PAD_X * 2;
      const padLeft = h.paddingLeft ? INLAY_OUTER_MARGIN : 2;
      const padRight = h.paddingRight ? INLAY_OUTER_MARGIN : 2;
      const tooltip = typeof h.tooltip === 'string' ? h.tooltip : h.tooltip?.value;
      return {
        lineNumber: ln,
        column: Math.max(1, h.position.column),
        text,
        parts,
        kind: h.kind,
        tooltip,
        paddingLeft: Boolean(h.paddingLeft),
        paddingRight: Boolean(h.paddingRight),
        marginLeftPx: padLeft,
        chipWidthPx: chipW,
        totalAdvancePx: padLeft + chipW + padRight,
        rawHint: h,
      };
    };

    const stickyCandidates: number[] = [];
    for (const s of this.host.view.lastSticky ?? []) stickyCandidates.push(s.lineNumber);
    if (this.host.view.lastBottomSticky?.lineNumber) stickyCandidates.push(this.host.view.lastBottomSticky.lineNumber);
    const uncoveredStickyLines = [...new Set(stickyCandidates)]
      .filter((ln) => ln >= 1 && ln <= model.getLineCount() && (ln < startLine || ln > endLine) && !this.fetchedLines.has(ln))
      .sort((a, b) => a - b);

    for (const p of providers) {
      try {
        const coveredByPrimary = new Set<number>();
        const res = await Promise.resolve(p.provideInlayHints(modelLike, range, token));
        if (my !== this.seq || this.host.isDisposed()) return;
        const hints = Array.isArray(res) ? res : (res?.hints ?? []);
        for (const h of hints) {
          const ln = h.position.lineNumber;
          if (ln < 1 || ln > model.getLineCount()) continue;
          const resolved = resolveHint(h, ln);
          if (!resolved) continue;
          coveredByPrimary.add(ln);
          const arr = fetchedMap.get(ln) ?? [];
          arr.push(resolved);
          fetchedMap.set(ln, arr);
        }

        const remainingSticky = uncoveredStickyLines.filter((ln) => !coveredByPrimary.has(ln));
        if (remainingSticky.length) {
          for (const sln of remainingSticky) {
            const sRange = {
              startLineNumber: sln,
              startColumn: 1,
              endLineNumber: sln,
              endColumn: model.getLineContent(sln).length + 1,
            };
            const sRes = await Promise.resolve(p.provideInlayHints(modelLike, sRange, token));
            if (my !== this.seq || this.host.isDisposed()) return;
            const sHints = Array.isArray(sRes) ? sRes : (sRes?.hints ?? []);
            for (const h of sHints) {
              const ln = h.position.lineNumber;
              if (ln !== sln) continue;
              const resolved = resolveHint(h, ln);
              if (!resolved) continue;
              const arr = fetchedMap.get(ln) ?? [];
              arr.push(resolved);
              fetchedMap.set(ln, arr);
            }
          }
        }
      } catch (e) {
        console.warn('[mono inlay hints]', e);
      }
    }

    for (const arr of fetchedMap.values()) {
      arr.sort((a, b) => a.column - b.column);
    }

    if (my !== this.seq || this.host.isDisposed()) return;

    const versionChanged = modelVersion !== this.cachedModelVersion || modelUri !== this.cachedModelUri;
    let changed = false;

    if (versionChanged) {
      // Model changed: replace cache cleanly while checking if anything visibly changed
      if (this.byLine.size !== fetchedMap.size) {
        changed = true;
      } else {
        for (const [ln, arr] of fetchedMap) {
          if (!this.areHintListsEqual(this.byLine.get(ln), arr)) {
            changed = true;
            break;
          }
        }
      }
      this.byLine = fetchedMap;
      this.fetchedLines.clear();
      this.cachedModelVersion = modelVersion;
      this.cachedModelUri = modelUri;
    } else {
      // Same model version: merge into persistent cache so scrolled lines never disappear or flicker
      for (let ln = startLine; ln <= endLine; ln++) {
        const nextArr = fetchedMap.get(ln);
        const prevArr = this.byLine.get(ln);
        if (!this.areHintListsEqual(prevArr, nextArr)) {
          changed = true;
          if (nextArr && nextArr.length) this.byLine.set(ln, nextArr);
          else this.byLine.delete(ln);
        }
      }
      for (const sln of uncoveredStickyLines) {
        const nextArr = fetchedMap.get(sln);
        const prevArr = this.byLine.get(sln);
        if (!this.areHintListsEqual(prevArr, nextArr)) {
          changed = true;
          if (nextArr && nextArr.length) this.byLine.set(sln, nextArr);
          else this.byLine.delete(sln);
        }
      }
      // Keep cache bounded on huge files (> 1200 cached lines)
      if (this.byLine.size > 1200) {
        for (const ln of this.byLine.keys()) {
          if (ln < startLine - 200 || ln > endLine + 200) {
            this.byLine.delete(ln);
            this.fetchedLines.delete(ln);
          }
        }
      }
    }

    for (let ln = startLine; ln <= endLine; ln++) this.fetchedLines.add(ln);
    for (const sln of uncoveredStickyLines) this.fetchedLines.add(sln);

    if (changed) {
      this.host.view.invalidateVirtualLayout();
    }
    if (this.onClickMode === 'bubble') {
      this.syncBubbleTargets(false);
    }
  }
}
