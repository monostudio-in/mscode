// src/ui/components/Modal/ExtensionModalHost.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import { Modal, type ModalPresentation } from './Modal';
import { Button } from '../Button/Button';
import { Icon, type IconName } from '../Icon/IconRegistry';
import {
  isValidModalMessageOrigin,
  loadSavedModalPresentation,
  saveModalPresentation,
  useExtensionModalStore,
  type ExtensionModalEntry,
} from '@/store/extensionModalStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useThemeStore } from '@/core/theme/store/themeStore';

const ExpandFullscreenSvg: React.FC = () => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <polyline points="15 3 21 3 21 9" />
    <polyline points="9 21 3 21 3 15" />
    <line x1="21" y1="3" x2="14" y2="10" />
    <line x1="3" y1="21" x2="10" y2="14" />
  </svg>
);

const CollapsePopupSvg: React.FC = () => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <polyline points="4 14 10 14 10 20" />
    <polyline points="20 10 14 10 14 4" />
    <line x1="14" y1="10" x2="21" y2="3" />
    <line x1="3" y1="21" x2="10" y2="14" />
  </svg>
);

const FooterActionIcon: React.FC<{ iconName?: string }> = ({ iconName }) => {
  if (!iconName) return null;
  if (iconName === 'debug-stop' || iconName === 'stop') {
    return (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (iconName === 'close') {
    return (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 6 6 18" />
        <path d="m6 6 12 12" />
      </svg>
    );
  }
  return <Icon name={iconName as IconName} size={15} />;
};

const THEME_TOKEN_MAP: Record<string, string> = {
  '--ms-bg': '--ms-bg-main',
  '--ms-surface': '--ms-bg-side',
  '--ms-surface-2': '--ms-bg-elevated',
  '--ms-border': '--ms-border-light',
  '--ms-fg': '--ms-text-main',
  '--ms-muted': '--ms-text-faded',
  '--ms-accent': '--ms-accent',
};

function readThemeVars(): Record<string, string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return {};
  const cs = window.getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  for (const [viewerVar, appVar] of Object.entries(THEME_TOKEN_MAP)) {
    const val = cs.getPropertyValue(appVar).trim();
    if (val) out[viewerVar] = val;
  }
  return out;
}

function buildIframeSrc(rawUrl: string, nonce: string): string {
  try {
    const u = new URL(rawUrl);
    u.searchParams.set('nonce', nonce);
    if (typeof window !== 'undefined' && window.location?.origin) {
      u.searchParams.set('hostOrigin', window.location.origin);
    }
    const themeVars = readThemeVars();
    for (const [k, v] of Object.entries(themeVars)) {
      const shortKey = k.replace(/^--ms-/, 'ms_');
      u.searchParams.set(shortKey, v);
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

const ExtensionModalItem: React.FC<{
  entry: ExtensionModalEntry;
  presentation: ModalPresentation;
  onTogglePresentation: () => void;
}> = ({ entry, presentation, onTogglePresentation }) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const closeModal = useExtensionModalStore((s) => s.closeModal);
  const emitMessage = useExtensionModalStore((s) => s.emitMessage);
  const emitFooterAction = useExtensionModalStore((s) => s.emitFooterAction);
  const setIframePostHandler = useExtensionModalStore((s) => s.setIframePostHandler);
  const activeThemeId = useThemeStore((s) => s.activeThemeId);

  const iframeSrc = useMemo(() => {
    if (!entry.options.url) return undefined;
    return buildIframeSrc(entry.options.url, entry.nonce);
  }, [entry.options.url, entry.nonce]);

  // Register host -> iframe origin-checked postMessage bridge
  useEffect(() => {
    setIframePostHandler(entry.id, (data: unknown) => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      const targetOrigin = entry.expectedOrigin || '*';
      const payload =
        data && typeof data === 'object' && !Array.isArray(data)
          ? { ...(data as Record<string, unknown>), __mscodeModalNonce: entry.nonce }
          : { data, __mscodeModalNonce: entry.nonce };
      try {
        win.postMessage(payload, targetOrigin);
      } catch {
        // iframe may be reloading or closed
      }
    });
    return () => {
      setIframePostHandler(entry.id, null);
    };
  }, [entry.id, entry.expectedOrigin, entry.nonce, setIframePostHandler]);

  // Forward live theme updates into the iframe
  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const vars = readThemeVars();
    try {
      win.postMessage(
        { type: 'theme', vars, __mscodeModalNonce: entry.nonce },
        entry.expectedOrigin || '*',
      );
    } catch {
      // ignore if iframe not yet ready
    }
  }, [activeThemeId, entry.expectedOrigin, entry.nonce]);

  // Listen to iframe -> host postMessage with strict source + origin + nonce validation
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!iframeRef.current?.contentWindow || ev.source !== iframeRef.current.contentWindow) {
        return;
      }
      const raw = ev.data;
      if (!raw || typeof raw !== 'object') return;
      const record = raw as Record<string, unknown>;
      if (
        !isValidModalMessageOrigin(
          ev.origin,
          entry.expectedOrigin,
          record.__mscodeModalNonce,
          entry.nonce,
        )
      ) {
        return;
      }
      const clean = { ...record };
      delete clean.__mscodeModalNonce;
      if (clean.type === 'haptic') {
        const rawStyle = clean.style;
        const style: NonNullable<Parameters<typeof haptic>[0]> =
          rawStyle === 'light' || rawStyle === 'medium' || rawStyle === 'selection'
            ? rawStyle
            : 'soft';
        haptic(style);
        return;
      }
      emitMessage(entry.id, clean);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [entry.id, entry.expectedOrigin, entry.nonce, emitMessage]);

  const footerActions = entry.options.footerActions;
  const footerNode =
    footerActions && footerActions.length > 0 ? (
      <>
        {footerActions.map((act) => {
          const btnVariant = act.variant === 'danger' ? 'danger' : 'ghost';
          const extraClass =
            act.variant === 'primary'
              ? 'ms-ext-modal-footer-btn ms-ext-modal-footer-btn--primary'
              : 'ms-ext-modal-footer-btn';
          return (
            <Button
              key={act.id}
              variant={btnVariant}
              className={extraClass}
              icon={<FooterActionIcon iconName={act.iconName} />}
              onClick={() => emitFooterAction(entry.id, act.id)}
            >
              <span>{act.label}</span>
            </Button>
          );
        })}
      </>
    ) : undefined;

  const isFullscreen = presentation === 'page';
  const headerActions = (
    <Button
      variant="ghost"
      iconOnly
      className="ms-modal-header-btn"
      onClick={onTogglePresentation}
      title={isFullscreen ? 'Switch to Popup Modal' : 'Switch to Full Screen'}
      aria-label={isFullscreen ? 'Switch to Popup Modal' : 'Switch to Full Screen'}
    >
      {isFullscreen ? <CollapsePopupSvg /> : <ExpandFullscreenSvg />}
    </Button>
  );

  const resolvedSize =
    entry.options.size && entry.options.size !== 'auto'
      ? entry.options.size
      : presentation === 'modal'
        ? 'large'
        : 'auto';

  return (
    <Modal
      isOpen={true}
      title={entry.options.title}
      iconName={entry.options.iconName}
      type={presentation}
      size={resolvedSize}
      closeOnBackdrop={entry.options.closeOnBackdrop ?? false}
      closeOnEscape={entry.options.closeOnEscape ?? true}
      bodyClassName="ms-modal-body--canvas"
      headerActions={headerActions}
      footerActions={footerNode}
      onClose={() => closeModal(entry.id, 'user')}
    >
      <div className="ms-ext-modal-frame-wrap">
        <iframe
          ref={iframeRef}
          className="ms-ext-modal-iframe"
          title={entry.options.title}
          src={iframeSrc}
          srcDoc={!iframeSrc ? entry.options.html : undefined}
          sandbox="allow-scripts allow-same-origin allow-forms allow-pointer-lock"
          referrerPolicy="no-referrer"
          onLoad={(ev) => {
            const win = ev.currentTarget.contentWindow;
            if (!win) return;
            try {
              win.postMessage(
                { type: 'theme', vars: readThemeVars(), __mscodeModalNonce: entry.nonce },
                entry.expectedOrigin || '*',
              );
            } catch {
              // ignore if iframe is already torn down
            }
          }}
        />
      </div>
    </Modal>
  );
};

/**
 * Mounted once in MainLayout. Renders active extension custom modals and connects
 * hardware Back button handling so Back always dismisses the topmost custom modal first.
 */
export const ExtensionModalHost: React.FC = () => {
  const modals = useExtensionModalStore((s) => s.modals);
  const closeTopmost = useExtensionModalStore((s) => s.closeTopmost);
  const [preferredMode, setPreferredMode] = useState<ModalPresentation>(loadSavedModalPresentation);
  const [perModalOverrides, setPerModalOverrides] = useState<Record<string, ModalPresentation>>({});

  const hasModals = modals.length > 0;

  useEffect(() => {
    const id = 'extension-custom-modal';
    if (hasModals) {
      useBackButtonStore.getState().push(id, () => {
        return closeTopmost('back');
      });
    } else {
      useBackButtonStore.getState().remove(id);
    }
    return () => {
      useBackButtonStore.getState().remove(id);
    };
  }, [hasModals, closeTopmost]);

  const handleTogglePresentation = useCallback((modalKey: string, current: ModalPresentation) => {
    const next: ModalPresentation = current === 'page' ? 'modal' : 'page';
    saveModalPresentation(next);
    setPreferredMode(next);
    setPerModalOverrides((prev) => ({ ...prev, [modalKey]: next }));
  }, []);

  if (!hasModals) return null;

  return (
    <>
      {modals.map((entry) => {
        const modalKey = `${entry.id}:${entry.nonce}`;
        const pref = entry.options.presentation ?? 'auto';
        const resolved: ModalPresentation =
          perModalOverrides[modalKey] ?? (pref === 'auto' ? preferredMode : pref);
        return (
          <ExtensionModalItem
            key={entry.id}
            entry={entry}
            presentation={resolved}
            onTogglePresentation={() => handleTogglePresentation(modalKey, resolved)}
          />
        );
      })}
    </>
  );
};
