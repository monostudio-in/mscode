// src/ui/components/Modal/GlobalModal.tsx
import React from 'react';
import { useModalStore } from '@/store/modalStore';
import { Modal } from './Modal';

export const GlobalModal: React.FC = () => {
  const { isOpen, options, checkboxChecked, setCheckboxChecked, closeModal } = useModalStore();

  if (!isOpen || !options) return null;

  return (
    <Modal
      isOpen={isOpen}
      title={options.title}
      iconName={options.iconName}
      onClose={() => closeModal(null)}
      footerActions={options.buttons?.map((btn, index) => (
        <button
          key={btn}
          type="button"
          onClick={() => closeModal(btn)}
          style={{
            padding: '6px 12px',
            background: index === 0 ? 'var(--ms-primary, var(--ms-accent))' : 'transparent',
            color: index === 0 ? '#fff' : 'var(--ms-text-main)',
            border: index === 0 ? 'none' : '1px solid var(--ms-border-light)',
            borderRadius: '4px',
            cursor: 'pointer',
          }}
        >
          {btn}
        </button>
      ))}
    >
      <div style={{ padding: '15px', lineHeight: '1.5', whiteSpace: 'pre-line' }}>
        <div>{options.message}</div>
        {options.checkbox && (
          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              marginTop: '14px',
              paddingTop: '10px',
              borderTop: '1px solid var(--ms-border-light)',
              fontSize: '12.5px',
              color: 'var(--ms-text-main)',
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            <input
              type="checkbox"
              checked={checkboxChecked}
              onChange={(e) => setCheckboxChecked(e.target.checked)}
              style={{
                marginTop: '2px',
                width: '16px',
                height: '16px',
                accentColor: 'var(--ms-accent, var(--ms-primary))',
                flexShrink: 0,
              }}
            />
            <span>{options.checkbox.label}</span>
          </label>
        )}
      </div>
    </Modal>
  );
};