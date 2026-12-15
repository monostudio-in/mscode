// src/features/debug/components/PhoneDebugSheet.tsx
import React, { useEffect } from 'react';
import { useDebugStore, type PhoneDebugSheetTab } from '@/core/debug';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { VariablesSection } from './VariablesSection';
import { WatchSection } from './WatchSection';
import { CallStackSection } from './CallStackSection';
import { DebugConsoleView } from './DebugConsoleView';
import { t, useLocale } from '@/core/l10n';

export const PhoneDebugSheet: React.FC = () => {
  useLocale();
  const inDebugMode = useDebugStore((s) => s.inDebugMode);
  const snap = useDebugStore((s) => s.phoneSheetSnap);
  const tab = useDebugStore((s) => s.phoneSheetTab);
  const setSnap = useDebugStore((s) => s.setPhoneSheetSnap);
  const setTab = useDebugStore((s) => s.setPhoneSheetTab);
  const viewportSizeClass = useDeviceStore((s) => s.viewportSizeClass);

  const isVisible = inDebugMode && viewportSizeClass === 'compact' && snap !== 'closed';

  useEffect(() => {
    if (!isVisible || snap === 'collapsed') return;
    const handlerId = 'phone-debug-sheet-dismiss';
    useBackButtonStore.getState().push(handlerId, () => {
      setSnap('collapsed');
      return true;
    });
    return () => {
      useBackButtonStore.getState().remove(handlerId);
    };
  }, [isVisible, snap, setSnap]);

  if (!isVisible) return null;

  const height =
    snap === 'collapsed' ? '44px' : snap === 'half' ? '46vh' : '78vh';

  const cycleSnap = () => {
    if (snap === 'collapsed') setSnap('half');
    else if (snap === 'half') setSnap('expanded');
    else setSnap('collapsed');
  };

  const tabs: Array<{ id: PhoneDebugSheetTab; label: string }> = [
    { id: 'variables', label: t('Variables') },
    { id: 'watch', label: t('Watch') },
    { id: 'callstack', label: t('Call Stack') },
    { id: 'console', label: t('Console') },
  ];

  return (
    <div className="ms-phone-debug-sheet" style={{ height }}>
      <div className="ms-phone-debug-sheet-handle" onClick={cycleSnap}>
        <div className="ms-phone-debug-sheet-pill" />
      </div>

      {snap !== 'collapsed' && (
        <>
          <div className="ms-phone-debug-sheet-tabs">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`ms-phone-debug-sheet-tab${tab === item.id ? ' is-active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="ms-phone-debug-sheet-body">
            {tab === 'variables' && <VariablesSection />}
            {tab === 'watch' && <WatchSection />}
            {tab === 'callstack' && <CallStackSection />}
            {tab === 'console' && <DebugConsoleView />}
          </div>
        </>
      )}
    </div>
  );
};
