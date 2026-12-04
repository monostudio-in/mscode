// src/features/git/components/CommitBox.tsx

import React, { useRef, useEffect, useState, useCallback } from 'react';
import { createPortal }     from 'react-dom';
import { Icon }             from '@/ui/components/Icon/IconRegistry';
import { Button }           from '@/ui/components/Button/Button';
import { useGitStore }      from '../store/gitStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { t, useLocale } from '@/core/l10n';

export const CommitBox: React.FC = () => {
  useLocale();
  const {
    commitMessage, setCommitMessage,
    stagedFiles, unstagedFiles, isLoading, hasUpstream,
    commit, commitAmend, commitAndPush, commitAndSync,
    publishBranch, isGitRepo, branches, pull, push
  } = useGitStore();

  const settings = useSettingsStore(s => s.settings);

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top?: number; bottom?: number; right: number }>({ right: 8 });
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const splitWrapperRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const isClean = stagedFiles.length === 0 && unstagedFiles.length === 0;
  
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
    const rect = wrapper.getBoundingClientRect();
    const estimatedHeight = 160;
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const right = Math.max(8, Math.min(window.innerWidth - rect.right, window.innerWidth - 158));

    if (spaceBelow < estimatedHeight && rect.top > estimatedHeight) {
      setMenuPos({
        bottom: Math.max(8, window.innerHeight - rect.top + 4),
        right,
      });
    } else {
      setMenuPos({
        top: Math.min(rect.bottom + 4, window.innerHeight - 40),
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
    }
  };

  const handleSync = async () => {
    if (behind > 0) await pull();
    if (ahead > 0)  await push();
  };

  if (!isGitRepo) return null;

  return (
    <div style={{ padding: '8px 10px 8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
      
      {/* Textarea with Validation Counter */}
      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column' }}>
        <textarea
          ref={textareaRef}
          value={commitMessage}
          onChange={e => setCommitMessage(e.target.value)}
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

      {isClean ? (
        // ── Clean State: Publish or Sync ──
        !hasUpstream ? (
          <Button fullWidth variant="type2" icon={<Icon name="cloud-upload" size={13}/>} onClick={publishBranch} disabled={isLoading}>
            {t('Publish Branch')}
          </Button>
        ) : (ahead > 0 || behind > 0) ? (
          <Button fullWidth variant="type2" icon={<Icon name="sync" size={13}/>} onClick={handleSync} disabled={isLoading}>
            {t('Sync Changes')}{behind > 0 ? ` ↓ ${behind}` : ''}{ahead > 0 ? ` ↑ ${ahead}` : ''}
          </Button>
        ) : null // Fully Synced: Show nothing! (VS Code behavior)
      ) : (
        // ── Dirty State: Commit Split Button ──
        <div ref={splitWrapperRef} style={{ position: 'relative' }}>
          <Button
            fullWidth
            variant="type2"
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