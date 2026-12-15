// src/features/debug/components/DebugToolbar.tsx
import React, { useEffect, useRef, useState } from 'react';
import { debugSessionManager, useDebugStore } from '@/core/debug';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';

interface DebugToolbarProps {
  dockedSlot?: boolean;
}

export const DebugToolbar: React.FC<DebugToolbarProps> = ({ dockedSlot = false }) => {
  useLocale();
  const inDebugMode = useDebugStore((s) => s.inDebugMode);
  const sessions = useDebugStore((s) => s.sessions);
  const activeSessionId = useDebugStore((s) => s.activeSessionId);
  const togglePhoneSheet = useDebugStore((s) => s.togglePhoneSheet);
  const viewportSizeClass = useDeviceStore((s) => s.viewportSizeClass);
  const locationSetting = String(
    useSettingsStore((s) => s.settings['debug.toolBarLocation']) || 'floating',
  );

  const toolbarRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(8, Math.round(window.innerWidth / 2 - 155)) : 200,
    y: 44,
  }));
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );

  const isCompact = viewportSizeClass === 'compact';
  const effectiveDocked = locationSetting === 'docked';

  useEffect(() => {
    if (effectiveDocked || typeof window === 'undefined') return;
    const clampToViewport = () => {
      const w = toolbarRef.current?.offsetWidth || 260;
      const h = toolbarRef.current?.offsetHeight || 44;
      const maxX = Math.max(8, window.innerWidth - w - 8);
      const maxY = Math.max(8, window.innerHeight - h - 8);
      setPos((prev) => ({
        x: Math.min(maxX, Math.max(8, prev.x)),
        y: Math.min(maxY, Math.max(8, prev.y)),
      }));
    };
    clampToViewport();
    window.addEventListener('resize', clampToViewport);
    return () => window.removeEventListener('resize', clampToViewport);
  }, [effectiveDocked, inDebugMode, sessions.length]);

  if (!inDebugMode || locationSetting === 'hidden') return null;

  if (dockedSlot && !effectiveDocked) return null;
  if (!dockedSlot && effectiveDocked) return null;

  const active = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  if (!active) return null;

  const isStopped = active.state === 'stopped';
  const isAttach = active.request === 'attach';
  const supportsStepBack = Boolean(active.capabilities.supportsStepBack);

  const onDragStart = (e: React.PointerEvent) => {
    if (effectiveDocked) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };
  };

  const onDragMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const w = toolbarRef.current?.offsetWidth || 260;
    const h = toolbarRef.current?.offsetHeight || 44;
    const maxX = Math.max(8, window.innerWidth - w - 8);
    const maxY = Math.max(8, window.innerHeight - h - 8);
    setPos({
      x: Math.min(maxX, Math.max(8, dragRef.current.origX + dx)),
      y: Math.min(maxY, Math.max(8, dragRef.current.origY + dy)),
    });
  };

  const onDragEnd = () => {
    dragRef.current = null;
  };

  return (
    <div
      ref={toolbarRef}
      className={`ms-debug-toolbar ${effectiveDocked ? 'is-docked' : 'is-floating'}`}
      style={!effectiveDocked ? { left: pos.x, top: pos.y } : undefined}
      role="toolbar"
      aria-label={t('Debug Controls')}
    >
      <div className="ms-debug-toolbar-group">
        {!effectiveDocked && (
          <div
            className="ms-debug-toolbar-drag"
            title={t('Drag toolbar')}
            onPointerDown={onDragStart}
            onPointerMove={onDragMove}
            onPointerUp={onDragEnd}
          >
            <Icon name="gripper" size={14} />
          </div>
        )}

        {isStopped ? (
          <button
            type="button"
            className="ms-debug-toolbar-btn is-continue"
            title={t('Continue (F5)')}
            onClick={() => void commands.executeCommand('workbench.action.debug.continue')}
          >
            <Icon name="debug-continue" size={16} />
          </button>
        ) : (
          <button
            type="button"
            className="ms-debug-toolbar-btn is-step"
            title={t('Pause (F6)')}
            onClick={() => void commands.executeCommand('workbench.action.debug.pause')}
          >
            <Icon name="debug-pause" size={16} />
          </button>
        )}

        <button
          type="button"
          className="ms-debug-toolbar-btn is-step"
          title={t('Step Over (F10)')}
          disabled={!isStopped}
          onClick={() => void commands.executeCommand('workbench.action.debug.stepOver')}
        >
          <Icon name="debug-step-over" size={16} />
        </button>

        <button
          type="button"
          className="ms-debug-toolbar-btn is-step"
          title={t('Step Into (F11)')}
          disabled={!isStopped}
          onClick={() => void commands.executeCommand('workbench.action.debug.stepInto')}
        >
          <Icon name="debug-step-into" size={16} />
        </button>

        <button
          type="button"
          className="ms-debug-toolbar-btn is-step"
          title={t('Step Out (Shift+F11)')}
          disabled={!isStopped}
          onClick={() => void commands.executeCommand('workbench.action.debug.stepOut')}
        >
          <Icon name="debug-step-out" size={16} />
        </button>

        {supportsStepBack && (
          <button
            type="button"
            className="ms-debug-toolbar-btn is-step"
            title={t('Step Back')}
            disabled={!isStopped}
            onClick={() => void commands.executeCommand('workbench.action.debug.stepBack')}
          >
            <Icon name="debug-step-back" size={16} />
          </button>
        )}

        <button
          type="button"
          className="ms-debug-toolbar-btn is-continue"
          title={t('Restart (Ctrl+Shift+F5)')}
          onClick={() => void commands.executeCommand('workbench.action.debug.restart')}
        >
          <Icon name="debug-restart" size={16} />
        </button>

        <button
          type="button"
          className="ms-debug-toolbar-btn is-stop"
          title={isAttach ? t('Disconnect') : t('Stop (Shift+F5)')}
          onClick={() =>
            void commands.executeCommand(
              isAttach ? 'workbench.action.debug.disconnect' : 'workbench.action.debug.stop',
            )
          }
        >
          <Icon name={isAttach ? 'debug-disconnect' : 'debug-stop'} size={16} />
        </button>
      </div>

      <div className="ms-debug-toolbar-group">
        {sessions.length > 1 && (
          <select
            aria-label={t('Active Debug Session')}
            value={active.id}
            onChange={(e) => debugSessionManager.setActiveSession(e.target.value)}
            style={{
              height: 24,
              maxWidth: 120,
              fontSize: 11,
              background: 'var(--ms-input-bg)',
              color: 'var(--ms-input-fg)',
              border: '1px solid var(--ms-input-border)',
              borderRadius: 4,
              padding: '0 4px',
            }}
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}

        {isCompact && (
          <button
            type="button"
            className="ms-debug-toolbar-btn"
            title={t('Toggle Debug Inspector')}
            onClick={() => togglePhoneSheet()}
          >
            <Icon name="list-tree" size={16} />
          </button>
        )}
      </div>
    </div>
  );
};
