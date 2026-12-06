// src/features/browser/components/BrowserDeviceBar.tsx

import React from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t } from '@/core/l10n';
import { DEVICE_PRESETS, type BrowserDeviceModeState } from '../types';

interface BrowserDeviceBarProps {
  deviceMode: BrowserDeviceModeState;
  onSelectPreset: (presetId: string) => void;
  onUpdate: (patch: Partial<BrowserDeviceModeState>) => void;
  onClose: () => void;
}

export const BrowserDeviceBar: React.FC<BrowserDeviceBarProps> = ({
  deviceMode,
  onSelectPreset,
  onUpdate,
  onClose,
}) => {
  if (!deviceMode.enabled) return null;

  const displayW = deviceMode.rotated ? deviceMode.height : deviceMode.width;
  const displayH = deviceMode.rotated ? deviceMode.width : deviceMode.height;

  return (
    <div className="ms-browser-devicebar" role="region" aria-label={t('Responsive Device Mode')}>
      <select
        className="ms-browser-device-select"
        value={deviceMode.presetId}
        onChange={(e) => onSelectPreset(e.target.value)}
        aria-label={t('Device preset')}
      >
        {DEVICE_PRESETS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>

      <input
        type="number"
        className="ms-browser-device-dim"
        value={displayW}
        min={240}
        max={3840}
        aria-label={t('Viewport width')}
        onChange={(e) => {
          const val = Math.max(240, Math.min(3840, Number(e.target.value) || 360));
          onUpdate(deviceMode.rotated ? { height: val } : { width: val });
        }}
      />
      <span style={{ color: 'var(--ms-text-faded)' }}>×</span>
      <input
        type="number"
        className="ms-browser-device-dim"
        value={displayH}
        min={240}
        max={3840}
        aria-label={t('Viewport height')}
        onChange={(e) => {
          const val = Math.max(240, Math.min(3840, Number(e.target.value) || 640));
          onUpdate(deviceMode.rotated ? { width: val } : { height: val });
        }}
      />

      <span style={{ color: 'var(--ms-text-faded)', fontSize: 11 }}>
        DPR {deviceMode.dpr}x
      </span>

      <button
        type="button"
        className="ms-browser-icon-btn ms-touch-item"
        style={{ width: 26, height: 26, minWidth: 26 }}
        onClick={() => onUpdate({ rotated: !deviceMode.rotated })}
        title={t('Rotate viewport')}
        aria-label={t('Rotate viewport')}
      >
        <Icon name="sync" size={14} />
      </button>

      <button
        type="button"
        className="ms-browser-icon-btn ms-touch-item"
        style={{ width: 26, height: 26, minWidth: 26, marginLeft: 'auto' }}
        onClick={onClose}
        title={t('Exit device mode')}
        aria-label={t('Exit device mode')}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
};
