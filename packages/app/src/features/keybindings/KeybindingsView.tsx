// src/features/keybindings/KeybindingsView.tsx

import React, { useState, useEffect, useCallback } from 'react';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { keybindingManager } from '@/core/keybindings/keybindingManager';
import { userKeybindingStore } from '@/core/keybindings/userKeybindingStore';
import { InputBox, InputAction } from '@/ui/components/InputBox/InputBox';
import { Modal } from '@/ui/components/Modal/Modal';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import './KeybindingsView.css';

interface KeybindingRow {
  rowId: string;
  command: string;
  title: string;
  category: string;
  key: string;
  when: string;
  source: string;
  isModified: boolean;
  isRemoved: boolean;
}

export const KeybindingsView: React.FC = () => {
  useLocale();
  const [searchQuery, setSearchQuery] = useState('');
  const [rows, setRows] = useState<KeybindingRow[]>([]);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);

  // Modal States
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<KeybindingRow | null>(null);
  const [capturedKey, setCapturedKey] = useState('');
  const [capturedWhen, setCapturedWhen] = useState('');
  const [hasRecordedStroke, setHasRecordedStroke] = useState(false);

  // Keyboard Recording State
  const [isRecording, setIsRecording] = useState(true);

  const loadData = useCallback(() => {
    const allCommands = commands.getAllCommands();
    const effectiveBindings = keybindingManager.getEffectiveBindings();
    const userBindings = userKeybindingStore.getUserKeybindings();

    const userModifiedCommands = new Set<string>();
    const userRemovedCommands = new Set<string>();
    for (const u of userBindings) {
      if (!u.command) continue;
      if (u.command.startsWith('-')) {
        const target = u.command.slice(1);
        userModifiedCommands.add(target);
        userRemovedCommands.add(target);
      } else {
        userModifiedCommands.add(u.command);
      }
    }

    const merged: KeybindingRow[] = [];
    const seenCommands = new Set<string>();

    effectiveBindings.forEach((kb, idx) => {
      if (!kb.command || kb.command.startsWith('-')) return;
      seenCommands.add(kb.command);
      const cmdMeta = commands.getCommand(kb.command);
      const title = cmdMeta?.title || kb.title || kb.command;
      const category = cmdMeta?.category || kb.category || '';
      const displayTitle = category && !title.startsWith(`${category}:`) ? `${category}: ${title}` : title;

      merged.push({
        rowId: `${kb.command}::${kb.key}::${idx}`,
        command: kb.command,
        title: displayTitle,
        category,
        key: kb.key,
        when: kb.when || '—',
        source: kb.source || 'Default',
        isModified: kb.source === 'User' || userModifiedCommands.has(kb.command),
        isRemoved: false,
      });
    });

    allCommands.forEach((cmd) => {
      if (seenCommands.has(cmd.id)) return;
      const wasRemoved = userRemovedCommands.has(cmd.id);
      const title = cmd.title || cmd.id;
      const category = cmd.category || '';
      const displayTitle = category && !title.startsWith(`${category}:`) ? `${category}: ${title}` : title;

      merged.push({
        rowId: `${cmd.id}::__unbound__`,
        command: cmd.id,
        title: displayTitle,
        category,
        key: '',
        when: '—',
        source: wasRemoved ? 'User (Removed)' : 'Default',
        isModified: wasRemoved,
        isRemoved: wasRemoved,
      });
    });

    merged.sort((a, b) => {
      const tCmp = a.title.localeCompare(b.title);
      if (tCmp !== 0) return tCmp;
      const cCmp = a.command.localeCompare(b.command);
      if (cCmp !== 0) return cCmp;
      return a.key.localeCompare(b.key);
    });

    setRows(merged);
  }, []);

  useEffect(() => {
    loadData();
    const unsubscribe = keybindingManager.subscribe(loadData);
    const interval = setInterval(loadData, 2000);
    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [loadData]);

  // Pause global shortcuts while the Edit Keybinding modal is open so capturing Ctrl+G / Ctrl+, works safely
  useEffect(() => {
    keybindingManager.setPaused(isModalOpen);
    return () => {
      keybindingManager.setPaused(false);
    };
  }, [isModalOpen]);

  const queryLower = searchQuery.toLowerCase().trim();
  const filteredRows = rows.filter((r) =>
    !queryLower ||
    r.title.toLowerCase().includes(queryLower) ||
    r.command.toLowerCase().includes(queryLower) ||
    r.key.toLowerCase().includes(queryLower) ||
    r.source.toLowerCase().includes(queryLower) ||
    r.when.toLowerCase().includes(queryLower),
  );

  // Key Catcher
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isRecording) return;

    e.preventDefault();
    e.stopPropagation();

    const combo = keybindingManager.eventToKeyCombo(e.nativeEvent);
    if (!combo) return;

    if (hasRecordedStroke && capturedKey && !capturedKey.includes(' ')) {
      setCapturedKey(`${capturedKey} ${combo}`);
    } else {
      setCapturedKey(combo);
      setHasRecordedStroke(true);
    }
  };

  const handleEditClick = (row: KeybindingRow) => {
    setEditingRow(row);
    setCapturedKey(row.key);
    setCapturedWhen(row.when !== '—' ? row.when : '');
    setHasRecordedStroke(false);
    setIsRecording(true);
    setIsModalOpen(true);
  };

  const handleRemoveRow = async (row: KeybindingRow) => {
    await userKeybindingStore.removeKeybinding(row.command, row.key || undefined);
  };

  const handleResetRow = async (row: KeybindingRow) => {
    await userKeybindingStore.resetKeybinding(row.command);
  };

  const handleSave = async () => {
    if (!editingRow) return;
    const trimmedKey = capturedKey.trim();
    const trimmedWhen = capturedWhen.trim();

    if (!trimmedKey) {
      await userKeybindingStore.removeKeybinding(editingRow.command, editingRow.key || undefined);
    } else {
      await userKeybindingStore.updateKeybinding(
        editingRow.command,
        trimmedKey,
        trimmedWhen || undefined,
        editingRow.key || undefined,
      );
    }
    setIsModalOpen(false);
  };

  const normalizedCaptured = capturedKey ? keybindingManager.normalizeKeyCombo(capturedKey) : '';
  const conflicts = rows.filter(
    (r) =>
      normalizedCaptured !== '' &&
      r.key === normalizedCaptured &&
      r.command !== editingRow?.command &&
      r.key !== '',
  );

  return (
    <div className="ms-keybindings-container">
      <div className="ms-keybindings-header">
        <InputBox
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder={t("Search keybindings, commands, or sources (e.g. 'ctrl+g', 'Mono Editor')")}
          leftInsideIcon={<Icon name="search" size={16} />}
          rightInsideIcons={
            searchQuery ? <InputAction icon={<Icon name="clear-all" size={14} />} onClick={() => setSearchQuery('')} /> : null
          }
        />
      </div>

      <div className="ms-keybindings-table-container">
        <table className="ms-keybindings-table">
          <thead>
            <tr>
              <th style={{ width: '84px' }}></th>
              <th>{t('Command Title')}</th>
              <th>{t('Command ID')}</th>
              <th>{t('Keybinding')}</th>
              <th>{t('When')}</th>
              <th>{t('Source')}</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((row) => (
              <tr
                key={row.rowId}
                className={`ms-keybindings-row ${selectedRowId === row.rowId ? 'selected' : ''}`}
                onClick={() => setSelectedRowId(row.rowId)}
                onDoubleClick={() => handleEditClick(row)}
              >
                <td>
                  <div className="ms-kb-row-actions">
                    <span title={t('Edit Keybinding')}>
                      <Icon
                        name="edit"
                        size={14}
                        className="kb-action-icon"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleEditClick(row);
                        }}
                      />
                    </span>
                    {row.key && (
                      <span title={t('Remove Keybinding')}>
                        <Icon
                          name="close"
                          size={14}
                          className="kb-action-icon"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleRemoveRow(row);
                          }}
                        />
                      </span>
                    )}
                    {row.isModified && (
                      <span title={t('Reset Keybinding')}>
                        <Icon
                          name="undo"
                          size={14}
                          className="kb-action-icon"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleResetRow(row);
                          }}
                        />
                      </span>
                    )}
                  </div>
                </td>
                <td>{row.title}</td>

                <td>
                  <code
                    title={t('Click to copy Command ID')}
                    onClick={(e) => {
                      e.stopPropagation();
                      void navigator.clipboard.writeText(row.command);
                    }}
                    style={{
                      fontSize: '11.5px',
                      color: 'var(--ms-text-muted)',
                      background: 'rgba(0, 0, 0, 0.2)',
                      padding: '3px 6px',
                      borderRadius: '4px',
                      cursor: 'copy',
                      userSelect: 'all',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {row.command}
                  </code>
                </td>

                <td>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', alignItems: 'center' }}>
                    {row.key ? row.key.split(' ').map((chord, idx) => <span key={idx} className="ms-kb-badge">{chord}</span>) : '—'}
                  </div>
                </td>
                <td style={{ color: 'var(--ms-text-muted)' }}>{row.when}</td>
                <td className={row.source.startsWith('User') ? 'ms-kb-source-user' : 'ms-kb-source-default'}>{t(row.source)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal
        isOpen={isModalOpen}
        title={t('Edit Keybinding')}
        iconName="keyboard"
        onClose={() => setIsModalOpen(false)}
        footerActions={
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            {editingRow?.key && (
              <button
                style={{
                  padding: '6px 12px',
                  background: 'transparent',
                  color: 'var(--ms-text-muted)',
                  border: '1px solid var(--ms-border-light)',
                  borderRadius: '4px',
                  cursor: 'pointer',
                }}
                onClick={async () => {
                  if (editingRow) {
                    await handleRemoveRow(editingRow);
                    setIsModalOpen(false);
                  }
                }}
              >
                {t('Remove')}
              </button>
            )}
            {editingRow?.isModified && (
              <button
                style={{
                  padding: '6px 12px',
                  background: 'transparent',
                  color: 'var(--ms-text-muted)',
                  border: '1px solid var(--ms-border-light)',
                  borderRadius: '4px',
                  cursor: 'pointer',
                }}
                onClick={async () => {
                  if (editingRow) {
                    await handleResetRow(editingRow);
                    setIsModalOpen(false);
                  }
                }}
              >
                {t('Reset')}
              </button>
            )}
            <button
              style={{
                padding: '6px 12px',
                background: 'var(--ms-primary)',
                color: '#fff',
                border: 'none',
                borderRadius: '4px',
                cursor: 'pointer',
              }}
              onClick={handleSave}
            >
              {t('Save Keybinding')}
            </button>
          </div>
        }
      >
        <div style={{ padding: '20px' }}>
          <div style={{ marginBottom: '10px' }}>
            {isRecording ? t('Press desired key combination:') : t('Type desired key combination (leave empty to remove):')}
          </div>

          <div onKeyDown={handleKeyDown} tabIndex={0} style={{ outline: 'none' }}>
            <InputBox
              value={capturedKey}
              onChange={(val) => {
                if (!isRecording) setCapturedKey(val);
              }}
              placeholder={isRecording ? t('Listening for keys...') : t('Type here (e.g. ctrl+s)')}
              rightInsideIcons={
                <>
                  {capturedKey && (
                    <InputAction
                      icon={<Icon name="clear-all" size={14} />}
                      onClick={() => {
                        setCapturedKey('');
                        setHasRecordedStroke(false);
                      }}
                    />
                  )}
                  <InputAction
                    icon={<Icon name="keyboard" size={14} />}
                    active={isRecording}
                    onClick={() => setIsRecording(!isRecording)}
                  />
                </>
              }
            />
          </div>

          <div style={{ marginTop: '14px', marginBottom: '6px', fontSize: '12px', color: 'var(--ms-text-muted)' }}>
            {t('When Expression (optional):')}
          </div>
          <InputBox
            value={capturedWhen}
            onChange={setCapturedWhen}
            placeholder={t('e.g. editorTextFocus || !editorTextFocus')}
            rightInsideIcons={
              capturedWhen ? <InputAction icon={<Icon name="clear-all" size={14} />} onClick={() => setCapturedWhen('')} /> : null
            }
          />

          <div style={{ marginTop: '10px', color: 'var(--ms-text-muted)' }}>{t('For {0}', editingRow?.title ?? '')}</div>

          {/* Conflict Warning */}
          {conflicts.length > 0 && (
            <div
              className="ms-kb-conflict-link"
              onClick={() => {
                setIsModalOpen(false);
                setSearchQuery(normalizedCaptured);
              }}
            >
              <Icon name="info" size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
              {t('{0} existing command(s) use this keybinding', conflicts.length)}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};