// packages/app/src/ui/layouts/components/StartPage/StartPage.tsx
import React from 'react';
import { motion } from 'framer-motion';
import type { Variants } from 'framer-motion';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { FloatingStartIcons } from './FloatingStartIcons';

interface ShortcutItem {
  id: string;
  label: string;
  icon: string;
  keys: string[];
  onClick?: () => void;
}

const Key: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span style={{
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '1px 6px',
    borderRadius: '4px',
    fontSize: '11px',
    fontFamily: 'var(--ms-font-mono, monospace)',
    color: 'var(--ms-text-faded)',
    background: 'var(--ms-bg-2, rgba(255,255,255,0.05))',
    border: '1px solid var(--ms-border, rgba(255,255,255,0.08))',
    lineHeight: '18px',
    letterSpacing: '0.02em',
    userSelect: 'none',
  }}>
    {children}
  </span>
);

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.06, delayChildren: 0.08 },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.3, ease: 'easeOut' } },
};

export const StartPage: React.FC = () => {
  useLocale();
  const floatingIconsEnabled = Boolean(
    useSettingsStore((s) => s.settings['workbench.startPage.floatingIcons']),
  );
  const lastTapRef = React.useRef<number>(0);

  const openUntitledFile = React.useCallback(() => {
    commands.executeCommand('workbench.action.files.newUntitledFile');
  }, []);

  const handleSurfaceDoubleClick = React.useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement)?.closest('button')) return;
      openUntitledFile();
    },
    [openUntitledFile],
  );

  const handleSurfaceTouchEnd = React.useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement)?.closest('button')) return;
      const now = Date.now();
      if (now - lastTapRef.current < 320 && now - lastTapRef.current > 0) {
        lastTapRef.current = 0;
        e.preventDefault();
        openUntitledFile();
      } else {
        lastTapRef.current = now;
      }
    },
    [openUntitledFile],
  );

  const shortcuts: ShortcutItem[] = [
    {
      id: 'template',
      label: t('Create a template'),
      icon: 'new-folder',
      keys: [],
      onClick: () => commands.executeCommand('templates.open'),
    },
    {
      id: 'palette',
      label: t('Open Command Palette'),
      icon: 'terminal-cmd',
      keys: ['Ctrl', 'Shift', 'P'],
      onClick: () => commands.executeCommand('workbench.action.showCommands'),
    },
    {
      id: 'folder',
      label: t('Open Folder'),
      icon: 'folder-opened',
      keys: ['Ctrl+K', 'Ctrl+O'],
      onClick: () => commands.executeCommand('workbench.action.files.openFolder'),
    },
    {
      id: 'terminal',
      label: t('Open Terminal'),
      icon: 'terminal',
      keys: ['Ctrl', '`'],
      onClick: () => commands.executeCommand('termis.open.terminal'),
    },
    {
      id: 'settings',
      label: t('Open Settings'),
      icon: 'settings',
      keys: ['Ctrl', ','],
      onClick: () => commands.executeCommand('workbench.action.openSettings'),
    },
  ];

  return (
    <div
      onDoubleClick={handleSurfaceDoubleClick}
      onTouchEnd={handleSurfaceTouchEnd}
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        width: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
        padding: '0 20px',
        gap: '28px',
        userSelect: 'none',
        pointerEvents: 'auto',
      }}
    >
      {/* Faded Logo */}
      <motion.div
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.45, ease: 'easeOut' }}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          pointerEvents: 'none',
        }}
      >
        <img
          src="/mono.png"
          alt="MS Code"
          draggable={false}
          style={{
            display: 'block',
            width: '220px',
            height: '220px',
            objectFit: 'contain',
            opacity: 0.1,
            filter: 'var(--ms-logo-filter, grayscale(1))',
            pointerEvents: 'none',
          }}
        />
      </motion.div>

      {/* Shortcuts: static list by default, floating gravity icons when enabled in Settings */}
      {floatingIconsEnabled ? (
        <FloatingStartIcons items={shortcuts} />
      ) : (
        <motion.div
          variants={containerVariants}
          initial="hidden"
          animate="visible"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
            width: '100%',
            maxWidth: '340px',
            pointerEvents: 'auto',
          }}
        >
          {shortcuts.map((item) => (
            <motion.button
              key={item.id}
              variants={itemVariants}
              onClick={item.onClick}
              whileHover={{ x: 2 }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                padding: '0 10px',
                minHeight: '44px',
                height: '44px',
                borderRadius: '6px',
                width: '100%',
                textAlign: 'left',
                color: 'var(--ms-text-faded)',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                <Icon name={item.icon as any} size={16} />
                <span
                  style={{
                    fontSize: '13px',
                    color: 'var(--ms-text-main)',
                    fontFamily: 'var(--ms-font-ui, sans-serif)',
                    opacity: 0.85,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {item.label}
                </span>
              </span>

              {/* Right-aligned shortcut keys */}
              {item.keys.length > 0 && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                  {item.keys.map((k, i) => (
                    <React.Fragment key={i}>
                      <Key>{k}</Key>
                      {i < item.keys.length - 1 && (
                        <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)', opacity: 0.45, margin: '0 1px' }}>+</span>
                      )}
                    </React.Fragment>
                  ))}
                </span>
              )}
            </motion.button>
          ))}
        </motion.div>
      )}
    </div>
  );
};