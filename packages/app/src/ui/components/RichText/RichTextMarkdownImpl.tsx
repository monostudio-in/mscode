import React, { memo, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import {
  CopyCodeButton,
  InsidePreOrLinkContext,
  MarkdownCodeElement,
  extractPlainText,
} from './richTextHelpers';

const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS = [rehypeRaw];

export interface RichTextMarkdownImplProps {
  text: string;
  onLinkClick?: (target: string) => void;
  enableCodeCopy: boolean;
}

/**
 * Heavy markdown renderer chunk (react-markdown + remark-gfm + rehype-raw).
 * Loaded lazily only when text actually contains block/GFM/HTML markdown syntax.
 */
const RichTextMarkdownImpl: React.FC<RichTextMarkdownImplProps> = memo(
  ({ text, onLinkClick, enableCodeCopy }) => {
    const components = useMemo(() => {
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
    }, [onLinkClick, enableCodeCopy]);

    const preprocessedText = useMemo(
      () => text.replace(/`?#([a-zA-Z0-9._-]+)#`?/g, '[`#$1`](#$1)'),
      [text],
    );

    if (!preprocessedText) return null;

    return (
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={components}
      >
        {preprocessedText}
      </ReactMarkdown>
    );
  },
);

export default RichTextMarkdownImpl;
