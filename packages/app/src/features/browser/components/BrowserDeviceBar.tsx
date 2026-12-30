// src/features/browser/components/BrowserDeviceBar.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { haptic } from '@monostudio/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Select, type SelectOption } from '@/ui/components/Select/Select';
import { useBackButtonStore } from '@/store/backButtonStore';
import { spawnClickShield } from '@/ui/utils/clickShield';
import { t, useLocale } from '@/core/l10n';
import { DEVICE_PRESETS, type BrowserDeviceModeState } from '../types';

type ScrubAxis = 'width' | 'height';

interface BrowserDeviceBarProps {
  deviceMode: BrowserDeviceModeState;
  onSelectPreset: (presetId: string) => void;
  onUpdate: (patch: Partial<BrowserDeviceModeState>) => void;
  onScrubPreview?: (dims: { width: number; height: number } | null) => void;
  onClose: () => void;
}

export function clampDeviceDimension(val: number): number {
  return Math.max(240, Math.min(3840, Math.round(val)));
}

export const BrowserDeviceBar: React.FC<BrowserDeviceBarProps> = ({
  deviceMode,
  onSelectPreset,
  onUpdate,
  onScrubPreview,
  onClose,
}) => {
  const locale = useLocale();
  const [editAxis, setEditAxis] = useState<ScrubAxis | null>(null);
  const [scrubDraftVal, setScrubDraftVal] = useState<number | null>(null);
  const suppressClickRef = useRef(false);
  const previewRafRef = useRef<number | null>(null);
  const latestPreviewRef = useRef<{ width: number; height: number } | null>(null);
  const swipeBarRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    triggered: boolean;
  } | null>(null);

  const scrubRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startVal: number;
    currentVal: number;
    lastHapticVal: number;
    moved: boolean;
  } | null>(null);

  const rawW = deviceMode.rotated ? deviceMode.height : deviceMode.width;
  const rawH = deviceMode.rotated ? deviceMode.width : deviceMode.height;
  const displayW = editAxis === 'width' && scrubDraftVal !== null ? scrubDraftVal : rawW;
  const displayH = editAxis === 'height' && scrubDraftVal !== null ? scrubDraftVal : rawH;

  const schedulePreview = useCallback(
    (dims: { width: number; height: number } | null) => {
      if (!onScrubPreview) return;
      latestPreviewRef.current = dims;
      if (dims === null) {
        if (previewRafRef.current !== null) {
          cancelAnimationFrame(previewRafRef.current);
          previewRafRef.current = null;
        }
        onScrubPreview(null);
        return;
      }
      if (previewRafRef.current !== null) return;
      previewRafRef.current = requestAnimationFrame(() => {
        previewRafRef.current = null;
        onScrubPreview(latestPreviewRef.current);
      });
    },
    [onScrubPreview],
  );

  useEffect(() => {
    return () => {
      if (previewRafRef.current !== null) {
        cancelAnimationFrame(previewRafRef.current);
      }
    };
  }, []);

  const dismissOverlay = useCallback(() => {
    setEditAxis(null);
    setScrubDraftVal(null);
    schedulePreview(null);
    spawnClickShield();
  }, [schedulePreview]);

  useEffect(() => {
    if (!editAxis) return;
    const handlerId = 'browser-device-dim-scrub';
    useBackButtonStore.getState().push(handlerId, () => {
      dismissOverlay();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        dismissOverlay();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      useBackButtonStore.getState().remove(handlerId);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [editAxis, dismissOverlay]);

  useEffect(() => {
    if (!deviceMode.enabled && editAxis) {
      setEditAxis(null);
      setScrubDraftVal(null);
      schedulePreview(null);
    }
  }, [deviceMode.enabled, editAxis, schedulePreview]);

  const selectOptions: SelectOption[] = useMemo(() => {
    const base: SelectOption[] = DEVICE_PRESETS.map((p) => ({
      value: p.id,
      label: p.label,
      description: `${p.width}×${p.height}`,
    }));
    const matchesPreset = DEVICE_PRESETS.some(
      (p) =>
        p.id === deviceMode.presetId &&
        ((p.width === deviceMode.width && p.height === deviceMode.height) ||
          (deviceMode.rotated && p.height === deviceMode.width && p.width === deviceMode.height)),
    );
    if (!matchesPreset || deviceMode.presetId === 'custom') {
      base.push({
        value: 'custom',
        label: t('Custom'),
        description: `${displayW}×${displayH}`,
      });
    }
    return base;
  }, [locale, deviceMode.presetId, deviceMode.width, deviceMode.height, deviceMode.rotated, displayW, displayH]);

  const currentSelectValue = useMemo(() => {
    const hasCustom = selectOptions.some((o) => o.value === 'custom');
    if (hasCustom) return 'custom';
    return deviceMode.presetId;
  }, [selectOptions, deviceMode.presetId]);

  const commitDimension = useCallback(
    (axis: ScrubAxis, nextVal: number) => {
      const clamped = clampDeviceDimension(nextVal);
      if (axis === 'width') {
        onUpdate(
          deviceMode.rotated
            ? { presetId: 'custom', height: clamped }
            : { presetId: 'custom', width: clamped },
        );
      } else {
        onUpdate(
          deviceMode.rotated
            ? { presetId: 'custom', width: clamped }
            : { presetId: 'custom', height: clamped },
        );
      }
    },
    [deviceMode.rotated, onUpdate],
  );

  const previewDimension = useCallback(
    (axis: ScrubAxis, nextVal: number) => {
      const clamped = clampDeviceDimension(nextVal);
      setScrubDraftVal(clamped);
      const nextDisplayW = axis === 'width' ? clamped : rawW;
      const nextDisplayH = axis === 'height' ? clamped : rawH;
      schedulePreview(
        deviceMode.rotated
          ? { width: nextDisplayH, height: nextDisplayW }
          : { width: nextDisplayW, height: nextDisplayH },
      );
    },
    [deviceMode.rotated, rawH, rawW, schedulePreview],
  );

  const activeAxisValue = editAxis === 'width' ? displayW : displayH;

  return (
    <>
      <div
        className="ms-browser-devicebar"
        role="region"
        aria-label={t('Responsive Device Mode')}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          swipeBarRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            triggered: false,
          };
        }}
        onPointerMove={(e) => {
          const s = swipeBarRef.current;
          if (!s || s.pointerId !== e.pointerId || s.triggered) return;
          const dx = e.clientX - s.startX;
          const dy = e.clientY - s.startY;
          if (dy <= -18 && Math.abs(dy) > Math.abs(dx) * 1.15) {
            s.triggered = true;
            suppressClickRef.current = true;
            window.setTimeout(() => {
              suppressClickRef.current = false;
            }, 260);
            haptic('light');
            onClose();
          }
        }}
        onPointerUp={(e) => {
          if (swipeBarRef.current?.pointerId === e.pointerId) {
            swipeBarRef.current = null;
          }
        }}
        onPointerCancel={() => {
          swipeBarRef.current = null;
        }}
      >
        <div
          className="ms-browser-device-select-wrap"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Select
            portal
            compact
            ariaLabel={t('Device preset')}
            options={selectOptions}
            value={currentSelectValue}
            onChange={(val) => {
              if (suppressClickRef.current || val === 'custom') return;
              onSelectPreset(val);
            }}
          />
        </div>

        <div
          className="ms-browser-device-dims-box"
          role="group"
          aria-label={t('Viewport dimensions')}
        >
          <button
            type="button"
            className="ms-browser-device-dim-btn ms-browser-touch"
            aria-label={t('Viewport width')}
            title={t('Tap to adjust width')}
            onClick={() => {
              if (suppressClickRef.current) return;
              haptic('light');
              setScrubDraftVal(rawW);
              setEditAxis('width');
            }}
          >
            {displayW}
          </button>
          <span className="ms-browser-device-dim-sep" aria-hidden="true">
            ×
          </span>
          <button
            type="button"
            className="ms-browser-device-dim-btn ms-browser-touch"
            aria-label={t('Viewport height')}
            title={t('Tap to adjust height')}
            onClick={() => {
              if (suppressClickRef.current) return;
              haptic('light');
              setScrubDraftVal(rawH);
              setEditAxis('height');
            }}
          >
            {displayH}
          </button>
        </div>

        <span className="ms-browser-device-dpr">DPR {deviceMode.dpr}x</span>

        <button
          type="button"
          className="ms-browser-icon-btn ms-browser-touch"
          style={{ width: 26, height: 26, minWidth: 26, marginLeft: 'auto' }}
          onClick={() => {
            if (suppressClickRef.current) return;
            haptic('light');
            onUpdate({ rotated: !deviceMode.rotated });
          }}
          title={t('Rotate viewport')}
          aria-label={t('Rotate viewport')}
        >
          <Icon name="sync" size={14} />
        </button>
      </div>

      {editAxis &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="ms-browser-dim-scrub-overlay"
            role="dialog"
            aria-modal="true"
            aria-label={editAxis === 'width' ? t('Adjust viewport width') : t('Adjust viewport height')}
            onPointerDown={(e) => {
              e.stopPropagation();
              try {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              } catch {
                /* ignore */
              }
              scrubRef.current = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                startVal: activeAxisValue,
                currentVal: activeAxisValue,
                lastHapticVal: activeAxisValue,
                moved: false,
              };
            }}
            onPointerMove={(e) => {
              const s = scrubRef.current;
              if (!s || s.pointerId !== e.pointerId) return;
              const dx = e.clientX - s.startX;
              const dy = s.startY - e.clientY; // positive when sliding UP
              if (!s.moved && Math.hypot(dx, dy) >= 6) {
                s.moved = true;
              }
              if (!s.moved) return;
              const delta = Math.round(dy * 1.5);
              const next = clampDeviceDimension(s.startVal + delta);
              s.currentVal = next;
              previewDimension(editAxis, next);
              if (Math.abs(next - s.lastHapticVal) >= 12) {
                s.lastHapticVal = next;
                haptic('selection');
              }
            }}
            onPointerUp={(e) => {
              const s = scrubRef.current;
              if (!s || s.pointerId !== e.pointerId) return;
              scrubRef.current = null;
              try {
                if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
                  (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
                }
              } catch {
                /* ignore */
              }
              if (s.moved) {
                commitDimension(editAxis, s.currentVal);
                setScrubDraftVal(null);
                schedulePreview(null);
              } else {
                haptic('light');
                dismissOverlay();
              }
            }}
            onPointerCancel={(e) => {
              const s = scrubRef.current;
              if (s?.pointerId === e.pointerId) {
                scrubRef.current = null;
                if (s.moved) {
                  commitDimension(editAxis, s.currentVal);
                }
                setScrubDraftVal(null);
                schedulePreview(null);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === '+') {
                e.preventDefault();
                const next = clampDeviceDimension(activeAxisValue + 10);
                setScrubDraftVal(next);
                commitDimension(editAxis, next);
              } else if (e.key === 'ArrowDown' || e.key === '-') {
                e.preventDefault();
                const next = clampDeviceDimension(activeAxisValue - 10);
                setScrubDraftVal(next);
                commitDimension(editAxis, next);
              }
            }}
            tabIndex={0}
          >
            <div className="ms-browser-dim-scrub-card">
              <div className="ms-browser-dim-scrub-axis">
                {editAxis === 'width' ? t('Width') : t('Height')}
              </div>
              <div className="ms-browser-dim-scrub-value">{activeAxisValue}px</div>
              <div className="ms-browser-dim-scrub-hint">
                {t('Slide up (+) or down (−) to adjust · Tap or Back to close')}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
