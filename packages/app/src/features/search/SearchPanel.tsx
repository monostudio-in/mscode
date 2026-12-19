// src/features/search/SearchPanel.tsx

import React, { useEffect } from 'react';
import { InputBox, InputAction } from '@/ui/components/InputBox/InputBox';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useSearchStore } from './store/searchStore';
import { useTabStore } from '@/store/tabStore';
import { useNavigationStore } from '@/store/navigationStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { Collapsible } from '@/ui/components/Collapsible/Collapsible';
import { SidebarHeader } from '@/ui/components/SidebarHeader/SidebarHeader';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { t, useLocale } from '@/core/l10n';
import './SearchPanel.css';

/**
 * Workbench sidebar component orchestrating multi-file project searches, global text substitutions, 
 * and regex pattern filtering constraints inside file indexing boundaries.
 */
export const SearchPanel: React.FC = () => {
  useLocale();
  const {
    searchQuery, setSearchQuery, replaceQuery, setReplaceQuery,
    includeQuery, setIncludeQuery, excludeQuery, setExcludeQuery,
    isReplaceOpen, setIsReplaceOpen, isDetailsOpen, toggleDetailsOpen,
    matchCase, wholeWord, useRegex, toggleOption,
    results, isSearching, executeSearch, executeReplace, dismissResult, toggleFileExpanded
  } = useSearchStore();

  const { addTab } = useTabStore();

  // Debounce search evaluations automatically when user configuration updates occur
  useEffect(() => {
    const delayDebounceFn = setTimeout(() => { executeSearch(); }, 400);
    return () => clearTimeout(delayDebounceFn);
  }, [searchQuery, matchCase, wholeWord, useRegex, includeQuery, excludeQuery, executeSearch]);

  const totalMatches = results.reduce((acc, file) => acc + file.matches.length, 0);
  const totalFiles = results.length;
  const showEmptyState = !isSearching && totalMatches === 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <SidebarHeader title="Search" />
      
      <div style={{ padding: '10px 15px 10px 5px', flexShrink: 0 }}>
        
        {/* Search & Replace Input Row Configuration Layout */}
        <div style={{ display: 'flex', alignItems: 'flex-start' }}>
          
          <div style={{ flex: 1 }}>
            {/* Main Full-Text Target Input Field */}
            <InputBox 
              placeholder={t('Search')} 
              value={searchQuery} 
              onChange={setSearchQuery} 
              leftIcon={
                <div onClick={() => setIsReplaceOpen(!isReplaceOpen)} style={{ cursor: 'pointer' }} title={t('Toggle Replace')}>
                  <Icon name={isReplaceOpen ? 'chevron-down' : 'chevron-right'} size={16} />
                </div>
              } 
              insideIcons={
                <>
                  <InputAction icon={<Icon name="case-sensitive" size={16} />} active={matchCase} title={t('Match Case')} onClick={() => toggleOption('matchCase')} />
                  <InputAction icon={<Icon name="whole-word" size={16} />} active={wholeWord} title={t('Match Whole Word')} onClick={() => toggleOption('wholeWord')} />
                  <InputAction icon={<Icon name="regex" size={16} />} active={useRegex} title={t('Use Regular Expression')} onClick={() => toggleOption('useRegex')} />
                </>
              }
            />
            
            {/* Replace Field Panel View Conditional Toggle */}
            {isReplaceOpen && (
              <div style={{ marginTop: '6px' }}>
                <InputBox 
                  placeholder={t('Replace')} 
                  value={replaceQuery} 
                  onChange={setReplaceQuery} 
                  leftIcon={<div style={{ width: '16px' }}/>} 
                  insideIcons={<InputAction icon={<Icon name="case-sensitive" size={16} />} title={t('Preserve Case')} />} 
                  outsideIcons={<InputAction icon={<Icon name="replace-all" size={16} />} title={t('Replace All')} onClick={() => console.log('Replace all everywhere')} />}
                />
              </div>
            )}
          </div>
          
          {/* Toggle Button for Supplementary Directory Filtering Bounds */}
          <div 
            onClick={toggleDetailsOpen}
            title={t('Toggle Search Details')}
            style={{ 
              padding: '4px', 
              marginLeft: '4px', 
              cursor: 'pointer', 
              opacity: isDetailsOpen ? 1 : 0.6, 
              background: isDetailsOpen ? 'var(--ms-icon-hover-bg)' : 'transparent', 
              borderRadius: '4px' 
            }}
          >
            <Icon name="more-vertical" size={16} />
          </div>
          
        </div>

        {/* Supplementary Path Inclusion/Exclusion Filtering View Node */}
        {isDetailsOpen && (
          <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px', paddingLeft: '0' }}>
            <div>
              <div style={{ fontSize: '11px', color: 'var(--ms-text-faded)', marginBottom: '4px', paddingLeft: '5px' }}>
                {t('files to include')}
              </div>
              <InputBox 
                placeholder={t('e.g. *.ts, src/**/include')} 
                value={includeQuery} 
                onChange={setIncludeQuery} 
              />
            </div>
            <div>
              <div style={{ fontSize: '11px', color: 'var(--ms-text-faded)', marginBottom: '4px', paddingLeft: '5px' }}>
                {t('files to exclude')}
              </div>
              <InputBox 
                placeholder={t('e.g. *.js, node_modules')} 
                value={excludeQuery} 
                onChange={setExcludeQuery} 
              />
            </div>
          </div>
        )}
        
        {/* Dynamic Status Subtitle Text (only shown when actively searching or results exist) */}
        {(isSearching || totalMatches > 0) && (
          <div style={{ paddingTop: '10px', color: 'var(--ms-text-faded)', fontSize: '11px', paddingLeft: '5px' }}>
            {isSearching
              ? t('Searching...')
              : t('{0} results in {1} files', totalMatches, totalFiles)}
          </div>
        )}
      </div>

      {/* Empty State matching Source Control panel style */}
      {showEmptyState && (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px 16px',
            textAlign: 'center',
            color: 'var(--ms-text-faded)',
          }}
        >
          <Icon name="search" size={56} style={{ opacity: 0.15, marginBottom: '18px' }} />
          <p style={{ fontSize: '13px', margin: '0 0 10px', lineHeight: 1.5, color: 'var(--ms-text-bright)' }}>
            {searchQuery.trim()
              ? t('No results found for "{0}".', searchQuery.trim())
              : t('Search across files in your workspace.')}
          </p>
          <button
            type="button"
            onClick={() => void commands.executeCommand('search.action.openNewEditor')}
            style={{
              background: 'transparent',
              border: 'none',
              padding: '4px 8px',
              borderRadius: '4px',
              color: 'var(--ms-settings-link-color, var(--ms-accent, #3794ff))',
              fontSize: '12.5px',
              cursor: 'pointer',
              textDecoration: 'underline',
              textUnderlineOffset: '2px',
            }}
          >
            {t('Open Search Editor')}
          </button>
        </div>
      )}

      {/* Match Results Interactive List Presentation Tree */}
      {!showEmptyState && (
      <div className="ms-search-results-container">
        {results.map((file) => (
          <Collapsible
            key={file.filePath}
            expanded={file.expanded}
            onToggle={() => toggleFileExpanded(file.filePath)}
            showGuideLine={true}
            title={
              <div style={{ display: 'flex', alignItems: 'center', width: '100%', paddingLeft: '5px', minWidth: 0 }}>
                <FileIcon name={file.fileName} isDir={false} />
                <span style={{ fontSize: '13px', marginLeft: '6px', flexShrink: 0 }}>{file.fileName}</span>
                <span className="ms-search-path-faded" style={{ marginLeft: '8px' }}>{file.dirPath}</span>
              </div>
            }
            rightActions={
              <div className="ms-search-actions" onClick={(e) => e.stopPropagation()}>
                <div className="ms-search-badge">{file.matches.length}</div>
                {isReplaceOpen && (
                  <div className="ms-search-action-btn ms-sidebar-action-btn" title={t('Replace All')} onClick={() => executeReplace(file.filePath)}>
                    <Icon name="replace-all" size={16} />
                  </div>
                )}
                <div className="ms-search-action-btn ms-sidebar-action-btn" title={t('Dismiss')} onClick={() => dismissResult(file.filePath)}>
                  <Icon name="close" size={16} />
                </div>
              </div>
            }
          >
            {/* Individual Inline Token String Match Elements */}
            {file.matches.map((match) => (
              <div 
                key={match.id} 
                className="ms-search-match-row ms-touch-item" 
                onClick={() => {
                  useNavigationStore.getState().setNavigation(
                    file.filePath,
                    match.line,
                    match.column,
                    { matchLength: match.matchLength, highlightMatch: true }
                  );
                  addTab({ id: file.filePath, type: 'code', title: file.fileName, filePath: file.filePath });
                }}
              >
                <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>
                  {match.preview.substring(0, match.matchStart)}
                  <span className="ms-search-match-highlight">
                    {match.preview.substring(match.matchStart, match.matchStart + match.matchLength)}
                  </span>
                  {match.preview.substring(match.matchStart + match.matchLength)}
                </div>
                <div className="ms-search-actions" onClick={(e) => e.stopPropagation()}>
                  {isReplaceOpen && (
                    <div className="ms-search-action-btn ms-sidebar-action-btn" title={t('Replace')} onClick={() => executeReplace(file.filePath, match.id)}>
                      <Icon name="replace" size={15} />
                    </div>
                  )}
                  <div className="ms-search-action-btn ms-sidebar-action-btn" title={t('Dismiss')} onClick={() => dismissResult(file.filePath, match.id)}>
                    <Icon name="close" size={15} />
                  </div>
                </div>
              </div>
            ))}
          </Collapsible>
        ))}
      </div>
      )}
    </div>
  );
};
