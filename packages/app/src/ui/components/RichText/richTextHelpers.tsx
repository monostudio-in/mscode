import React, { memo, useState, useEffect, useRef, useContext, createContext } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';

export const InsidePreOrLinkContext = createContext(false);

async function copyCodeText(text: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    /* fallback below */
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(ta);
  }
}

export function extractPlainText(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

export const CopyCodeButton: React.FC<{ text: string; inline?: boolean }> = memo(
  ({ text, inline = false }) => {
    const [copied, setCopied] = useState(false);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      return () => {
        if (timerRef.current !== null) clearTimeout(timerRef.current);
      };
    }, []);

    const handleCopy = (e: React.MouseEvent | React.TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
      void copyCodeText(text);
      setCopied(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1500);
    };

    return (
      <button
        type="button"
        className={`ms-rt-copy-btn${inline ? ' ms-rt-copy-btn--inline' : ''}${copied ? ' is-copied' : ''}`}
        onClick={handleCopy}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        title={copied ? 'Copied' : 'Copy'}
        aria-label={copied ? 'Copied' : 'Copy code'}
      >
        <Icon name={copied ? 'check' : 'copy'} size={inline ? 10 : 12} />
      </button>
    );
  },
);

export const MarkdownCodeElement: React.FC<{
  enableCodeCopy: boolean;
  children?: React.ReactNode;
  [key: string]: any;
}> = ({ enableCodeCopy, children, ...props }) => {
  const insidePreOrLink = useContext(InsidePreOrLinkContext);
  const trimmed = enableCodeCopy && !insidePreOrLink ? extractPlainText(children).trim() : '';

  if (trimmed.length > 0) {
    return (
      <span className="ms-rt-code-wrap">
        <code className="ms-richtext-code" {...props}>
          {children}
        </code>
        <CopyCodeButton text={trimmed} inline />
      </span>
    );
  }

  return (
    <code className="ms-richtext-code" {...props}>
      {children}
    </code>
  );
};
