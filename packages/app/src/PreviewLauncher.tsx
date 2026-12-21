import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

import { recordBootMark } from './core/diagnostics/bootTrace';

type PreviewMode = 'chooser' | 'editor' | 'website' | 'splash';

const LazyApp = lazy(() =>
  import('./App.tsx').then((mod) => {
    recordBootMark('app-chunk-loaded');
    return mod;
  }),
);

const LazyStartingAnimation = lazy(() =>
  import('./starting-animation').then((mod) => ({ default: mod.StartingAnimation })),
);

function readInitialMode(): PreviewMode {
  if (Capacitor.isNativePlatform()) {
    return 'editor';
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    if (mode === 'editor' || mode === 'website' || mode === 'splash') {
      return mode;
    }
  } catch {
    // ignore URL parse error
  }
  return 'chooser';
}

function updateUrlMode(next: PreviewMode) {
  try {
    const url = new URL(window.location.href);
    if (next === 'chooser') {
      url.searchParams.delete('mode');
    } else {
      url.searchParams.set('mode', next);
    }
    window.history.pushState({ mode: next }, '', url.toString());
  } catch {
    // ignore history error
  }
}

export const PreviewLauncher: React.FC = () => {
  const isNative = Capacitor.isNativePlatform();
  const [mode, setMode] = useState<PreviewMode>(readInitialMode);
  const [editorSwitcherCollapsed, setEditorSwitcherCollapsed] = useState(false);

  useEffect(() => {
    if (isNative) return;
    if (mode !== 'editor') {
      try {
        localStorage.removeItem('mscode.bootPendingCount');
      } catch {
        // ignore storage access issues
      }
      const staticSplash = document.getElementById('ms-boot-splash');
      if (staticSplash) staticSplash.remove();
    }
  }, [isNative, mode]);

  useEffect(() => {
    if (isNative) return;
    const onPopState = () => {
      setMode(readInitialMode());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isNative]);

  const [splashReplayKey, setSplashReplayKey] = useState(0);

  const selectMode = (next: PreviewMode) => {
    setMode(next);
    updateUrlMode(next);
  };

  if (!isNative && mode === 'splash') {
    return (
      <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <Suspense
          fallback={<div aria-hidden="true" style={{ flex: 1, background: '#1e1e1e' }} />}
        >
          <LazyStartingAnimation
            variant="startup"
            theme="auto"
            appReady={false}
            progress={62}
            loadingLabel="Loading components..."
            keepOpen
            replayKey={splashReplayKey}
            onCloseFullscreen={() => selectMode('chooser')}
          />
        </Suspense>
        <div
          style={{
            position: 'fixed',
            bottom: '22px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 2147483001,
            display: 'flex',
            gap: '8px',
          }}
        >
          <button
            type="button"
            onClick={() => setSplashReplayKey((k) => k + 1)}
            style={{
              background: '#20a6ef',
              border: 'none',
              color: '#ffffff',
              padding: '8px 14px',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            Replay Splash
          </button>
          <button
            type="button"
            onClick={() => selectMode('editor')}
            style={{
              background: 'rgba(255,255,255,0.1)',
              border: '1px solid rgba(255,255,255,0.2)',
              color: '#f4f4f5',
              padding: '8px 14px',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            Open Editor →
          </button>
        </div>
      </div>
    );
  }

  if (isNative || mode === 'editor') {
    return (
      <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <Suspense
          fallback={
            <div
              aria-hidden="true"
              style={{
                flex: 1,
                background: 'var(--ms-bg-main, #1e1e1e)',
              }}
            />
          }
        >
          <LazyApp />
        </Suspense>

        {!isNative && (
          <div
            style={{
              position: 'fixed',
              right: '14px',
              bottom: '34px',
              zIndex: 99999,
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: editorSwitcherCollapsed ? '4px 8px' : '5px 8px',
              background: 'rgba(17, 19, 25, 0.92)',
              backdropFilter: 'blur(10px)',
              border: '1px solid rgba(99, 102, 241, 0.45)',
              borderRadius: '8px',
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
              color: '#f4f4f5',
              fontSize: '12px',
              fontFamily: 'system-ui, -apple-system, sans-serif',
            }}
          >
            {editorSwitcherCollapsed ? (
              <button
                type="button"
                onClick={() => setEditorSwitcherCollapsed(false)}
                title="Show Preview Switcher"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#a5b4fc',
                  cursor: 'pointer',
                  padding: '2px 4px',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                Website
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => selectMode('website')}
                  style={{
                    background: '#6366f1',
                    border: 'none',
                    color: '#ffffff',
                    cursor: 'pointer',
                    padding: '4px 10px',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontWeight: 600,
                  }}
                >
                  Open Website
                </button>
                <button
                  type="button"
                  onClick={() => selectMode('chooser')}
                  style={{
                    background: 'rgba(255,255,255,0.08)',
                    border: '1px solid rgba(255,255,255,0.14)',
                    color: '#e4e4e7',
                    cursor: 'pointer',
                    padding: '4px 8px',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                >
                  Menu
                </button>
                <button
                  type="button"
                  onClick={() => setEditorSwitcherCollapsed(true)}
                  aria-label="Minimize switcher"
                  title="Minimize"
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#a1a1aa',
                    cursor: 'pointer',
                    padding: '2px 5px',
                    fontSize: '13px',
                  }}
                >
                  ×
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  if (mode === 'website') {
    return (
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          background: '#0c0d10',
        }}
      >
        <header
          style={{
            height: '42px',
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 14px',
            background: '#111319',
            borderBottom: '1px solid #242834',
            color: '#f4f4f5',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            fontSize: '13px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <img src="/mono.png" alt="Mono Studio" style={{ width: '20px', height: '20px', borderRadius: '4px' }} />
            <strong style={{ fontWeight: 600 }}>Mono Studio Docs &amp; SDK Website</strong>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => selectMode('chooser')}
              style={{
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid #2e3342',
                color: '#e4e4e7',
                padding: '5px 10px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: 500,
              }}
            >
              Preview Menu
            </button>
            <button
              type="button"
              onClick={() => selectMode('editor')}
              style={{
                background: '#6366f1',
                border: 'none',
                color: '#ffffff',
                padding: '5px 12px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: 600,
              }}
            >
              Open Editor
            </button>
          </div>
        </header>
        <iframe
          src="/website/"
          title="Mono Studio Website"
          style={{
            flex: 1,
            width: '100%',
            height: '100%',
            border: 'none',
            background: '#090a0d',
          }}
        />
      </div>
    );
  }

  return (
    <main
      style={{
        flex: 1,
        minHeight: 0,
        overflowY: 'auto',
        background:
          'radial-gradient(circle at 20% 10%, rgba(99, 102, 241, 0.14), transparent 45%), radial-gradient(circle at 80% 85%, rgba(16, 185, 129, 0.1), transparent 45%), #090a0d',
        color: '#f4f4f5',
        fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        userSelect: 'auto',
      }}
    >
      <div style={{ width: '100%', maxWidth: '820px' }}>
        <div style={{ textAlign: 'center', marginBottom: '28px' }}>
          <img
            src="/mono.png"
            alt="Mono Studio Logo"
            style={{
              width: '56px',
              height: '56px',
              borderRadius: '14px',
              marginBottom: '14px',
              boxShadow: '0 10px 30px rgba(99, 102, 241, 0.28)',
            }}
          />
          <h1
            style={{
              margin: '0 0 8px',
              fontSize: 'clamp(1.65rem, 3.5vw, 2.35rem)',
              fontWeight: 800,
              letterSpacing: '-0.025em',
              color: '#ffffff',
            }}
          >
            Mono Studio Workspace Preview
          </h1>
          <p
            style={{
              margin: '0 auto',
              maxWidth: '540px',
              fontSize: '0.96rem',
              lineHeight: 1.55,
              color: '#a1a1aa',
            }}
          >
            Choose whether to launch the interactive Mono Studio IDE workbench or open the SDK, Docs, and Extension Store website.
          </p>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: '18px',
          }}
        >
          <button
            type="button"
            onClick={() => selectMode('editor')}
            style={{
              textAlign: 'left',
              padding: '24px',
              borderRadius: '14px',
              background: '#111319',
              border: '1px solid #272b38',
              color: '#f4f4f5',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '16px',
              transition: 'transform 140ms ease, border-color 140ms ease',
            }}
          >
            <div>
              <div
                style={{
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '12px',
                  color: '#818cf8',
                  marginBottom: '8px',
                }}
              >
                01 / IDE WORKBENCH
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '8px', color: '#ffffff' }}>
                Open Editor
              </div>
              <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55, color: '#a1a1aa' }}>
                Launch Mono Studio with Mono Editor, File Explorer, Source Control, Extension Host, Termis Terminal, and Mono Browser.
              </p>
            </div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '10px 14px',
                borderRadius: '8px',
                background: '#6366f1',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: '0.9rem',
              }}
            >
              Launch Editor →
            </div>
          </button>

          <button
            type="button"
            onClick={() => selectMode('website')}
            style={{
              textAlign: 'left',
              padding: '24px',
              borderRadius: '14px',
              background: '#111319',
              border: '1px solid #272b38',
              color: '#f4f4f5',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '16px',
              transition: 'transform 140ms ease, border-color 140ms ease',
            }}
          >
            <div>
              <div
                style={{
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '12px',
                  color: '#34d399',
                  marginBottom: '8px',
                }}
              >
                02 / DOCS, SDK &amp; STORE
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '8px', color: '#ffffff' }}>
                Open Website
              </div>
              <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55, color: '#a1a1aa' }}>
                Explore Mono Studio guides, PHP/Python/Java/HTML/Prettier docs, step-by-step extension tutorials, `@mscode/api` reference, and the Store.
              </p>
            </div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '10px 14px',
                borderRadius: '8px',
                background: '#1e222d',
                border: '1px solid #353b4d',
                color: '#f4f4f5',
                fontWeight: 600,
                fontSize: '0.9rem',
              }}
            >
              Open Documentation Site →
            </div>
          </button>
        </div>

        <div style={{ textAlign: 'center', marginTop: '20px' }}>
          <button
            type="button"
            onClick={() => selectMode('splash')}
            style={{
              background: 'rgba(32, 165, 239, 0.12)',
              border: '1px solid rgba(36, 184, 255, 0.35)',
              color: '#7dd3fc',
              padding: '8px 14px',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '0.84rem',
              fontWeight: 600,
            }}
          >
            Preview Starting Animation →
          </button>
        </div>
      </div>
    </main>
  );
};

export default PreviewLauncher;
