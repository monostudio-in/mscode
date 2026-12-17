// src/features/debug/components/DebugToolbar.tsx
import React, { useEffect, useRef, useState } from 'react';
import { haptic } from '@mono/editor';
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
  const phoneSheetSnap = useDebugStore((s) => s.phoneSheetSnap);
  const isPanelMinimized = useDebugStore((s) => s.isPanelMinimized);
  const togglePhoneSheet = useDebugStore((s) => s.togglePhoneSheet);
  const viewportSizeClass = useDeviceStore((s) => s.viewportSizeClass);
  const formFactor = useDeviceStore((s) => s.formFactor);
  const pointerType = useDeviceStore((s) => s.pointer);
  const locationSetting = String(
    useSettingsStore((s) => s.settings['debug.toolBarLocation']) || 'floating',
  );
  const showInspectorSetting = useSettingsStore(
    (s) => s.settings['debug.toolbar.showInspectorButton'],
  );
  const showInspectorInToolbar = showInspectorSetting !== false;

  const toolbarRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(8, Math.round(window.innerWidth / 2 - 140)) : 200,
    y: 44,
  }));
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const effectiveDocked = locationSetting === 'docked';
  // Show grip only on large desktop/laptop screens (never on phones, even in horizontal orientation)
  const showDesktopDragGrip =
    !effectiveDocked &&
    formFactor === 'desktop' &&
    viewportSizeClass === 'expanded' &&
    pointerType !== 'touch';

  useEffect(() => {
    if (effectiveDocked || typeof window === 'undefined') return;
    const clampToViewport = () => {
      const w = toolbarRef.current?.offsetWidth || 240;
      const h = toolbarRef.current?.offsetHeight || 30;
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
  const isSheetOpen = phoneSheetSnap !== 'closed' && !isPanelMinimized;

  const onDragStart = (e: React.PointerEvent) => {
    if (effectiveDocked) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const targetEl = e.target as Element | null;
    if (targetEl?.closest('select, option')) return;
    suppressClickRef.current = false;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
  };

  const onDragMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      suppressClickRef.current = true;
      toolbarRef.current?.setPointerCapture?.(e.pointerId);
    }
    const w = toolbarRef.current?.offsetWidth || 240;
    const h = toolbarRef.current?.offsetHeight || 30;
    const maxX = Math.max(8, window.innerWidth - w - 8);
    const maxY = Math.max(8, window.innerHeight - h - 8);
    setPos({
      x: Math.min(maxX, Math.max(8, drag.origX + dx)),
      y: Math.min(maxY, Math.max(8, drag.origY + dy)),
    });
  };

  const onDragEnd = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const didMove = drag.moved;
    dragRef.current = null;
    if (didMove) {
      toolbarRef.current?.releasePointerCapture?.(e.pointerId);
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    }
  };

  const handleClickCapture = (e: React.MouseEvent) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
    }
  };

  const runToolbarAction = (action: () => void) => {
    haptic('soft');
    action();
  };

  return (
    <div
      ref={toolbarRef}
      className={`ms-debug-toolbar ${effectiveDocked ? 'is-docked' : 'is-floating'}`}
      style={!effectiveDocked ? { left: pos.x, top: pos.y } : undefined}
      role="toolbar"
      aria-label={t('Debug Controls')}
      onPointerDown={!effectiveDocked ? onDragStart : undefined}
      onPointerMove={!effectiveDocked ? onDragMove : undefined}
      onPointerUp={!effectiveDocked ? onDragEnd : undefined}
      onPointerCancel={!effectiveDocked ? onDragEnd : undefined}
      onClickCapture={!effectiveDocked ? handleClickCapture : undefined}
    >
      <div className="ms-debug-toolbar-group">
        {showDesktopDragGrip && (
          <div className="ms-debug-toolbar-drag" title={t('Drag toolbar')}>
            <Icon name="gripper" size={16} />
          </div>
        )}

        {isStopped ? (
          <button
            type="button"
            data-ms-haptic="handled"
            className="ms-debug-toolbar-btn is-continue"
            title={t('Continue (F5)')}
            onClick={() => runToolbarAction(() => void commands.executeCommand('workbench.action.debug.continue'))}
          >
            <Icon name="debug-continue" size={17} />
          </button>
        ) : (
          <button
            type="button"
            data-ms-haptic="handled"
            className="ms-debug-toolbar-btn is-step"
            title={t('Pause (F6)')}
            onClick={() => runToolbarAction(() => void commands.executeCommand('workbench.action.debug.pause'))}
          >
            <Icon name="debug-pause" size={17} />
          </button>
        )}

        <button
          type="button"
          data-ms-haptic="handled"
          className="ms-debug-toolbar-btn is-step"
          title={t('Step Over (F10)')}
          disabled={!isStopped}
          onClick={() => runToolbarAction(() => void commands.executeCommand('workbench.action.debug.stepOver'))}
        >
          <Icon name="debug-step-over" size={17} />
        </button>

        <button
          type="button"
          data-ms-haptic="handled"
          className="ms-debug-toolbar-btn is-step"
          title={t('Step Into (F11)')}
          disabled={!isStopped}
          onClick={() => runToolbarAction(() => void commands.executeCommand('workbench.action.debug.stepInto'))}
        >
          <Icon name="debug-step-into" size={17} />
        </button>

        <button
          type="button"
          data-ms-haptic="handled"
          className="ms-debug-toolbar-btn is-step"
          title={t('Step Out (Shift+F11)')}
          disabled={!isStopped}
          onClick={() => runToolbarAction(() => void commands.executeCommand('workbench.action.debug.stepOut'))}
        >
          <Icon name="debug-step-out" size={17} />
        </button>

        {supportsStepBack && (
          <button
            type="button"
            data-ms-haptic="handled"
            className="ms-debug-toolbar-btn is-step"
            title={t('Step Back')}
            disabled={!isStopped}
            onClick={() => runToolbarAction(() => void commands.executeCommand('workbench.action.debug.stepBack'))}
          >
            <Icon name="debug-step-back" size={17} />
          </button>
        )}

        <button
          type="button"
          data-ms-haptic="handled"
          className="ms-debug-toolbar-btn is-continue"
          title={t('Restart (Ctrl+Shift+F5)')}
          onClick={() => runToolbarAction(() => void commands.executeCommand('workbench.action.debug.restart'))}
        >
          <Icon name="debug-restart" size={17} />
        </button>

        <button
          type="button"
          data-ms-haptic="handled"
          className="ms-debug-toolbar-btn is-stop"
          title={isAttach ? t('Disconnect') : t('Stop (Shift+F5)')}
          onClick={() =>
            runToolbarAction(() =>
              void commands.executeCommand(
                isAttach ? 'workbench.action.debug.disconnect' : 'workbench.action.debug.stop',
              ),
            )
          }
        >
          <Icon name={isAttach ? 'debug-disconnect' : 'debug-stop'} size={17} />
        </button>
      </div>

      {(sessions.length > 1 || showInspectorInToolbar) && (
        <div className="ms-debug-toolbar-group">
          {sessions.length > 1 && (
            <select
              aria-label={t('Active Debug Session')}
              value={active.id}
              onChange={(e) => debugSessionManager.setActiveSession(e.target.value)}
              style={{
                height: 24,
                maxWidth: 110,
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

          {showInspectorInToolbar && (
            <button
              type="button"
              data-ms-haptic="handled"
              className={`ms-debug-toolbar-btn is-inspector-toggle${isSheetOpen ? ' is-active' : ''}`}
              title={isSheetOpen ? t('Hide Debug Panel') : t('Show Debug Panel')}
              aria-label={isSheetOpen ? t('Hide Debug Panel') : t('Show Debug Panel')}
              aria-pressed={isSheetOpen}
              onClick={() => runToolbarAction(() => togglePhoneSheet())}
            >
              <Icon name="list-tree" size={17} />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
