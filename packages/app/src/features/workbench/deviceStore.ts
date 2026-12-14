// src/features/workbench/deviceStore.ts
import { create } from 'zustand';
import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import type {
  DeviceChangeEvent,
  DeviceInfo,
  DeviceOrientation,
  FoldablePosture,
  FormFactor,
  KeyboardState,
  PointerType,
  SafeAreaInsets,
  SizeClass,
} from './types';

const COMPACT_MAX = 600;
const MEDIUM_MAX = 840;
const HYSTERESIS_DP = 24;

/**
 * Computes responsive size class from editor-stage width (in CSS px / dp) with ±24dp hysteresis
 * so opening a narrow drawer or rotating near a threshold never causes layout flapping.
 */
export function computeSizeClass(widthDp: number, current?: SizeClass): SizeClass {
  const w = Number.isFinite(widthDp) && widthDp > 0 ? widthDp : 1024;
  if (!current) {
    if (w < COMPACT_MAX) return 'compact';
    if (w <= MEDIUM_MAX) return 'medium';
    return 'expanded';
  }
  if (current === 'compact') {
    if (w >= MEDIUM_MAX + HYSTERESIS_DP) return 'expanded';
    if (w >= COMPACT_MAX + HYSTERESIS_DP) return 'medium';
    return 'compact';
  }
  if (current === 'medium') {
    if (w < COMPACT_MAX - HYSTERESIS_DP) return 'compact';
    if (w > MEDIUM_MAX + HYSTERESIS_DP) return 'expanded';
    return 'medium';
  }
  // expanded
  if (w < COMPACT_MAX - HYSTERESIS_DP) return 'compact';
  if (w <= MEDIUM_MAX - HYSTERESIS_DP) return 'medium';
  return 'expanded';
}

function detectInitialPointer(): PointerType {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'mouse';
  try {
    if (window.matchMedia('(pointer: coarse)').matches) return 'touch';
    return 'mouse';
  } catch {
    return 'mouse';
  }
}

function detectFormFactor(width: number, height: number, pointer: PointerType): FormFactor {
  const minSide = Math.min(width, height);
  const maxSide = Math.max(width, height);
  if (pointer === 'mouse' && maxSide >= 1024) return 'desktop';
  // Common foldable inner screens (aspect ratio close to 1:1 with medium/expanded width)
  const ratio = maxSide / Math.max(1, minSide);
  if (minSide >= 580 && ratio < 1.32 && pointer === 'touch') return 'foldable';
  if (minSide >= 600) return 'tablet';
  return 'phone';
}

function readSafeAreaInsets(): SafeAreaInsets {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  try {
    const cs = getComputedStyle(document.documentElement);
    const parse = (prop: string) => {
      const v = parseFloat(cs.getPropertyValue(prop));
      return Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
    };
    return {
      top: parse('--sat') || parse('--ms-safe-area-top'),
      right: parse('--sar') || parse('--ms-safe-area-right'),
      bottom: parse('--sab') || parse('--ms-safe-area-bottom'),
      left: parse('--sal') || parse('--ms-safe-area-left'),
    };
  } catch {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
}

function readWindowDimensions(): { width: number; height: number } | null {
  if (typeof window === 'undefined') return null;
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return { width: w, height: h };
}

interface DeviceStoreState extends DeviceInfo {
  viewportWidth: number;
  viewportHeight: number;
  viewportSizeClass: SizeClass;
  stageWidth: number;
  stageHeight: number;
  zenMode: boolean;

  updateViewportSize: (width: number, height: number) => void;
  updateStageSize: (width: number, height: number) => void;
  updatePointer: (pointer: PointerType) => void;
  setHardwareKeyboard: (detected: boolean) => void;
  setKeyboardState: (visible: boolean, height: number) => void;
  setPosture: (posture: FoldablePosture | undefined) => void;
  setZenMode: (active: boolean) => void;
  toggleZenMode: () => void;
  getSnapshot: () => DeviceInfo;
}

const initialWindowDims = readWindowDimensions();
const initialW = initialWindowDims?.width ?? 1024;
const initialH = initialWindowDims?.height ?? 768;
const initialPointer = detectInitialPointer();
const initialSizeClass = computeSizeClass(initialW);
const initialFormFactor = detectFormFactor(initialW, initialH, initialPointer);
const initialOrientation: DeviceOrientation = initialW >= initialH ? 'landscape' : 'portrait';

let pendingEmitRaf: number | null = null;
let pendingChangedKeys = new Set<keyof DeviceInfo>();
let pendingPrevSizeClass: SizeClass = initialSizeClass;

function syncDeviceContextKeys(state: DeviceStoreState): void {
  contextKeyService.setContext('sizeClass', state.sizeClass);
  contextKeyService.setContext('isPhone', state.formFactor === 'phone');
  contextKeyService.setContext('isTablet', state.formFactor === 'tablet');
  contextKeyService.setContext('isFoldable', state.formFactor === 'foldable');
  contextKeyService.setContext('hasHardwareKeyboard', state.hasHardwareKeyboard);
  contextKeyService.setContext('pointerType', state.pointer);
  contextKeyService.setContext('keyboardVisible', state.keyboard.visible);
  contextKeyService.setContext('zenMode', state.zenMode);
}

function scheduleDeviceEmit(getState: () => DeviceStoreState, keys: Array<keyof DeviceInfo>, prevSC: SizeClass) {
  for (const k of keys) pendingChangedKeys.add(k);
  if (pendingEmitRaf !== null) return;
  pendingPrevSizeClass = prevSC;

  const flush = () => {
    pendingEmitRaf = null;
    const s = getState();
    const changed = Array.from(pendingChangedKeys);
    pendingChangedKeys = new Set();
    if (changed.length === 0) return;

    const payload: DeviceChangeEvent = {
      sizeClass: s.sizeClass,
      formFactor: s.formFactor,
      orientation: s.orientation,
      pointer: s.pointer,
      hasHardwareKeyboard: s.hasHardwareKeyboard,
      posture: s.posture,
      safeArea: s.safeArea,
      keyboard: s.keyboard,
      previousSizeClass: pendingPrevSizeClass,
      changedKeys: changed,
    };
    msEvents.emit('onDidChangeDevice', payload);
    if (changed.includes('keyboard')) {
      msEvents.emit('onDidChangeKeyboard', s.keyboard);
    }
  };

  if (typeof requestAnimationFrame === 'function') {
    pendingEmitRaf = requestAnimationFrame(flush);
  } else {
    flush();
  }
}

export const useDeviceStore = create<DeviceStoreState>((set, get) => {
  const initialState: DeviceStoreState = {
    sizeClass: initialSizeClass,
    viewportWidth: initialW,
    viewportHeight: initialH,
    viewportSizeClass: initialSizeClass,
    formFactor: initialFormFactor,
    orientation: initialOrientation,
    pointer: initialPointer,
    hasHardwareKeyboard: initialPointer === 'mouse',
    posture: undefined,
    safeArea: readSafeAreaInsets(),
    keyboard: { visible: false, height: 0 },
    stageWidth: initialW,
    stageHeight: initialH,
    zenMode: false,

    updateViewportSize: (width, height) => {
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
      const prev = get();
      const nextViewportSizeClass = computeSizeClass(width, prev.viewportSizeClass);
      const nextOrientation: DeviceOrientation = width >= height ? 'landscape' : 'portrait';
      const nextFormFactor = detectFormFactor(width, height, prev.pointer);
      const nextSafeArea = readSafeAreaInsets();

      const changed: Array<keyof DeviceInfo> = [];
      if (nextOrientation !== prev.orientation) changed.push('orientation');
      if (nextFormFactor !== prev.formFactor) changed.push('formFactor');
      if (
        nextSafeArea.top !== prev.safeArea.top ||
        nextSafeArea.bottom !== prev.safeArea.bottom ||
        nextSafeArea.left !== prev.safeArea.left ||
        nextSafeArea.right !== prev.safeArea.right
      ) {
        changed.push('safeArea');
      }

      if (
        changed.length === 0 &&
        nextViewportSizeClass === prev.viewportSizeClass &&
        Math.abs(prev.viewportWidth - width) < 1 &&
        Math.abs(prev.viewportHeight - height) < 1
      ) {
        return;
      }

      set({
        viewportWidth: Math.round(width),
        viewportHeight: Math.round(height),
        viewportSizeClass: nextViewportSizeClass,
        orientation: nextOrientation,
        formFactor: nextFormFactor,
        safeArea: nextSafeArea,
      });

      const next = get();
      syncDeviceContextKeys(next);
      if (changed.length > 0) {
        scheduleDeviceEmit(get, changed, prev.sizeClass);
      }
    },

    updateStageSize: (width, height) => {
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
      const prev = get();
      const nextSizeClass = computeSizeClass(width, prev.sizeClass);
      const winDims = readWindowDimensions();
      const winW = winDims ? winDims.width : width;
      const winH = winDims ? winDims.height : height;
      const nextViewportSizeClass = computeSizeClass(winW, prev.viewportSizeClass);
      const nextOrientation: DeviceOrientation = winW >= winH ? 'landscape' : 'portrait';
      const nextFormFactor = detectFormFactor(winW, winH, prev.pointer);
      const nextSafeArea = readSafeAreaInsets();

      const changed: Array<keyof DeviceInfo> = [];
      if (nextSizeClass !== prev.sizeClass) changed.push('sizeClass');
      if (nextOrientation !== prev.orientation) changed.push('orientation');
      if (nextFormFactor !== prev.formFactor) changed.push('formFactor');
      if (
        nextSafeArea.top !== prev.safeArea.top ||
        nextSafeArea.bottom !== prev.safeArea.bottom ||
        nextSafeArea.left !== prev.safeArea.left ||
        nextSafeArea.right !== prev.safeArea.right
      ) {
        changed.push('safeArea');
      }

      if (
        changed.length === 0 &&
        nextViewportSizeClass === prev.viewportSizeClass &&
        Math.abs(prev.viewportWidth - winW) < 1 &&
        Math.abs(prev.viewportHeight - winH) < 1 &&
        Math.abs(prev.stageWidth - width) < 1 &&
        Math.abs(prev.stageHeight - height) < 1
      ) {
        return;
      }

      set({
        viewportWidth: Math.round(winW),
        viewportHeight: Math.round(winH),
        viewportSizeClass: nextViewportSizeClass,
        stageWidth: Math.round(width),
        stageHeight: Math.round(height),
        sizeClass: nextSizeClass,
        orientation: nextOrientation,
        formFactor: nextFormFactor,
        safeArea: nextSafeArea,
      });

      const next = get();
      syncDeviceContextKeys(next);
      if (changed.length > 0) {
        scheduleDeviceEmit(get, changed, prev.sizeClass);
      }
    },

    updatePointer: (pointer) => {
      const prev = get();
      if (prev.pointer === pointer) return;
      const winW = typeof window !== 'undefined' ? window.innerWidth : prev.stageWidth;
      const winH = typeof window !== 'undefined' ? window.innerHeight : prev.stageHeight;
      const nextFormFactor = detectFormFactor(winW, winH, pointer);
      const changed: Array<keyof DeviceInfo> = ['pointer'];
      if (nextFormFactor !== prev.formFactor) changed.push('formFactor');
      set({ pointer, formFactor: nextFormFactor });
      syncDeviceContextKeys(get());
      scheduleDeviceEmit(get, changed, prev.sizeClass);
    },

    setHardwareKeyboard: (detected) => {
      const prev = get();
      if (prev.hasHardwareKeyboard === detected) return;
      set({ hasHardwareKeyboard: detected });
      syncDeviceContextKeys(get());
      scheduleDeviceEmit(get, ['hasHardwareKeyboard'], prev.sizeClass);
    },

    setKeyboardState: (visible, height) => {
      const prev = get();
      const safeHeight = visible ? Math.max(0, Math.round(height)) : 0;
      if (prev.keyboard.visible === visible && Math.abs(prev.keyboard.height - safeHeight) < 2) {
        return;
      }
      const nextKb: KeyboardState = { visible, height: safeHeight };
      set({ keyboard: nextKb });
      syncDeviceContextKeys(get());
      scheduleDeviceEmit(get, ['keyboard'], prev.sizeClass);
    },

    setPosture: (posture) => {
      const prev = get();
      if (prev.posture === posture) return;
      set({ posture });
      syncDeviceContextKeys(get());
      scheduleDeviceEmit(get, ['posture'], prev.sizeClass);
    },

    setZenMode: (active) => {
      const prev = get();
      if (prev.zenMode === active) return;
      set({ zenMode: active });
      syncDeviceContextKeys(get());
      msEvents.emit('onDidChangeZenMode', active);
    },

    toggleZenMode: () => {
      get().setZenMode(!get().zenMode);
    },

    getSnapshot: () => {
      const s = get();
      return {
        sizeClass: s.sizeClass,
        formFactor: s.formFactor,
        orientation: s.orientation,
        pointer: s.pointer,
        hasHardwareKeyboard: s.hasHardwareKeyboard,
        posture: s.posture,
        safeArea: { ...s.safeArea },
        keyboard: { ...s.keyboard },
      };
    },
  };

  queueMicrotask(() => {
    try {
      syncDeviceContextKeys(get());
    } catch {
      /* ignore during early boot */
    }
  });
  return initialState;
});

let deviceListenersAttached = false;

/** Attaches lightweight global listeners for pointer type, hardware keyboard, visualViewport keyboard, and foldable posture. */
export function initDeviceObservers(): () => void {
  if (typeof window === 'undefined' || deviceListenersAttached) return () => {};
  deviceListenersAttached = true;

  const onPointerDown = (e: PointerEvent) => {
    const pt: PointerType =
      e.pointerType === 'pen' ? 'pen' : e.pointerType === 'touch' ? 'touch' : 'mouse';
    useDeviceStore.getState().updatePointer(pt);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Detect physical keyboard shortcuts or desktop-class key events
    if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'F1' || e.key === 'Tab') {
      useDeviceStore.getState().setHardwareKeyboard(true);
    }
  };

  const onWindowResize = () => {
    const winDims = readWindowDimensions();
    if (winDims) {
      useDeviceStore.getState().updateViewportSize(winDims.width, winDims.height);
    }
  };

  const onViewportResize = () => {
    const vv = window.visualViewport;
    if (!vv) return;
    const kbHeight = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    const visible = kbHeight > 120;
    useDeviceStore.getState().setKeyboardState(visible, visible ? kbHeight : 0);
  };

  const onDevicePosture = () => {
    const navAny = navigator as any;
    const postureType = navAny?.devicePosture?.type;
    if (postureType === 'folded') {
      useDeviceStore.getState().setPosture('half-open');
    } else if (postureType === 'continuous') {
      useDeviceStore.getState().setPosture('flat');
    }
  };

  window.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
  window.addEventListener('keydown', onKeyDown, { passive: true, capture: true });
  window.addEventListener('resize', onWindowResize);
  window.visualViewport?.addEventListener('resize', onViewportResize);

  let nativeDisposed = false;
  const nativeHandles: Array<{ remove: () => Promise<void> }> = [];
  if (Capacitor.isNativePlatform()) {
    const attachNativeKb = async () => {
      try {
        const showSub = await Keyboard.addListener('keyboardDidShow', (info) => {
          const prevH = useDeviceStore.getState().keyboard.height;
          useDeviceStore.getState().setKeyboardState(true, Math.max(prevH, info?.keyboardHeight || 280));
        });
        const hideSub = await Keyboard.addListener('keyboardDidHide', () => {
          useDeviceStore.getState().setKeyboardState(false, 0);
        });
        const willHideSub = await Keyboard.addListener('keyboardWillHide', () => {
          useDeviceStore.getState().setKeyboardState(false, 0);
        });
        const handles = [showSub, hideSub, willHideSub];
        if (nativeDisposed) {
          handles.forEach((h) => void h.remove().catch(() => {}));
        } else {
          nativeHandles.push(...handles);
        }
      } catch {
        // Ignore outside native Capacitor runtime
      }
    };
    void attachNativeKb();
  }

  const navAny = navigator as any;
  if (navAny?.devicePosture && typeof navAny.devicePosture.addEventListener === 'function') {
    onDevicePosture();
    navAny.devicePosture.addEventListener('change', onDevicePosture);
  }

  return () => {
    deviceListenersAttached = false;
    nativeDisposed = true;
    nativeHandles.forEach((h) => void h.remove().catch(() => {}));
    window.removeEventListener('pointerdown', onPointerDown, { capture: true } as any);
    window.removeEventListener('keydown', onKeyDown, { capture: true } as any);
    window.removeEventListener('resize', onWindowResize);
    window.visualViewport?.removeEventListener('resize', onViewportResize);
    if (navAny?.devicePosture && typeof navAny.devicePosture.removeEventListener === 'function') {
      navAny.devicePosture.removeEventListener('change', onDevicePosture);
    }
  };
}
