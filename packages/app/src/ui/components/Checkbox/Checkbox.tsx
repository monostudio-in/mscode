import React from 'react';
import './Checkbox.css';
import { Icon } from '../Icon/IconRegistry';

interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
}

export const Checkbox: React.FC<CheckboxProps> = ({ checked, onChange, label, disabled = false }) => (
  <label
    className={`ms-checkbox-wrapper${disabled ? ' ms-checkbox-wrapper--disabled' : ''}`}
    aria-disabled={disabled || undefined}
  >
    <input
      type="checkbox"
      className="ms-checkbox-input"
      checked={checked}
      disabled={disabled}
      onChange={(e) => {
        if (disabled) return;
        onChange(e.target.checked);
      }}
    />
    <div className="ms-checkbox-box">
      {checked && <Icon name="check" size={14} color="var(--ms-text-bright)" />}
    </div>
    {label && <span style={{ color: 'var(--ms-text-main)', fontSize: '13px' }}>{label}</span>}
  </label>
);