// src/features/about/ReleaseNotesTab.tsx
import React, { useCallback, useEffect, useState } from 'react';
import { APP_VERSION } from '@/core/constants/paths';
import bundledChangelog from '@/core/constants/CHANGELOG.md?raw';
import { t } from '@/core/l10n';
import { RichText } from '@/ui/components/RichText/RichText';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { APP_INFO, openAboutExternalUrl } from './aboutLinks';
import './AboutMarkdownTab.css';

interface GitHubRelease {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
}

function normalizeVersion(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^v/i, '').toLowerCase();
}

function formatPublishedDate(iso?: string): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

async function fetchMatchingRelease(signal?: AbortSignal): Promise<{
  markdown: string;
  sourceLabel: string;
  releaseUrl: string | null;
  publishedDate: string | null;
} | null> {
  const response = await fetch(APP_INFO.GITHUB_RELEASES_API, {
    headers: { Accept: 'application/vnd.github+json' },
    signal,
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const releases = (await response.json()) as GitHubRelease[];
  if (!Array.isArray(releases)) return null;

  const target = normalizeVersion(APP_VERSION);
  const matched = releases.find(
    (rel) =>
      !rel.draft &&
      (normalizeVersion(rel.tag_name) === target || normalizeVersion(rel.name) === target),
  );

  if (matched && typeof matched.body === 'string' && matched.body.trim().length > 0) {
    const heading = matched.name?.trim() || `MS Code v${APP_VERSION}`;
    return {
      markdown: `# ${heading}\n\n${matched.body.trim()}`,
      sourceLabel: t('GitHub Release'),
      releaseUrl: matched.html_url || null,
      publishedDate: formatPublishedDate(matched.published_at),
    };
  }
  return null;
}

export const ReleaseNotesTab: React.FC = () => {
  const [markdown, setMarkdown] = useState<string>(bundledChangelog);
  const [sourceLabel, setSourceLabel] = useState<string>(t('Built-in Release Notes'));
  const [releaseUrl, setReleaseUrl] = useState<string | null>(null);
  const [publishedDate, setPublishedDate] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const applyFallback = useCallback(() => {
    setMarkdown(bundledChangelog);
    setSourceLabel(t('Built-in Release Notes'));
    setReleaseUrl(null);
    setPublishedDate(null);
  }, []);

  const refreshFromGitHub = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchMatchingRelease();
      if (result) {
        setMarkdown(result.markdown);
        setSourceLabel(result.sourceLabel);
        setReleaseUrl(result.releaseUrl);
        setPublishedDate(result.publishedDate);
      } else {
        applyFallback();
      }
    } catch {
      applyFallback();
    } finally {
      setLoading(false);
    }
  }, [applyFallback]);

  useEffect(() => {
    const controller = new AbortController();
    fetchMatchingRelease(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result) {
          setMarkdown(result.markdown);
          setSourceLabel(result.sourceLabel);
          setReleaseUrl(result.releaseUrl);
          setPublishedDate(result.publishedDate);
        }
      })
      .catch(() => {
        // Silently retain bundled CHANGELOG.md when offline or GitHub has no matching release yet
      });
    return () => controller.abort();
  }, []);

  const handleLinkClick = useCallback((target: string) => {
    if (/^https?:\/\//i.test(target)) {
      void openAboutExternalUrl(target);
    }
  }, []);

  return (
    <div className="ms-about-tab">
      <div className="ms-about-tab-toolbar">
        <div className="ms-about-tab-meta">
          <span className="ms-about-tab-badge">
            <Icon name="book" size={12} />
            v{APP_VERSION}
          </span>
          <span className="ms-about-tab-source">
            {sourceLabel}
            {publishedDate ? ` · ${publishedDate}` : ''}
          </span>
        </div>

        <div className="ms-about-tab-actions">
          {releaseUrl && (
            <Button
              variant="ghost"
              narrow
              icon={<Icon name="link-external" size={13} />}
              onClick={() => void openAboutExternalUrl(releaseUrl)}
            >
              GitHub
            </Button>
          )}
          <Button
            variant="type2"
            narrow
            loading={loading}
            icon={<Icon name="refresh" size={13} />}
            onClick={() => void refreshFromGitHub()}
          >
            {t('Check GitHub')}
          </Button>
        </div>
      </div>

      <div className="ms-about-tab-scroll">
        <div className="ms-about-tab-inner">
          <RichText text={markdown} onLinkClick={handleLinkClick} />
        </div>
      </div>
    </div>
  );
};
