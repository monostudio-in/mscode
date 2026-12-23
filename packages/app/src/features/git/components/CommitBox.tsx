// src/features/git/components/CommitBox.tsx

import React, { useRef, useEffect, useState, useCallback } from 'react';
import { createPortal }     from 'react-dom';
import { Icon }             from '@/ui/components/Icon/IconRegistry';
import { Button }           from '@/ui/components/Button/Button';
import { useGitStore }      from '../store/gitStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { usePaletteStore }  from '@/store/paletteStore';
import { useCommitMessageProviderStore } from '../api/commitMessageProviders';
import { getCommitMessageHistory } from '../ui/scm/commitMessageHistory';
import { getCwd }           from '../store/_helpers';
import { GitIdentityLine }  from './GitIdentityLine';
import { t, useLocale } from '@/core/l10n';
import { getZoomedClientRect, getZoomedViewportSize } from '@/core/display/dpiScale';

export const CommitBox: React.FC = () => {
  useLocale();
  const {
    commitMessage, setCommitMessage,
    stagedFiles, unstagedFiles, mergeChanges, sequencer, forcePushNeeded,
    isLoading, hasUpstream, commitFlags, busyActions,
    commit, commitAmend, commitAndPush, commitAndSync,
    generateCommitMessage, setCommitOptionsOpen, setCommitEditorOpen,
    publishBranch, isGitRepo, branches, pull, push, pushForce, sequencerContinue,
  } = useGitStore();
  const isCommitting = Boolean(busyActions['commit']);
  const isPublishing = Boolean(busyActions['publish']);
  const isContinuing = Boolean(busyActions['continue']);

  const hasProvider = useCommitMessageProviderStore(s => s.providers.length > 0);
  const settings = useSettingsStore(s => s.settings);
  const allowForcePush = Boolean(settings['git.allowForcePush']);
  const showCommitOptions = settings['git.showCommitOptions'] ?? true;
  const hasActiveFlags = Boolean(
    commitFlags.signoff ||
    commitFlags.amend ||
    commitFlags.noVerify ||
    commitFlags.allowEmpty ||
    commitFlags.verbose ||
    (commitFlags.coAuthors && commitFlags.coAuthors.length > 0),
  );

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top?: number; bottom?: number; right: number }>({ right: 8 });
  const historyIdxRef = useRef<number>(-1);
  const historyDraftRef = useRef<string>('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const splitWrapperRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const isSequencerActive = Boolean(sequencer?.kind);
  const hasConflicts = mergeChanges.length > 0;
  const isClean = stagedFiles.length === 0 && unstagedFiles.length === 0 && mergeChanges.length === 0;
  
  // Get current branch sync status
  const currentBranch = branches.find(b => b.isCurrent);
  const ahead  = currentBranch?.ahead || 0;
  const behind = currentBranch?.behind || 0;

  // ── Settings: Input Validation ──
  const validationType = settings['git.inputValidation'] ?? 'warn'; // 'always' | 'warn' | 'off'
  const maxLength = settings['git.inputValidationLength'] ?? 72;
  const currentLength = commitMessage.length;
  const isOverLimit = currentLength > maxLength;
  const showValidation = validationType === 'always' || (validationType === 'warn' && isOverLimit);

  // Auto-resize textarea height
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = '32px';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 160)}px`;
    }
  }, [commitMessage]);

  const updateDropdownPosition = useCallback(() => {
    const wrapper = splitWrapperRef.current;
    if (!wrapper) return;
    const rect = getZoomedClientRect(wrapper);
    const viewport = getZoomedViewportSize();
    const estimatedHeight = 160;
    const spaceBelow = viewport.height - rect.bottom - 8;
    const right = Math.max(8, Math.min(viewport.width - rect.right, viewport.width - 158));

    if (spaceBelow < estimatedHeight && rect.top > estimatedHeight) {
      setMenuPos({
        bottom: Math.max(8, viewport.height - rect.top + 4),
        right,
      });
    } else {
      setMenuPos({
        top: Math.min(rect.bottom + 4, viewport.height - 40),
        right,
      });
    }
  }, []);

  // Click outside + reposition on scroll/resize while dropdown is open
  useEffect(() => {
    if (!dropdownOpen) return;
    updateDropdownPosition();

    const handleOutsideClick = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (
        (target && dropdownRef.current?.contains(target)) ||
        (target && splitWrapperRef.current?.contains(target))
      ) {
        return;
      }
      setDropdownOpen(false);
    };
    const handleReposition = () => updateDropdownPosition();

    document.addEventListener('click', handleOutsideClick);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('click', handleOutsideClick);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [dropdownOpen, updateDropdownPosition]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!isLoading) commit();
      return;
    }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const history = getCommitMessageHistory(getCwd() || '');
      if (history.length === 0) return;
      e.preventDefault();
      if (e.key === 'ArrowUp') {
        if (historyIdxRef.current === -1) historyDraftRef.current = commitMessage;
        const nextIdx = Math.min(historyIdxRef.current + 1, history.length - 1);
        historyIdxRef.current = nextIdx;
        setCommitMessage(history[nextIdx] || '');
      } else if (historyIdxRef.current >= 0) {
        const nextIdx = historyIdxRef.current - 1;
        historyIdxRef.current = nextIdx;
        setCommitMessage(nextIdx === -1 ? historyDraftRef.current : (history[nextIdx] || ''));
      }
    }
  };

  const openHistoryPicker = () => {
    const history = getCommitMessageHistory(getCwd() || '');
    if (history.length === 0) return;
    usePaletteStore.getState().openQuickPick(
      t('Select a previous commit message'),
      history.map((msg, idx) => ({
        id: `hist-${idx}`,
        label: msg.split('\n')[0] || msg,
        description: msg.includes('\n') ? t('multiline') : undefined,
        leftIcon: 'history',
        data: msg,
      })),
      (item) => {
        if (typeof item.data === 'string') {
          historyIdxRef.current = -1;
          setCommitMessage(item.data);
        }
      },
    );
  };

  const handleSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      if (behind > 0) await pull();
      if (ahead > 0)  await push();
    } finally {
      setIsSyncing(false);
    }
  };

  if (!isGitRepo) return null;

  return (
    <div style={{ padding: '8px 10px 8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
      
      {/* Textarea with Validation Counter */}
      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column' }}>
        <textarea
          ref={textareaRef}
          value={commitMessage}
          onChange={e => {
            historyIdxRef.current = -1;
            setCommitMessage(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          placeholder={t('Message (Ctrl+Enter to commit)')}
          rows={1}
          style={{
            ...textareaStyle,
            borderColor: isOverLimit && validationType !== 'off' ? 'var(--ms-error)' : 'var(--ms-border-dark)'
          }}
          onFocus={e  => { e.target.style.borderColor = isOverLimit && validationType !== 'off' ? 'var(--ms-error)' : 'var(--ms-accent)'; }}
          onBlur={e   => { e.target.style.borderColor = isOverLimit && validationType !== 'off' ? 'var(--ms-error)' : 'var(--ms-border-dark)'; }}
        />
        
        {showValidation && (
          <span style={{
            position: 'absolute', bottom: '6px', right: '10px',
            fontSize: '10px', fontWeight: 600,
            color: isOverLimit ? 'var(--ms-error)' : 'var(--ms-text-faded)',
            pointerEvents: 'none', opacity: 0.8
          }}>
            {currentLength}/{maxLength}
          </span>
        )}
      </div>

      {showCommitOptions && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px', marginTop: '-2px' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <GitIdentityLine />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
            {hasProvider && (
              <button
                type="button"
                title={t('Generate Commit Message')}
                disabled={isLoading}
                onClick={() => void generateCommitMessage()}
                style={toolbarIconBtnStyle}
              >
                <Icon name="sparkle" size={14} />
              </button>
            )}
            <button
              type="button"
              title={t('Commit Message History (Alt+Up/Down)')}
              onClick={openHistoryPicker}
              style={toolbarIconBtnStyle}
            >
              <Icon name="history" size={14} />
            </button>
            <button
              type="button"
              title={t('Open Commit Editor')}
              onClick={() => setCommitEditorOpen(true)}
              style={toolbarIconBtnStyle}
            >
              <Icon name="screen-full" size={14} />
            </button>
            <button
              type="button"
              title={t('Commit Options')}
              onClick={() => setCommitOptionsOpen(true)}
              style={{
                ...toolbarIconBtnStyle,
                color: hasActiveFlags ? 'var(--ms-accent, #007acc)' : 'var(--ms-text-faded)',
              }}
            >
              <Icon name="settings-gear" size={14} />
            </button>
          </div>
        </div>
      )}

      {forcePushNeeded && !isSequencerActive && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '5px 8px',
            borderRadius: '2px',
            fontSize: '11px',
            background: 'rgba(226, 192, 141, 0.12)',
            color: 'var(--ms-warning, #e2c08d)',
            border: '1px solid rgba(226, 192, 141, 0.35)',
          }}
        >
          <Icon name="warning" size={12} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1, minWidth: 0 }}>{t('Remote diverged — pull first')}</span>
          {allowForcePush && (
            <span
              style={{ cursor: 'pointer', fontWeight: 600, textDecoration: 'underline', flexShrink: 0 }}
              onClick={() => void pushForce()}
            >
              {t('Force')}
            </span>
          )}
        </div>
      )}

      {isSequencerActive ? (
        <Button
          fullWidth
          variant="type1"
          icon={<Icon name="check" size={13} />}
          loading={isContinuing}
          onClick={() => void sequencerContinue()}
          disabled={isLoading || hasConflicts}
          title={hasConflicts ? t('Resolve all conflicts before continuing') : undefined}
        >
          {hasConflicts ? t('Resolve {0} Conflict(s)', mergeChanges.length) : t('Continue')}
        </Button>
      ) : isClean ? (
        // ── Clean State: Publish or Sync ──
        !hasUpstream ? (
          <Button fullWidth variant="type2" icon={<Icon name="cloud-upload" size={13}/>} loading={isPublishing} onClick={publishBranch} disabled={isLoading}>
            {t('Publish Branch')}
          </Button>
        ) : (ahead > 0 || behind > 0) ? (
          <Button fullWidth variant="type2" icon={<Icon name="sync" size={13}/>} loading={isSyncing} onClick={() => void handleSync()} disabled={isLoading}>
            {t('Sync Changes')}{behind > 0 ? ` ↓ ${behind}` : ''}{ahead > 0 ? ` ↑ ${ahead}` : ''}
          </Button>
        ) : null // Fully Synced: Show nothing! (VS Code behavior)
      ) : (
        // ── Dirty State: Commit Split Button ──
        <div ref={splitWrapperRef} style={{ position: 'relative' }}>
          <Button
            fullWidth
            variant="type2"
            loading={isCommitting}
            disabled={isLoading}
            splits={[
              { 
                label: stagedFiles.length > 0 ? t('Commit ({0})', stagedFiles.length) : t('Commit'), 
                // Wrapped in arrow function to block MouseEvent
                onClick: () => commit() 
              },
              { 
                icon: <Icon name="chevron-down" size={12}/>, 
                onClick: (e) => {
                  e.stopPropagation();
                  if (!dropdownOpen) updateDropdownPosition();
                  setDropdownOpen(prev => !prev);
                },
                style: { padding: '6px 4px' }
              }
            ]}
            splitRatios={[6, 1]} 
          />

          {/* Dropdown Menu Overlay rendered in portal so short sidebar containers never clip it */}
          {dropdownOpen && createPortal(
            <div
              ref={dropdownRef}
              onClick={e => e.stopPropagation()}
              style={{
                ...dropdownOverlayStyle,
                top: menuPos.top,
                bottom: menuPos.bottom,
                right: menuPos.right,
              }}
            >
              {[
                // Wrapped all in arrow functions to block MouseEvent from mapping
                { label: t('Commit'),           onClick: () => commit() },
                { label: t('Commit (Amend)'),   onClick: () => commitAmend() },
                { label: t('Commit & Push'),    onClick: () => commitAndPush() },
                { label: t('Commit & Sync'),    onClick: () => commitAndSync() },
              ].map((opt, i) => (
                <button
                  key={i}
                  style={dropdownItemStyle}
                  onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--ms-menu-hover-bg)'; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                  onClick={() => { setDropdownOpen(false); opt.onClick(); }}
                >
                  {opt.label}
                </button>
              ))}
            </div>,
            document.body
          )}
        </div>
      )}
    </div>
  );
};

// ─── Styles ──────────────────────────────────────────────────────────────────

const textareaStyle: React.CSSProperties = {
  width: '100%', resize: 'none', height: '32px', minHeight: '32px', maxHeight: '160px',
  overflowY: 'auto', background: 'var(--ms-bg-main)', border: '1px solid var(--ms-border-dark)',
  color: 'var(--ms-text-bright)', fontSize: '12px', fontFamily: 'inherit',
  padding: '6px 28px 6px 8px', outline: 'none', borderRadius: '2px', lineHeight: 1.5,
  boxSizing: 'border-box', transition: 'border-color 0.15s',
};

const dropdownOverlayStyle: React.CSSProperties = {
  position: 'fixed',
  background: 'var(--ms-bg-main)', border: '1px solid var(--ms-border-dark)',
  borderRadius: '4px', boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
  zIndex: 100020, minWidth: '150px', display: 'flex', flexDirection: 'column', padding: '4px'
};

const dropdownItemStyle: React.CSSProperties = {
  background: 'transparent', color: 'var(--ms-text-main)', border: 'none', outline: 'none',
  padding: '6px 10px', fontSize: '12px', textAlign: 'left', cursor: 'pointer', borderRadius: '2px',
  transition: 'background 0.1s'
};

const toolbarIconBtnStyle: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  outline: 'none',
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '3px 5px',
  borderRadius: '3px',
  color: 'var(--ms-text-faded)',
};