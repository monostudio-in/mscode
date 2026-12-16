import React, { memo, useMemo, useState, useEffect, useRef, useContext, createContext } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import './RichText.css';

/**
 * Properties configuration for the RichText component.
 */
export interface RichTextProps {
  /** The raw markdown text to be rendered. */
  text?: string;
  /** Callback fired when an internal link (e.g., #setting-id) is clicked. */
  onLinkClick?: (target: string) => void;
  /** Custom CSS class names to append to the outer markdown container. */
  className?: string;
  /** When true, non-empty code blocks and inline code show a small copy button on hover. */
  enableCodeCopy?: boolean;
}

const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS = [rehypeRaw];

const InsidePreOrLinkContext = createContext(false);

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

function extractPlainText(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

const CopyCodeButton: React.FC<{ text: string; inline?: boolean }> = memo(({ text, inline = false }) => {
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
});

const MarkdownCodeElement: React.FC<{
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

/**
 * Detects whether text requires full ReactMarkdown parsing (multiline blocks, tables,
 * markdown links, HTML tags, blockquotes, lists, or escaped characters).
 */
const COMPLEX_MD_RE = /[\n|<>\\]|\]\(|^\s*[-*+>]\s|^\s*\d+\.\s|~~|```/;

/**
 * Fast inline tokenizer for single-line descriptions containing only plain text,
 * `#setting.id#` references, `` `inline code` ``, or `**bold**` / `*italic*`.
 * Avoids spinning up unified/remark/rehype-raw for 95%+ of setting descriptions.
 */
const SIMPLE_INLINE_TOKEN_RE =
  /`?#([a-zA-Z0-9._-]+)#`?|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g;

function renderSimpleInline(
  text: string,
  onLinkClick?: (target: string) => void,
  enableCodeCopy = false,
): React.ReactNode {
  if (!/[`#*]/.test(text)) {
    return text;
  }

  const nodes: React.ReactNode[] = [];
  SIMPLE_INLINE_TOKEN_RE.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = SIMPLE_INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    if (match[1] !== undefined) {
      const targetId = match[1];
      nodes.push(
        <a
          key={keyIdx++}
          href={`#${targetId}`}
          className="ms-richtext-link"
          onClick={(e) => {
            e.preventDefault();
            onLinkClick?.(targetId);
          }}
        >
          <code className="ms-richtext-code">#{targetId}</code>
        </a>,
      );
    } else if (match[2] !== undefined) {
      const codeText = match[2];
      const trimmed = codeText.trim();
      if (enableCodeCopy && trimmed.length > 0) {
        nodes.push(
          <span key={keyIdx++} className="ms-rt-code-wrap">
            <code className="ms-richtext-code">{codeText}</code>
            <CopyCodeButton text={trimmed} inline />
          </span>,
        );
      } else {
        nodes.push(
          <code key={keyIdx++} className="ms-richtext-code">
            {codeText}
          </code>,
        );
      }
    } else if (match[3] !== undefined) {
      nodes.push(<strong key={keyIdx++}>{match[3]}</strong>);
    } else if (match[4] !== undefined) {
      nodes.push(<em key={keyIdx++}>{match[4]}</em>);
    }

    lastIndex = SIMPLE_INLINE_TOKEN_RE.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes.length === 1 ? nodes[0] : nodes;
}

/**
 * High-performance markdown renderer for setting descriptions and rich text.
 * Uses a zero-allocation fast path for plain/simple inline text and memoized
 * ReactMarkdown + GFM only when rich block markdown is actually present.
 */
export const RichText: React.FC<RichTextProps> = memo(
  ({ text = '', onLinkClick, className = '', enableCodeCopy = false }) => {
    const isComplex = text.length > 0 && COMPLEX_MD_RE.test(text);

    const components = useMemo(() => {
      if (!isComplex) return undefined;
      return {
        pre({ children, ...props }: any) {
          const trimmed = enableCodeCopy ? extractPlainText(children).trim() : '';
          if (trimmed.length > 0) {
            return (
              <div className="ms-rt-pre-wrap">
                <InsidePreOrLinkContext.Provider value={true}>
                  <pre {...props}>{children}</pre>
                </InsidePreOrLinkContext.Provider>
                <CopyCodeButton text={trimmed} />
              </div>
            );
          }
          return (
            <InsidePreOrLinkContext.Provider value={true}>
              <pre {...props}>{children}</pre>
            </InsidePreOrLinkContext.Provider>
          );
        },
        code({ children, ...props }: any) {
          return (
            <MarkdownCodeElement enableCodeCopy={enableCodeCopy} {...props}>
              {children}
            </MarkdownCodeElement>
          );
        },
        a({ href, children, ...props }: any) {
          const isInternal = href?.startsWith('#');
          return (
            <InsidePreOrLinkContext.Provider value={true}>
              <a
                href={href}
                className="ms-richtext-link"
                onClick={(e) => {
                  if (isInternal) {
                    e.preventDefault();
                    if (onLinkClick && href) onLinkClick(href.replace('#', ''));
                  }
                }}
                {...props}
              >
                {children}
              </a>
            </InsidePreOrLinkContext.Provider>
          );
        },
        p({ children }: any) {
          return <p style={{ margin: '0 0 8px 0' }}>{children}</p>;
        },
        table({ children }: any) {
          return (
            <table
              style={{
                borderCollapse: 'collapse',
                width: '100%',
                margin: '8px 0',
                fontSize: '13px',
              }}
            >
              {children}
            </table>
          );
        },
        th({ children }: any) {
          return (
            <th
              style={{
                borderBottom: '1px solid var(--ms-border-light)',
                padding: '6px',
                textAlign: 'left',
                fontWeight: '600',
              }}
            >
              {children}
            </th>
          );
        },
        td({ children }: any) {
          return (
            <td
              style={{
                borderBottom: '1px solid var(--ms-border-light)',
                padding: '6px',
                textAlign: 'left',
              }}
            >
              {children}
            </td>
          );
        },
        blockquote({ children }: any) {
          return (
            <blockquote
              style={{
                margin: '8px 0',
                paddingLeft: '10px',
                borderLeft: '3px solid var(--ms-accent-color)',
                color: 'var(--ms-text-faded)',
                fontStyle: 'italic',
              }}
            >
              {children}
            </blockquote>
          );
        },
      };
    }, [isComplex, onLinkClick, enableCodeCopy]);

    const preprocessedText = useMemo(
      () => (isComplex ? text.replace(/`?#([a-zA-Z0-9._-]+)#`?/g, '[`#$1`](#$1)') : ''),
      [isComplex, text],
    );

    const markdownElement = useMemo(() => {
      if (!isComplex || !preprocessedText) return null;
      return (
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={REHYPE_PLUGINS}
          components={components}
        >
          {preprocessedText}
        </ReactMarkdown>
      );
    }, [isComplex, preprocessedText, components]);

    if (!text) return null;

    if (!isComplex) {
      return (
        <div className={`ms-richtext markdown-body ${className}`.trim()}>
          {renderSimpleInline(text, onLinkClick, enableCodeCopy)}
        </div>
      );
    }

    return (
      <div className={`ms-richtext markdown-body ${className}`.trim()}>
        {markdownElement}
      </div>
    );
  },
);