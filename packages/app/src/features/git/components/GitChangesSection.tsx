// src/features/git/components/GitChangesSection.tsx
//
// Content-only component — sidebarRegistry owns the "CHANGES" header + actions.
// This file renders: CommitBox → Staged subsection → Unstaged subsection
// Changed paths are shown as a collapsible folder tree (VS Code SCM style).

import React, { useMemo } from 'react';
import { Collapsible }          from '@/ui/components/Collapsible/Collapsible';
import { Button }               from '@/ui/components/Button/Button';
import { Icon }                 from '@/ui/components/Icon/IconRegistry';
import { FileIcon }             from '@/ui/components/FileIcon/DefaultIconTheme';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore }     from '@/features/settings/store/settingsStore';
import { useMenuStore }         from '@/store/menuStore';
import { useGitStore, GIT_STATUS_META } from '../store/gitStore';
import { CommitBox }            from './CommitBox';
import { ChangedFileItem }      from './ChangedFileItem';
import { SequencerBanner }      from '../ui/scm/SequencerBanner';
import { MergeChangesSection }  from '../ui/scm/MergeChangesSection';
import { WebMockScenarioBar }   from '../dev/WebMockScenarioBar';
import { openFileRowContextMenu } from '../ui/scm/fileRowMenu';
import { openDiffTab }          from '../ui/diff/openDiffTab';
import { GitBackend }           from '../core/GitBackend';
import { getCwd }               from '../store/_helpers';
import type { GitChangedFile }  from '../store/gitStore';
import { t, useLocale }         from '@/core/l10n';
import {
  buildChangeTree,
  collectFilePaths,
  collectFolderPaths,
  collectAllFolderPaths,
  type ChangeTreeNode,
} from './changeTree';
import {
  resolveExplorerMetrics,
  type ExplorerMetrics,
} from '@/features/explorer/components/FileTree/constant/constants';
// Reuse explorer tree row styles so SCM Changes matches the FileTree theme
import '@/features/explorer/components/FileTree/FileTree.css';

// ─── Collapse / expand context menu (long-press or right-click on headers) ───

const folderExpandKey = (isStaged: boolean, path: string) =>
  `${isStaged ? 'staged' : 'unstaged'}:${path}`;

type CollapseTarget =
  | { kind: 'section'; section: 'staged' | 'unstaged'; onDiscardAll?: () => void }
  | { kind: 'folder'; isStaged: boolean; path: string; node: ChangeTreeNode };

function openCollapseContextMenu(e: React.MouseEvent, target: CollapseTarget) {
  e.preventDefault();
  e.stopPropagation();

  const store = useGitStore.getState();
  const stagedTree = buildChangeTree(store.stagedFiles, getCwd() || '');
  const unstagedTree = buildChangeTree(store.unstagedFiles, getCwd() || '');
  const allFolderPaths = [
    ...collectAllFolderPaths(stagedTree).map(p => folderExpandKey(true, p)),
    ...collectAllFolderPaths(unstagedTree).map(p => folderExpandKey(false, p)),
  ];

  const collapseThis = () => {
    if (target.kind === 'section') {
      if (target.section === 'staged') store.setStagedSectionExpanded(false);
      else store.setUnstagedSectionExpanded(false);
    } else {
      store.setChangeFolderExpanded(folderExpandKey(target.isStaged, target.path), false);
    }
  };
  const expandThis = () => {
    if (target.kind === 'section') {
      if (target.section === 'staged') store.setStagedSectionExpanded(true);
      else store.setUnstagedSectionExpanded(true);
    } else {
      store.setChangeFolderExpanded(folderExpandKey(target.isStaged, target.path), true);
    }
  };
  const collapseChildren = () => {
    if (target.kind === 'section') {
      const isStaged = target.section === 'staged';
      const roots = isStaged ? stagedTree : unstagedTree;
      store.setExpandedChangeFolders(
        collectAllFolderPaths(roots).map(p => folderExpandKey(isStaged, p)),
        false,
      );
    } else {
      const kids = collectFolderPaths(target.node)
        .filter(p => p !== target.path)
        .map(p => folderExpandKey(target.isStaged, p));
      store.setExpandedChangeFolders(kids, false);
    }
  };
  const expandChildren = () => {
    if (target.kind === 'section') {
      const isStaged = target.section === 'staged';
      const roots = isStaged ? stagedTree : unstagedTree;
      store.setExpandedChangeFolders(
        collectAllFolderPaths(roots).map(p => folderExpandKey(isStaged, p)),
        true,
      );
    } else {
      const kids = collectFolderPaths(target.node)
        .filter(p => p !== target.path)
        .map(p => folderExpandKey(target.isStaged, p));
      store.setExpandedChangeFolders(kids, true);
    }
  };
  const collapseAll = () => {
    store.setStagedSectionExpanded(false);
    store.setUnstagedSectionExpanded(false);
    store.replaceExpandedChangeFolders({});
  };
  const expandAll = () => {
    store.setStagedSectionExpanded(true);
    store.setUnstagedSectionExpanded(true);
    const map: Record<string, true> = {};
    for (const p of allFolderPaths) map[p] = true;
    store.replaceExpandedChangeFolders(map);
  };

  const sectionItems: import('@/store/menuStore').MenuItem[] = [];
  if (target.kind === 'section' && target.section === 'unstaged') {
    sectionItems.push(
      {
        id: 'git-stage-all',
        label: t('Stage All Changes'),
        icon: 'add',
        onClick: () => store.stageAll(),
      },
      {
        id: 'git-stage-all-tracked',
        label: t('Stage All Tracked'),
        icon: 'add',
        onClick: () => void store.stageAllTracked(),
      },
      {
        id: 'git-stage-all-untracked',
        label: t('Stage All Untracked'),
        icon: 'add',
        onClick: () => void store.stageAllUntracked(),
      },
      ...(target.onDiscardAll
        ? [{
            id: 'git-discard-all',
            label: t('Discard All Changes'),
            icon: 'discard',
            onClick: target.onDiscardAll,
          }]
        : []),
      { id: 'sep-actions', type: 'separator' },
    );
  } else if (target.kind === 'section' && target.section === 'staged') {
    sectionItems.push(
      {
        id: 'git-unstage-all',
        label: t('Unstage All Changes'),
        icon: 'remove',
        onClick: () => store.unstageAll(),
      },
      { id: 'sep-actions', type: 'separator' },
    );
  }

  const nextViewMode = store.viewMode === 'list' ? 'tree' : 'list';
  useMenuStore.getState().openMenuDirect(e.clientX, e.clientY, [
    ...sectionItems,
    {
      id: 'toggle-view-mode',
      label: nextViewMode === 'list' ? t('View as List') : t('View as Tree'),
      icon: nextViewMode === 'list' ? 'list-flat' : 'list-tree',
      onClick: () => store.setViewMode(nextViewMode),
    },
    { id: 'sep-view-mode', type: 'separator' },
    {
      id: 'collapse',
      label: t('Collapse'),
      icon: 'chevron-right',
      children: [
        { id: 'collapse-this', label: t('Collapse This'), onClick: collapseThis },
        { id: 'collapse-children', label: t('Collapse Children'), onClick: collapseChildren },
        { id: 'collapse-all', label: t('Collapse All'), onClick: collapseAll },
      ],
    },
    {
      id: 'expand',
      label: t('Expand'),
      icon: 'chevron-down',
      children: [
        { id: 'expand-this', label: t('Expand This'), onClick: expandThis },
        { id: 'expand-children', label: t('Expand Children'), onClick: expandChildren },
        { id: 'expand-all', label: t('Expand All'), onClick: expandAll },
      ],
    },
  ], 'top-left');
}

type IconMode = 'sameAsExplorer' | 'show' | 'hide';

function resolveIconVisibility(
  mode: IconMode | undefined,
  explorerDefault: boolean,
): boolean {
  if (mode === 'show') return true;
  if (mode === 'hide') return false;
  return explorerDefault; // sameAsExplorer / undefined
}

// ─── VS Code–style diff open (files only) ─────────────────────────────────────

export const openGitDiff = async (file: GitChangedFile, isStaged: boolean) => {
  const cwd = getCwd();
  if (!cwd) return;

  // Directories must never open a file diff — readFile fails on dirs
  if (file.isDirectory || file.path.endsWith('/')) {
    useNotificationStore.getState().addNotification({
      type: 'info', title: t('Git'), source: t('Git'),
      message: t('Expand the folder to open individual file diffs.'),
    });
    return;
  }

  try {
    const originalContent = await GitBackend.getFileContent(
      cwd,
      isStaged ? 'HEAD' : 'INDEX',
      file.path,
    );
    const modifiedContent = isStaged
      ? await GitBackend.getFileContent(cwd, 'INDEX', file.path)
      : null;

    openDiffTab({
      id:       `diff-${isStaged ? 'staged' : 'unstaged'}-${file.path}`,
      title:    isStaged ? t('{0} (Index)', file.name) : t('{0} (Working Tree)', file.name),
      filePath: file.path,
      originalContent,
      modifiedContent,
      readOnly: isStaged,
      gitDiffContext: {
        cwd,
        filePath: file.path,
        isStaged,
      },
    });
  } catch (e: any) {
    console.error('[openGitDiff]', e);
    useNotificationStore.getState().addNotification({
      type: 'error', title: t('Git Diff'), source: t('Git'),
      message: e?.message ?? t('Could not open diff'),
    });
  }
};

// ─── Tree row — mirrors explorer FileTree TreeNode (Collapsible + ms-file-item) ─

const TreeNodeRow: React.FC<{
  node: ChangeTreeNode;
  depth: number;
  isStaged: boolean;
  showFileIcon: boolean;
  showFolderIcon: boolean;
  metrics: ExplorerMetrics;
  actionIcon: string;
  actionTitle: string;
  onAction: (path: string) => void;
  action2Icon?: string;
  action2Title?: string;
  onAction2?: (path: string) => void;
}> = ({
  node, depth, isStaged,
  showFileIcon, showFolderIcon, metrics,
  actionIcon, actionTitle, onAction,
  action2Icon, action2Title, onAction2,
}) => {
  useLocale();
  const expandedChangeFolders = useGitStore(s => s.expandedChangeFolders);
  const setChangeFolderExpanded = useGitStore(s => s.setChangeFolderExpanded);
  const selectedPaths = useGitStore(s => s.selectedPaths);
  const toggleSelectedPath = useGitStore(s => s.toggleSelectedPath);
  const folderKey = folderExpandKey(isStaged, node.path);
  const expanded = Boolean(expandedChangeFolders[folderKey]);
  const multiSelectActive = selectedPaths.length > 0;

  if (node.isDirectory) {
    const childFiles = collectFilePaths(node);
    const meta = node.status ? GIT_STATUS_META[node.status] : null;
    const folderActionTitle =
      actionTitle === 'Unstage' ? t('Unstage Folder')
      : actionTitle === 'Stage' ? t('Stage Folder')
      : t(actionTitle);
    const folderAction2Title =
      action2Title === 'Discard Changes' ? t('Discard Folder Changes')
      : action2Title ? t(action2Title) : undefined;

    return (
      <Collapsible
        expanded={expanded}
        onToggle={() => setChangeFolderExpanded(folderKey, !expanded)}
        hideIcon={showFolderIcon}
        headerClassName="ms-git-folder-header"
        headerStyle={{
          padding: `${metrics.rowPaddingY}px 0`,
          minHeight: `${metrics.rowHeight}px`,
        }}
        titleStyle={showFolderIcon ? { paddingLeft: '4px' } : undefined}
        showGuideLine={true}
        onHeaderContextMenu={e => openCollapseContextMenu(e, { kind: 'folder', isStaged, path: node.path, node })}
        title={
          <div
            style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: `${metrics.fontSize}px`, width: '100%' }}
          >
            {showFolderIcon && (
              <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
                <FileIcon name={node.name} isDir={true} isOpen={expanded} scale={metrics.folderScale} />
              </div>
            )}
            <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {node.name}
            </span>
            <span style={{ fontSize: 10, color: 'var(--ms-text-faded)', flexShrink: 0 }}>
              {childFiles.length}
            </span>
            <div
              className="git-item-actions"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                flexShrink: 0,
              }}
              onClick={e => e.stopPropagation()}
            >
              {action2Icon && onAction2 && (
                <span
                  className="git-file-action"
                  title={folderAction2Title}
                  onClick={() => childFiles.forEach(p => onAction2(p))}
                  style={{ display: 'flex', alignItems: 'center', padding: 3, color: 'var(--ms-text-faded)', borderRadius: 3 }}
                >
                  <Icon name={action2Icon as any} size={16} />
                </span>
              )}
              <span
                className="git-file-action"
                title={folderActionTitle}
                onClick={() => childFiles.forEach(p => onAction(p))}
                style={{ display: 'flex', alignItems: 'center', padding: 3, color: 'var(--ms-text-faded)', borderRadius: 3 }}
              >
                <Icon name={actionIcon as any} size={16} />
              </span>
            </div>
            {meta && (
              <span
                title={t(meta.label)}
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: meta.color,
                  minWidth: 12,
                  textAlign: 'right',
                  flexShrink: 0,
                  paddingRight: 4,
                }}
              >
                {meta.badge}
              </span>
            )}
          </div>
        }
      >
        {(node.children || []).map(child => (
          <TreeNodeRow
            key={child.path}
            node={child}
            depth={depth + 1}
            isStaged={isStaged}
            showFileIcon={showFileIcon}
            showFolderIcon={showFolderIcon}
            metrics={metrics}
            actionIcon={actionIcon}
            actionTitle={actionTitle}
            onAction={onAction}
            action2Icon={action2Icon}
            action2Title={action2Title}
            onAction2={onAction2}
          />
        ))}
      </Collapsible>
    );
  }

  if (!node.file) return null;
  return (
    <ChangedFileItem
      file={node.file}
      depth={depth}
      showFileIcon={showFileIcon}
      multiSelectActive={multiSelectActive}
      selected={selectedPaths.includes(node.file.path)}
      onToggleSelect={toggleSelectedPath}
      onOpenMenu={(x, y, f) => openFileRowContextMenu(x, y, f, isStaged)}
      actionIcon={actionIcon}
      actionTitle={actionTitle}
      onAction={onAction}
      action2Icon={action2Icon}
      action2Title={action2Title}
      onAction2={onAction2}
      onClick={() => openGitDiff(node.file!, isStaged)}
    />
  );
};

const ChangeTreeList: React.FC<{
  files: GitChangedFile[];
  isStaged: boolean;
  actionIcon: string;
  actionTitle: string;
  onAction: (path: string) => void;
  action2Icon?: string;
  action2Title?: string;
  onAction2?: (path: string) => void;
}> = ({ files, isStaged, actionIcon, actionTitle, onAction, action2Icon, action2Title, onAction2 }) => {
  const cwd = getCwd() || '';
  const viewMode = useGitStore(s => s.viewMode);
  const selectedPaths = useGitStore(s => s.selectedPaths);
  const toggleSelectedPath = useGitStore(s => s.toggleSelectedPath);
  const tree = useMemo(() => buildChangeTree(files, cwd), [files, cwd]);
  const settings = useSettingsStore(s => s.settings);
  const metrics = useMemo(() => resolveExplorerMetrics(settings), [settings]);
  const multiSelectActive = selectedPaths.length > 0;

  const showFileIcon = resolveIconVisibility(
    settings['git.changes.showFileIcons'] as IconMode | undefined,
    settings['workbench.explorer.showFileIcons'] ?? true,
  );
  const showFolderIcon = resolveIconVisibility(
    settings['git.changes.showFolderIcons'] as IconMode | undefined,
    settings['workbench.explorer.showFolderIcons'] ?? true,
  );

  return (
    <div
      className="ms-file-tree-container ms-git-changes-tree"
      style={{
        position: 'relative',
        width: viewMode === 'list' ? '100%' : 'max-content',
        minWidth: '100%',
        padding: 0,
        '--ms-explorer-font-size': `${metrics.fontSize}px`,
        '--ms-explorer-padding-y': `${metrics.rowPaddingY}px`,
        '--ms-explorer-row-height': `${metrics.rowHeight}px`,
        '--ms-explorer-indent-margin': `${metrics.indentMargin}px`,
        '--ms-explorer-indent-pad': `${metrics.indentPadding}px`,
      } as React.CSSProperties}
    >
      {viewMode === 'list'
        ? files.map(file => (
            <ChangedFileItem
              key={`${isStaged ? 's' : 'u'}:${file.path}`}
              file={file}
              depth={0}
              showFileIcon={showFileIcon}
              multiSelectActive={multiSelectActive}
              selected={selectedPaths.includes(file.path)}
              onToggleSelect={toggleSelectedPath}
              onOpenMenu={(x, y, f) => openFileRowContextMenu(x, y, f, isStaged)}
              actionIcon={actionIcon}
              actionTitle={actionTitle}
              onAction={onAction}
              action2Icon={action2Icon}
              action2Title={action2Title}
              onAction2={onAction2}
              onClick={() => openGitDiff(file, isStaged)}
            />
          ))
        : tree.map(node => (
            <TreeNodeRow
              key={node.path}
              node={node}
              depth={0}
              isStaged={isStaged}
              showFileIcon={showFileIcon}
              showFolderIcon={showFolderIcon}
              metrics={metrics}
              actionIcon={actionIcon}
              actionTitle={actionTitle}
              onAction={onAction}
              action2Icon={action2Icon}
              action2Title={action2Title}
              onAction2={onAction2}
            />
          ))}
    </div>
  );
};

// ─── Staged subsection ────────────────────────────────────────────────────────

const StagedSection: React.FC = () => {
  useLocale();
  const stagedFiles = useGitStore(s => s.stagedFiles);
  const unstageFile = useGitStore(s => s.unstageFile);
  const unstageAll = useGitStore(s => s.unstageAll);
  const expanded = useGitStore(s => s.stagedSectionExpanded);
  const setExpanded = useGitStore(s => s.setStagedSectionExpanded);
  if (stagedFiles.length === 0) return null;

  return (
    <Collapsible
      headerClassName="ms-git-subsection-header"
      title={
        <span style={{ fontSize: '12px', fontWeight: 600 }}>
          {t('Staged Changes')}&nbsp;
          <span style={{
            background: 'var(--ms-bg-surface, var(--ms-icon-hover-bg))', borderRadius: '10px',
            padding: '0 6px', fontSize: '10px', color: 'var(--ms-text-faded)',
          }}>
            {stagedFiles.length}
          </span>
        </span>
      }
      expanded={expanded}
      onToggle={() => setExpanded(!expanded)}
      showGuideLine={true}
      onHeaderContextMenu={e => openCollapseContextMenu(e, { kind: 'section', section: 'staged' })}
      rightActions={
        <div className="git-subsection-actions">
          <span
            className="git-subsection-action-btn ms-sidebar-action-btn"
            onClick={e => { e.stopPropagation(); unstageAll(); }}
            title={t('Unstage All')}
          >
            <Icon name="remove" size={18} />
          </span>
        </div>
      }
    >
      <ChangeTreeList
        files={stagedFiles}
        isStaged={true}
        actionIcon="remove"
        actionTitle="Unstage"
        onAction={unstageFile}
      />
    </Collapsible>
  );
};

// ─── Unstaged subsection ──────────────────────────────────────────────────────

const UnstagedSection: React.FC = () => {
  useLocale();
  const unstagedFiles = useGitStore(s => s.unstagedFiles);
  const stageFile = useGitStore(s => s.stageFile);
  const stageAll = useGitStore(s => s.stageAll);
  const discardFile = useGitStore(s => s.discardFile);
  const expanded = useGitStore(s => s.unstagedSectionExpanded);
  const setExpanded = useGitStore(s => s.setUnstagedSectionExpanded);
  if (unstagedFiles.length === 0) return null;

  const handleDiscardAll = () => {
    const notif = useNotificationStore.getState();
    let nid = '';
    nid = notif.addNotification({
      type: 'confirmation', title: t('Discard All Changes'), source: t('Git'),
      message: t('Discard ALL unstaged changes? This cannot be undone.'),
      actions: [
        {
          label: t('Discard All'), variant: 'type1',
          customStyle: { backgroundColor: '#d32f2f', color: '#fff', borderColor: '#d32f2f' },
          onClick: async () => {
            notif.removeNotification(nid);
            unstagedFiles.forEach(f => {
              if (!f.isDirectory) discardFile(f.path);
            });
          },
        },
        { label: t('Cancel'), onClick: () => notif.removeNotification(nid) },
      ],
    });
  };

  return (
    <Collapsible
      headerClassName="ms-git-subsection-header"
      title={
        <span style={{ fontSize: '12px', fontWeight: 600 }}>
          {t('Changes')}&nbsp;
          <span style={{
            background: 'var(--ms-bg-surface, var(--ms-icon-hover-bg))', borderRadius: '10px',
            padding: '0 6px', fontSize: '10px', color: 'var(--ms-text-faded)',
          }}>
            {unstagedFiles.length}
          </span>
        </span>
      }
      expanded={expanded}
      onToggle={() => setExpanded(!expanded)}
      showGuideLine={true}
      onHeaderContextMenu={e => openCollapseContextMenu(e, { kind: 'section', section: 'unstaged', onDiscardAll: handleDiscardAll })}
      rightActions={
        <div className="git-subsection-actions">
          <span
            className="git-subsection-action-btn ms-sidebar-action-btn"
            onClick={e => { e.stopPropagation(); handleDiscardAll(); }}
            title={t('Discard All')}
          >
            <Icon name="discard" size={18} />
          </span>
          <span
            className="git-subsection-action-btn ms-sidebar-action-btn"
            onClick={e => { e.stopPropagation(); stageAll(); }}
            title={t('Stage All')}
          >
            <Icon name="add" size={18} />
          </span>
        </div>
      }
    >
      <ChangeTreeList
        files={unstagedFiles}
        isStaged={false}
        actionIcon="add"
        actionTitle="Stage"
        onAction={stageFile}
        action2Icon="discard"
        action2Title="Discard Changes"
        onAction2={discardFile}
      />
    </Collapsible>
  );
};

// ─── Multi-select batch action bar ───────────────────────────────────────────

const BatchSelectionBar: React.FC = () => {
  useLocale();
  const selectedPaths = useGitStore(s => s.selectedPaths);
  const stagedFiles = useGitStore(s => s.stagedFiles);
  const unstagedFiles = useGitStore(s => s.unstagedFiles);
  const stageMany = useGitStore(s => s.stageMany);
  const unstageMany = useGitStore(s => s.unstageMany);
  const discardMany = useGitStore(s => s.discardMany);
  const clearSelection = useGitStore(s => s.clearSelection);

  if (selectedPaths.length === 0) return null;

  const stagedSet = new Set(stagedFiles.map(f => f.path));
  const unstagedSet = new Set(unstagedFiles.map(f => f.path));
  const canStage = selectedPaths.some(p => unstagedSet.has(p));
  const canUnstage = selectedPaths.some(p => stagedSet.has(p));

  const handleDiscardSelected = () => {
    const targets = selectedPaths.filter(p => unstagedSet.has(p));
    if (targets.length === 0) return;
    const notif = useNotificationStore.getState();
    let nid = '';
    nid = notif.addNotification({
      type: 'confirmation',
      title: t('Discard Selected Files'),
      source: t('Git'),
      message: t('Discard changes in {0} selected file(s)?', targets.length),
      actions: [
        {
          label: t('Discard'),
          variant: 'type1',
          customStyle: { backgroundColor: '#d32f2f', color: '#fff', borderColor: '#d32f2f' },
          onClick: () => {
            notif.removeNotification(nid);
            void discardMany(targets);
          },
        },
        { label: t('Cancel'), onClick: () => notif.removeNotification(nid) },
      ],
    });
  };

  return (
    <div
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 3,
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '4px',
        padding: '6px 8px',
        background: 'var(--ms-bg-side, var(--ms-bg-main))',
        borderBottom: '1px solid var(--ms-border-color, #333)',
      }}
    >
      <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--ms-text-bright)', marginRight: 'auto' }}>
        {t('{0} selected', selectedPaths.length)}
      </span>
      {canStage && (
        <Button
          variant="type2"
          onClick={() => void stageMany(selectedPaths.filter(p => unstagedSet.has(p)))}
          style={{ padding: '3px 7px', fontSize: '11px' }}
        >
          {t('Stage')}
        </Button>
      )}
      {canUnstage && (
        <Button
          variant="type2"
          onClick={() => void unstageMany(selectedPaths.filter(p => stagedSet.has(p)))}
          style={{ padding: '3px 7px', fontSize: '11px' }}
        >
          {t('Unstage')}
        </Button>
      )}
      {canStage && (
        <Button
          variant="danger"
          onClick={handleDiscardSelected}
          style={{ padding: '3px 7px', fontSize: '11px' }}
        >
          {t('Discard')}
        </Button>
      )}
      <span
        title={t('Clear Selection')}
        onClick={clearSelection}
        style={{ display: 'flex', alignItems: 'center', padding: '3px', cursor: 'pointer', color: 'var(--ms-text-faded)' }}
      >
        <Icon name="close" size={14} />
      </span>
    </div>
  );
};

// ─── Main export ──────────────────────────────────────────────────────────────
// CommitBox is OUTSIDE the scroll region so it never moves (H or V).
// File lists scroll in the lower pane only.

export const GitChangesSection: React.FC = () => (
  <div
    style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      minHeight: 0,
      overflow: 'hidden',
      // Prevent parent section from scrolling this whole block sideways
      width: '100%',
      maxWidth: '100%',
    }}
  >
    <div
      style={{
        flexShrink: 0,
        zIndex: 2,
        background: 'var(--ms-bg-side, var(--ms-bg-main, #1e1e1e))',
        boxShadow: '0 1px 0 var(--ms-border-color, #333)',
        width: '100%',
      }}
    >
      <WebMockScenarioBar />
      <SequencerBanner />
      <CommitBox />
    </div>
    <div
      style={{
        flex: 1,
        minHeight: 0,
        overflow: 'auto',
        // Tree can grow wider than the pane → horizontal scroll stays here
        width: '100%',
      }}
    >
      <BatchSelectionBar />
      <MergeChangesSection />
      <StagedSection />
      <UnstagedSection />
    </div>
  </div>
);
