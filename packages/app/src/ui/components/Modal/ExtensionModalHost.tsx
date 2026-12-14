// src/ui/components/Modal/ExtensionModalHost.tsx
import React, { useEffect, useMemo, useRef } from 'react';
import { Modal, type ModalPresentation } from './Modal';
import { Icon, type IconName } from '../Icon/IconRegistry';
import {
  isValidModalMessageOrigin,
  useExtensionModalStore,
  type ExtensionModalEntry,
} from '@/store/extensionModalStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { useThemeStore } from '@/core/theme/store/themeStore';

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
}> = ({ entry, presentation }) => {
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
          const variantClass =
            act.variant === 'danger'
              ? 'ms-ext-modal-btn ms-ext-modal-btn--danger'
              : act.variant === 'primary'
                ? 'ms-ext-modal-btn ms-ext-modal-btn--primary'
                : 'ms-ext-modal-btn';
          return (
            <button
              key={act.id}
              type="button"
              className={variantClass}
              onClick={() => emitFooterAction(entry.id, act.id)}
            >
              {act.iconName && <Icon name={act.iconName as IconName} size={15} />}
              <span>{act.label}</span>
            </button>
          );
        })}
      </>
    ) : undefined;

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
  const viewportSizeClass = useDeviceStore((s) => s.viewportSizeClass);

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

  if (!hasModals) return null;

  const isCompact =
    viewportSizeClass === 'compact' ||
    (typeof window !== 'undefined' && window.innerWidth < 600);

  return (
    <>
      {modals.map((entry) => {
        const pref = entry.options.presentation ?? 'auto';
        const resolved: ModalPresentation =
          pref === 'auto' ? (isCompact ? 'page' : 'modal') : pref;
        return (
          <ExtensionModalItem key={entry.id} entry={entry} presentation={resolved} />
        );
      })}
    </>
  );
};
