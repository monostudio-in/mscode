// src/ui/components/ErrorBoundary/ErrorBoundary.tsx
import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { t } from '@/core/l10n';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string;
  showDetails: boolean;
}

function clearTransientDevtoolKeys(): void {
  try {
    const removeKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (/^suger/i.test(k) || /^eruda/i.test(k))) {
        removeKeys.push(k);
      }
    }
    for (const k of removeKeys) {
      localStorage.removeItem(k);
    }
  } catch {
    /* ignore storage errors */
  }
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    error: null,
    componentStack: '',
    showDetails: false,
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[AppErrorBoundary] Uncaught UI error:', error, info);
    this.setState({
      componentStack: info?.componentStack || '',
    });
  }

  private handleRestartSafeMode = () => {
    try {
      localStorage.setItem('mscode.safeMode', '1');
      localStorage.removeItem('mscode.bootPendingCount');
      clearTransientDevtoolKeys();
    } catch {
      /* ignore */
    }
    window.location.reload();
  };

  private handleReloadNormally = () => {
    try {
      localStorage.removeItem('mscode.safeMode');
      localStorage.removeItem('mscode.bootPendingCount');
    } catch {
      /* ignore */
    }
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const msg = this.state.error?.message || t('An unexpected interface error occurred.');

    return (
      <div
        role="alert"
        style={{
          minHeight: 'calc(100dvh / var(--ms-dpi-scale, 1))',
          width: '100%',
          boxSizing: 'border-box',
          background: 'var(--ms-bg-main, #1e1e1e)',
          color: 'var(--ms-text-main, #d4d4d4)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px',
          fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '460px',
            background: 'var(--ms-bg-side, #252526)',
            border: '1px solid var(--ms-border-dark, #3c3c3c)',
            borderRadius: '10px',
            padding: '20px',
            boxShadow: '0 12px 32px rgba(0, 0, 0, 0.45)',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                background: 'rgba(241, 76, 76, 0.16)',
                color: '#f48771',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: '16px',
                flexShrink: 0,
              }}
            >
              !
            </span>
            <div>
              <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--ms-text-bright, #ffffff)' }}>
                {t('Recovery Mode')}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--ms-text-faded, #9da1a6)' }}>
                {t('A view encountered an unexpected error.')}
              </div>
            </div>
          </div>

          <div
            style={{
              fontSize: '12.5px',
              lineHeight: 1.5,
              padding: '10px 12px',
              borderRadius: '6px',
              background: 'rgba(78, 201, 176, 0.1)',
              border: '1px solid rgba(78, 201, 176, 0.25)',
              color: 'var(--ms-text-main, #d4d4d4)',
            }}
          >
            {t('Your settings, keybindings, project files, and unsaved edits remain safely preserved.')}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <button
              type="button"
              onClick={this.handleRestartSafeMode}
              style={{
                flex: '1 1 180px',
                padding: '9px 14px',
                borderRadius: '6px',
                border: 'none',
                background: 'var(--ms-accent, #007acc)',
                color: '#ffffff',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {t('Open in Safe Mode')}
            </button>
            <button
              type="button"
              onClick={this.handleReloadNormally}
              style={{
                flex: '1 1 140px',
                padding: '9px 14px',
                borderRadius: '6px',
                border: '1px solid var(--ms-border-dark, #3c3c3c)',
                background: 'transparent',
                color: 'var(--ms-text-main, #d4d4d4)',
                fontSize: '13px',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {t('Reload Normally')}
            </button>
          </div>

          <div>
            <button
              type="button"
              onClick={() => this.setState((s) => ({ showDetails: !s.showDetails }))}
              style={{
                background: 'transparent',
                border: 'none',
                padding: 0,
                color: 'var(--ms-text-faded, #9da1a6)',
                fontSize: '12px',
                cursor: 'pointer',
                textDecoration: 'underline',
              }}
            >
              {this.state.showDetails ? t('Hide error details') : t('Show error details')}
            </button>
            {this.state.showDetails && (
              <pre
                style={{
                  marginTop: '8px',
                  marginBottom: 0,
                  padding: '10px',
                  borderRadius: '6px',
                  background: 'rgba(0, 0, 0, 0.35)',
                  color: '#f48771',
                  fontSize: '11px',
                  lineHeight: 1.4,
                  maxHeight: '160px',
                  overflow: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  userSelect: 'text',
                }}
              >
                {msg}
                {this.state.componentStack ? `\n${this.state.componentStack}` : ''}
              </pre>
            )}
          </div>
        </div>
      </div>
    );
  }
}

interface PanelErrorBoundaryProps {
  children: ReactNode;
  title?: string;
  inline?: boolean;
  onClose?: () => void;
}

interface PanelErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  retryCount: number;
}

export class PanelErrorBoundary extends Component<PanelErrorBoundaryProps, PanelErrorBoundaryState> {
  state: PanelErrorBoundaryState = {
    hasError: false,
    error: null,
    retryCount: 0,
  };

  static getDerivedStateFromError(error: Error): Partial<PanelErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[PanelErrorBoundary:${this.props.title || 'panel'}]`, error, info);
  }

  private handleRetry = () => {
    this.setState((s) => ({
      hasError: false,
      error: null,
      retryCount: s.retryCount + 1,
    }));
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return (
        <React.Fragment key={this.state.retryCount}>
          {this.props.children}
        </React.Fragment>
      );
    }

    const { title, inline = false, onClose } = this.props;
    const message = this.state.error?.message || t('Failed to render component.');

    if (inline) {
      return (
        <div
          role="alert"
          style={{
            margin: '6px 12px',
            padding: '8px 12px',
            borderRadius: '6px',
            background: 'rgba(241, 76, 76, 0.08)',
            border: '1px solid rgba(241, 76, 76, 0.3)',
            color: 'var(--ms-text-main, #d4d4d4)',
            fontSize: '12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {title ? `${title}: ` : ''}{message}
          </span>
          <button
            type="button"
            onClick={this.handleRetry}
            style={{
              padding: '3px 8px',
              borderRadius: '4px',
              border: '1px solid var(--ms-border-dark, #3c3c3c)',
              background: 'transparent',
              color: 'var(--ms-text-main, #d4d4d4)',
              fontSize: '11px',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            {t('Retry')}
          </button>
        </div>
      );
    }

    return (
      <div
        role="alert"
        style={{
          height: '100%',
          width: '100%',
          boxSizing: 'border-box',
          padding: '24px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          gap: '10px',
          color: 'var(--ms-text-main, #d4d4d4)',
        }}
      >
        <div style={{ fontSize: '14px', fontWeight: 600, color: '#f48771' }}>
          {title ? t('{0} failed to render', title) : t('Panel failed to render')}
        </div>
        <div
          style={{
            fontSize: '12px',
            color: 'var(--ms-text-faded, #9da1a6)',
            maxWidth: '340px',
            wordBreak: 'break-word',
          }}
        >
          {message}
        </div>
        <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
          <button
            type="button"
            onClick={this.handleRetry}
            style={{
              padding: '6px 12px',
              borderRadius: '5px',
              border: 'none',
              background: 'var(--ms-accent, #007acc)',
              color: '#ffffff',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {t('Retry')}
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '6px 12px',
                borderRadius: '5px',
                border: '1px solid var(--ms-border-dark, #3c3c3c)',
                background: 'transparent',
                color: 'var(--ms-text-main, #d4d4d4)',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              {t('Close Tab')}
            </button>
          )}
        </div>
      </div>
    );
  }
}
