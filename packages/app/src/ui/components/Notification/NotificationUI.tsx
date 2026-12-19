// src/ui/components/Notification/NotificationUI.tsx
import React, { useEffect, useRef, useCallback, useState, useLayoutEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { MAX_VISIBLE_TOASTS, useNotificationStore, type AppNotification } from '@/store/notificationStore';
import { useStatusBarStore } from '@/features/statusbar/store/statusBarStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Button } from '@/ui/components/Button/Button';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { fs } from '@/core/fileSystem';
import {
  resolveNotificationIcon,
  type ResolvedNotificationIcon,
} from './notificationIconResolver';
import './Notification.css';

const notifImageCache = new Map<string, string>();

const NotificationGlyph: React.FC<{
  notif: AppNotification;
  size?: number;
  surface: 'card' | 'rail';
  resolved?: ResolvedNotificationIcon;
}> = ({ notif, size = 16, surface, resolved: preResolved }) => {
  const resolved = preResolved ?? resolveNotificationIcon(notif);
  const [imgSrc, setImgSrc] = useState<string | null>(() => {
    if (!resolved.imageUrl) return null;
    if (resolved.imageUrl.startsWith('ms-storage://')) {
      return notifImageCache.get(resolved.imageUrl) ?? null;
    }
    return resolved.imageUrl;
  });
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    const url = resolved.imageUrl;
    if (!url) {
      setImgSrc(null);
      return;
    }
    if (!url.startsWith('ms-storage://')) {
      setImgSrc(url);
      return;
    }
    if (notifImageCache.has(url)) {
      setImgSrc(notifImageCache.get(url)!);
      return;
    }

    let active = true;
    fs.readFile(url)
      .then((content) => {
        if (!active) return;
        const dataUri = url.toLowerCase().endsWith('.svg')
          ? `data:image/svg+xml;utf8,${encodeURIComponent(content)}`
          : content.startsWith('data:')
            ? content
            : `data:image/png;base64,${content}`;
        notifImageCache.set(url, dataUri);
        setImgSrc(dataUri);
      })
      .catch(() => {
        if (active) setImgFailed(true);
      });

    return () => {
      active = false;
    };
  }, [resolved.imageUrl]);

  if (imgSrc && !imgFailed) {
    const px = surface === 'rail' ? Math.max(size, 18) : size;
    return (
      <img
        src={imgSrc}
        alt=""
        referrerPolicy="no-referrer"
        draggable={false}
        onError={() => setImgFailed(true)}
        className={`ms-notif-glyph-img is-${surface}`}
        style={{ width: px, height: px }}
      />
    );
  }

  const iconColor =
    surface === 'rail' && resolved.kind === 'terminal'
      ? '#ffffff'
      : resolved.color;

  return (
    <Icon
      name={resolved.iconName}
      size={size}
      className={resolved.spin ? 'spin-animation' : undefined}
      color={iconColor}
    />
  );
};

/** Min distance (px) to commit a swipe-dismiss. */
const SWIPE_DISMISS_THRESHOLD = 64;
/** Velocity (px/ms) above which a flick dismisses even below distance threshold. */
const SWIPE_FLICK_VELOCITY = 0.38;

type NotificationCardProps = {
  notif: AppNotification;
  /** true = floating toast; false = notification center list */
  isToast?: boolean;
};

/**
 * Swipeable notification card.
 * - Toast (outside): swipe L/R → only dismissToast (stays in center)
 * - Center (inside): swipe L/R → removeNotification (gone for good)
 * Distance-based fade + release momentum (YouTube-popup style). Below threshold → spring back.
 */
const NotificationCard: React.FC<NotificationCardProps> = ({ notif, isToast }) => {
  const { toggleCollapse, dismissToast, removeNotification } = useNotificationStore();
  const hasDetails = !!notif.fullMessage || !!notif.actions?.length;

  const cardRef = useRef<HTMLDivElement>(null);
  const fullMsgRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const startX = useRef(0);
  const startY = useRef(0);
  const lastX = useRef(0);
  const lastT = useRef(0);
  const velocity = useRef(0);
  const dragging = useRef(false);
  const axisLocked = useRef<'x' | 'y' | null>(null);
  const offsetX = useRef(0);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    if (!notif.collapsed && notif.type === 'loading' && fullMsgRef.current) {
      fullMsgRef.current.scrollTop = fullMsgRef.current.scrollHeight;
    }
  }, [notif.fullMessage, notif.collapsed, notif.type]);

  const applyTransform = useCallback((x: number, withTransition: boolean) => {
    const el = cardRef.current;
    if (!el) return;
    const abs = Math.abs(x);
    // Fade more as it travels (YouTube-like)
    const opacity = Math.max(0.15, 1 - abs / 210);
    el.style.transition = withTransition
      ? 'transform 0.26s cubic-bezier(0.2, 0.9, 0.3, 1), opacity 0.26s ease'
      : 'none';
    el.style.transform = `translate3d(${x}px, 0, 0)`;
    el.style.opacity = String(opacity);
  }, []);

  const finishDismiss = useCallback((dir: number) => {
    const el = cardRef.current;
    if (!el) return;
    const fly = dir * Math.max(320, window.innerWidth || 400);
    el.style.transition = 'transform 0.2s cubic-bezier(0.4, 0, 1, 1), opacity 0.2s ease';
    el.style.transform = `translate3d(${fly}px, 0, 0)`;
    el.style.opacity = '0';
    const id = notif.id;
    window.setTimeout(() => {
      if (isToast) dismissToast(id);
      else removeNotification(id);
      // Reset style in case the same card node is reused (toast → still in center)
      if (el) {
        el.style.transition = 'none';
        el.style.transform = '';
        el.style.opacity = '';
      }
    }, 200);
  }, [notif.id, isToast, dismissToast, removeNotification]);

  const snapBack = useCallback(() => {
    applyTransform(0, true);
    offsetX.current = 0;
  }, [applyTransform]);

  const releaseCaptureSafe = (pointerId: number | null) => {
    if (pointerId === null) return;
    try {
      if (cardRef.current?.hasPointerCapture(pointerId)) {
        cardRef.current.releasePointerCapture(pointerId);
      }
    } catch { /* ignore */ }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Don't steal clicks from interactive buttons or close trigger
    if ((e.target as HTMLElement).closest('button, a, .ms-notif-close')) return;
    dragging.current = true;
    pointerIdRef.current = e.pointerId;
    axisLocked.current = null;
    startX.current = e.clientX;
    startY.current = e.clientY;
    lastX.current = e.clientX;
    lastT.current = e.timeStamp;
    velocity.current = 0;
    offsetX.current = 0;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging.current || pointerIdRef.current !== e.pointerId) return;
    const dx = e.clientX - startX.current;
    const dy = e.clientY - startY.current;

    if (!axisLocked.current) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      const horizontalIntent = isToast
        ? Math.abs(dx) >= Math.abs(dy)
        : Math.abs(dx) > Math.abs(dy) * 1.15;
      axisLocked.current = horizontalIntent ? 'x' : 'y';
      if (axisLocked.current === 'y') {
        dragging.current = false;
        pointerIdRef.current = null;
        return;
      }
      suppressClickRef.current = true;
      try {
        cardRef.current?.setPointerCapture(e.pointerId);
      } catch { /* ignore */ }
    }

    if (axisLocked.current !== 'x') return;
    e.preventDefault();

    const dt = Math.max(1, e.timeStamp - lastT.current);
    velocity.current = (e.clientX - lastX.current) / dt;
    lastX.current = e.clientX;
    lastT.current = e.timeStamp;

    offsetX.current = dx;
    applyTransform(dx, false);
  };

  const endSwipe = (e: React.PointerEvent, cancelled = false) => {
    if (!dragging.current || pointerIdRef.current !== e.pointerId) return;
    dragging.current = false;
    releaseCaptureSafe(pointerIdRef.current);
    pointerIdRef.current = null;

    if (axisLocked.current !== 'x') {
      axisLocked.current = null;
      if (offsetX.current !== 0) snapBack();
      return;
    }
    axisLocked.current = null;

    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 260);

    const x = offsetX.current;
    const v = velocity.current;
    const absX = Math.abs(x);
    const absV = Math.abs(v);
    const dir = x === 0 ? (v >= 0 ? 1 : -1) : x > 0 ? 1 : -1;

    // Momentum nudge: project a bit further in the flick direction
    const projected = absX + absV * 120;
    const shouldDismiss =
      (!cancelled && (absX >= SWIPE_DISMISS_THRESHOLD || absV >= SWIPE_FLICK_VELOCITY || projected >= SWIPE_DISMISS_THRESHOLD * 1.15)) ||
      (cancelled && absX >= SWIPE_DISMISS_THRESHOLD);

    if (shouldDismiss) {
      finishDismiss(dir);
    } else {
      snapBack();
    }
  };

  return (
    <div
      ref={cardRef}
      className={`ms-notif-card ${isToast ? 'is-toast' : ''}${notif.progress !== undefined ? ' has-progress' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endSwipe(e, false)}
      onPointerCancel={(e) => endSwipe(e, true)}
      style={{ touchAction: isToast ? 'none' : 'pan-y' }}
    >
      <div
        className="ms-notif-header ms-touch-item"
        onClick={() => {
          if (suppressClickRef.current) return;
          if (hasDetails) toggleCollapse(notif.id);
        }}
      >
        <div className="ms-notif-icon">
          <NotificationGlyph notif={notif} size={16} surface="card" />
        </div>
        <div className="ms-notif-title-area">
          <div className="ms-notif-title-wrapper">
            <span className="ms-notif-title">{notif.title}</span>
            {notif.count && notif.count > 1 && (
              <span className="ms-notif-badge">{notif.count}</span>
            )}
          </div>
          {notif.source && <div className="ms-notif-source">{notif.source}</div>}
        </div>
        <div className="ms-notif-controls">
          {hasDetails && (
            <span className="ms-notif-expand-toggle" title={notif.collapsed ? 'Show More' : 'Show Less'}>
              <span className="ms-notif-more-label">{notif.collapsed ? 'More' : 'Less'}</span>
              <Icon name={notif.collapsed ? 'chevron-down' : 'chevron-up'} size={14} className="ms-notif-expand-icon" />
            </span>
          )}
          <div 
            className="ms-notif-close" 
            onClick={(e) => { e.stopPropagation(); isToast ? dismissToast(notif.id) : removeNotification(notif.id); }}
          >
            <Icon name="close" size={14} />
          </div>
        </div>
      </div>

      {notif.message && (
        <div className="ms-notif-summary">{notif.message}</div>
      )}

      {notif.progress !== undefined && (
        <div className="ms-notif-progress-bar">
          <div
            className="ms-notif-progress-fill"
            style={{ width: `${Math.max(0, Math.min(100, notif.progress))}%` }}
          />
        </div>
      )}

      {!notif.collapsed && hasDetails && (
        <div className="ms-notif-details">
          {notif.fullMessage && <div ref={fullMsgRef} className="ms-notif-fullmsg">{notif.fullMessage}</div>}
          {notif.actions && notif.actions.length > 0 && (
            <div className="ms-notif-actions">
              {notif.actions.map((act, i) => (
                <Button 
                  key={i} 
                  variant={act.variant || 'type2'}
                  customStyle={act.customStyle}
                  onClick={(e) => { 
                    e.stopPropagation(); 
                    const prevSnapshot = notif;
                    act.onClick(); 
                    if (act.keepOpen !== true) {
                      const current = useNotificationStore
                        .getState()
                        .notifications.find((n) => n.id === prevSnapshot.id);
                      if (current === prevSnapshot) {
                        removeNotification(prevSnapshot.id);
                      }
                    }
                  }}
                >
                  {act.label}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const HOLD_MS = 30_000;

/** Floating toasts: one card, older ones collapse into a top icon rail (not used in the sidebar). */
const ToastStack: React.FC<{ toasts: AppNotification[] }> = ({ toasts }) => {
  const { pauseToast, rescheduleToast, rescheduleAllToasts } = useNotificationStore();
  const ordered = [...toasts].reverse();
  const newestId = toasts[0]?.id ?? null;
  const [focusedId, setFocusedId] = useState<string | null>(newestId);
  const prevNewest = useRef<string | null>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const [arrowLeft, setArrowLeft] = useState(0);

  useEffect(() => {
    if (!newestId) return;
    if (newestId !== prevNewest.current) {
      prevNewest.current = newestId;
      setFocusedId(newestId);
    }
  }, [newestId]);

  useEffect(() => {
    if (focusedId && ordered.some((n) => n.id === focusedId)) return;
    setFocusedId(ordered[ordered.length - 1]?.id ?? null);
  }, [ordered, focusedId]);

  const active = ordered.find((n) => n.id === focusedId) ?? ordered[ordered.length - 1];
  const showRail = ordered.length > 1;

  useLayoutEffect(() => {
    if (!showRail || !active) return;
    const rail = railRef.current;
    const btn = rail?.querySelector(`[data-toast-id="${active.id}"]`) as HTMLElement | null;
    if (!rail || !btn) return;
    setArrowLeft(btn.offsetLeft + btn.offsetWidth / 2);
  }, [showRail, active, ordered.map((n) => n.id).join('|')]);

  const keepAlive = (id: string) => {
    const still = useNotificationStore.getState().notifications.find((x) => x.id === id);
    if (still?.isToast) rescheduleToast(id, HOLD_MS);
  };

  return (
    <div className="ms-toast-stack">
      {showRail && (
        <div className="ms-toast-rail" ref={railRef}>
          <AnimatePresence initial={false}>
            {ordered.map((n) => {
              const resolved = resolveNotificationIcon(n);
              const on = n.id === active?.id;
              return (
                <motion.button
                  key={n.id}
                  type="button"
                  layout
                  data-toast-id={n.id}
                  className={`ms-toast-rail-btn is-${resolved.kind}${on ? ' is-active' : ''}`}
                  title={n.source ? `${n.title} (${n.source})` : n.title}
                  initial={{ opacity: 0, scale: 0.7, x: 10 }}
                  animate={{ opacity: 1, scale: 1, x: 0 }}
                  exit={{ opacity: 0, scale: 0.55, x: -16 }}
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  onClick={() => {
                    setFocusedId(n.id);
                    rescheduleAllToasts(HOLD_MS);
                  }}
                >
                  <NotificationGlyph notif={n} size={16} surface="rail" resolved={resolved} />
                  {!!n.count && n.count > 1 && <span className="ms-toast-rail-badge">{n.count}</span>}
                </motion.button>
              );
            })}
          </AnimatePresence>
          <div className="ms-toast-caret" style={{ left: arrowLeft }} />
        </div>
      )}
      {active && (
        <div
          className="ms-toast-card-slot"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button, .ms-notif-close')) return;
            pauseToast(active.id);
          }}
          onPointerUp={() => keepAlive(active.id)}
          onPointerCancel={() => keepAlive(active.id)}
        >
          <NotificationCard key={active.id} notif={active} isToast />
        </div>
      )}
    </div>
  );
};

export const NotificationUI: React.FC = () => {
  const { notifications, isCenterOpen, toggleCenter, clearAll } = useNotificationStore();
  const menuAnimation = useSettingsStore((s) => String(s.settings['workbench.contextMenu.animation'] ?? 'spring'));
  const menuEnterMs = useSettingsStore((s) => {
    const anim = String(s.settings['workbench.contextMenu.animation'] ?? 'spring');
    if (anim === 'none') return 0;
    const raw = Number(s.settings['workbench.contextMenu.animationDuration'] ?? 180);
    return Number.isFinite(raw) ? Math.max(60, Math.min(500, raw)) : 180;
  });
  const menuExitMs = menuAnimation === 'none' ? 0 : Math.round(menuEnterMs * 0.65);

  const [centerMounted, setCenterMounted] = useState(isCenterOpen);
  const [centerClosing, setCenterClosing] = useState(false);

  useEffect(() => {
    if (isCenterOpen) {
      setCenterMounted(true);
      setCenterClosing(false);
      return;
    }
    if (!centerMounted) return;
    if (menuExitMs <= 0) {
      setCenterMounted(false);
      setCenterClosing(false);
      return;
    }
    setCenterClosing(true);
    const timer = window.setTimeout(() => {
      setCenterMounted(false);
      setCenterClosing(false);
    }, menuExitMs);
    return () => window.clearTimeout(timer);
  }, [isCenterOpen, centerMounted, menuExitMs]);

  const activeToasts = notifications.filter(n => n.isToast).slice(0, MAX_VISIBLE_TOASTS);

  useEffect(() => {
    const unreadCount = notifications.filter(n => !n.read).length;
    const loadingCount = notifications.filter(n => n.type === 'loading').length;
    
    useStatusBarStore.getState().updateItem('notif-bell', {
      icon: loadingCount > 0 ? 'sync' : 'bell',
      spin: loadingCount > 0,
      label: unreadCount > 0 ? `${unreadCount}` : undefined,
      onClick: toggleCenter
    });
  }, [notifications, toggleCenter]);

  useEffect(() => {
    if (isCenterOpen) {
      const handlerId = 'notif-center-close-handler';
      
      useBackButtonStore.getState().push(handlerId, () => {
        toggleCenter(); 
        return true; 
      });

      return () => {
        useBackButtonStore.getState().remove(handlerId);
      };
    }
  }, [isCenterOpen, toggleCenter]);

  // Tap/click anywhere outside the panel closes it (the status-bar bell toggles by itself)
  useEffect(() => {
    if (!isCenterOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || t.closest('.ms-notif-center') || t.closest('.ms-statusbar-container') || t.closest('.ms-toast-container')) return;
      toggleCenter();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [isCenterOpen, toggleCenter]);

  return (
    <>
      <div className="ms-toast-container">
        {activeToasts.length > 0 && <ToastStack toasts={activeToasts} />}
      </div>

      {centerMounted && (
        <div
          className={`ms-notif-center open${centerClosing ? ' is-closing' : ''}`}
          data-menu-anim={menuAnimation}
        >
          <div className="ms-notif-center-header">
            <span>NOTIFICATIONS</span>
            <div style={{display: 'flex', gap: '10px'}}>
              <span className="clickable" onClick={clearAll} title="Clear All" style={{ display: 'flex' }}>
                <Icon name="clear-all" />
              </span>
              <span className="clickable" onClick={toggleCenter} title="Close" style={{ display: 'flex' }}>
                <Icon name="close" />
              </span>
            </div>
          </div>
          <div className="ms-notif-center-body">
            {notifications.length === 0 ? (
              <div className="ms-notif-empty">No new notifications</div>
            ) : (
              notifications.map(n => <NotificationCard key={n.id} notif={n} isToast={false} />)
            )}
          </div>
        </div>
      )}
    </>
  );
};
