// src/features/git/dev/WebMockScenarioBar.tsx
// Compact web-only demo scenario switcher so users can preview every SCM UI state
// (Dirty, Merge Conflict, Rebase Step 2/5, Clean) right in the browser without Android.

import React, { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useGitStore, GIT_STATUS_META } from '../store/gitStore';
import { useDecorationStore } from '@/features/explorer/store/decorationStore';
import {
  MOCK_CONFLICTS,
  MOCK_STAGED,
  MOCK_UNSTAGED,
} from './gitMockData';
import { t, useLocale } from '@/core/l10n';

type Scenario = 'dirty' | 'conflict' | 'rebase' | 'clean';

export const WebMockScenarioBar: React.FC = () => {
  useLocale();
  const [scenario, setScenario] = useState<Scenario>('dirty');
  const [collapsed, setCollapsed] = useState(false);

  // NEVER render on native Android/iOS
  if (Capacitor.isNativePlatform()) return null;

  const applyScenario = (next: Scenario) => {
    setScenario(next);
    const decorations: Record<string, { badge: string; color: string; tooltip: string; propagate: boolean }> = {};
    const addDeco = (files: typeof MOCK_UNSTAGED) => {
      for (const f of files) {
        const meta = GIT_STATUS_META[f.status];
        decorations[f.path] = { badge: meta.badge, color: meta.color, tooltip: meta.label, propagate: true };
      }
    };

    if (next === 'dirty') {
      addDeco([...MOCK_STAGED, ...MOCK_UNSTAGED]);
      useGitStore.setState({
        isGitRepo: true,
        stagedFiles: MOCK_STAGED,
        unstagedFiles: MOCK_UNSTAGED,
        mergeChanges: [],
        hasConflicts: false,
        isMerging: false,
        isRebasing: false,
        forcePushNeeded: false,
        sequencer: { kind: null, conflicts: 0 },
        selectedPaths: [],
      });
    } else if (next === 'conflict') {
      addDeco([...MOCK_CONFLICTS, ...MOCK_STAGED]);
      useGitStore.setState({
        isGitRepo: true,
        stagedFiles: MOCK_STAGED.slice(0, 1),
        unstagedFiles: MOCK_UNSTAGED.slice(0, 1),
        mergeChanges: MOCK_CONFLICTS,
        hasConflicts: true,
        isMerging: true,
        isRebasing: false,
        forcePushNeeded: false,
        sequencer: { kind: 'merge', headName: 'feat/git-plugin', onto: 'origin/main', conflicts: MOCK_CONFLICTS.length },
        selectedPaths: [],
      });
    } else if (next === 'rebase') {
      addDeco(MOCK_CONFLICTS.slice(0, 1));
      useGitStore.setState({
        isGitRepo: true,
        stagedFiles: [],
        unstagedFiles: [],
        mergeChanges: MOCK_CONFLICTS.slice(0, 1),
        hasConflicts: true,
        isMerging: false,
        isRebasing: true,
        forcePushNeeded: true,
        sequencer: {
          kind: 'rebase',
          headName: 'feat/git-plugin',
          onto: 'origin/main',
          step: 2,
          total: 5,
          conflicts: 1,
        },
        selectedPaths: [],
      });
    } else {
      useGitStore.setState({
        isGitRepo: true,
        stagedFiles: [],
        unstagedFiles: [],
        mergeChanges: [],
        hasConflicts: false,
        isMerging: false,
        isRebasing: false,
        forcePushNeeded: false,
        sequencer: { kind: null, conflicts: 0 },
        selectedPaths: [],
      });
    }
    useDecorationStore.getState().setDecorations(decorations);
  };

  if (collapsed) {
    return (
      <div style={{ padding: '2px 8px', display: 'flex', justifyContent: 'flex-end', borderBottom: '1px solid var(--ms-border-dark, #2a2a2a)' }}>
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          style={{
            background: 'transparent',
            border: 'none',
            color: 'var(--ms-text-faded)',
            fontSize: '10px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '3px',
            padding: '2px 4px',
          }}
        >
          <Icon name="beaker" size={11} />
          <span>{t('Demo')}</span>
        </button>
      </div>
    );
  }

  const items: Array<{ id: Scenario; label: string }> = [
    { id: 'dirty', label: t('Dirty') },
    { id: 'conflict', label: t('Conflict') },
    { id: 'rebase', label: t('Rebase') },
    { id: 'clean', label: t('Clean') },
  ];

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        padding: '4px 8px',
        borderBottom: '1px solid var(--ms-border-dark, #2d2d2d)',
        background: 'rgba(79, 193, 255, 0.06)',
        fontSize: '10px',
        flexWrap: 'wrap',
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: 'var(--ms-accent, #4fc1ff)', fontWeight: 600, marginRight: '2px' }}>
        <Icon name="beaker" size={11} />
        {t('Mock')}
      </span>
      {items.map((item) => {
        const active = scenario === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => applyScenario(item.id)}
            style={{
              padding: '2px 6px',
              borderRadius: '3px',
              border: active ? '1px solid var(--ms-accent, #4fc1ff)' : '1px solid var(--ms-border-dark, #3c3c3c)',
              background: active ? 'rgba(79, 193, 255, 0.18)' : 'transparent',
              color: active ? 'var(--ms-text-bright)' : 'var(--ms-text-faded)',
              fontSize: '10px',
              fontWeight: active ? 600 : 400,
              cursor: 'pointer',
            }}
          >
            {item.label}
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => setCollapsed(true)}
        title={t('Collapse Demo Bar')}
        style={{
          marginLeft: 'auto',
          background: 'transparent',
          border: 'none',
          color: 'var(--ms-text-faded)',
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          padding: '2px',
        }}
      >
        <Icon name="chevron-up" size={12} />
      </button>
    </div>
  );
};
