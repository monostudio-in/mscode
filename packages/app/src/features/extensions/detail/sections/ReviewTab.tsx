// src/features/extensions/detail/sections/ReviewTab.tsx
//
// Native in-app ratings, reviews, nested replies (depth <= 3), edit/soft-delete,
// publisher & verified badges, sorting, abuse reporting, mandatory Mono Studio login,
// refetch-on-focus baseline, and scoped Supabase Realtime (active ONLY while mounted).

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { supabase } from '@/core/server/supabaseClient';
import { useGithubAuthStore } from '@/store/githubAuthStore';
import { PATHS } from '@/core/constants/paths';
import { formatDate, t, tn, useLocale } from '@/core/l10n';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const openExternal = (url: string) => {
  try {
    if (typeof window !== 'undefined' && (window as any).electronAPI?.openExternal) {
      (window as any).electronAPI.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
};

type SortMode = 'newest' | 'highest' | 'lowest';
type ReportReason = 'spam' | 'harassment' | 'misleading' | 'malicious' | 'copyright' | 'other';

interface ReplyRow {
  id: string;
  review_id: string;
  parent_id: string | null;
  depth: number;
  user_id: string;
  user_name: string;
  avatar_url: string;
  body: string;
  is_publisher_reply: boolean;
  is_verified_publisher: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  hidden_at: string | null;
}

interface ReviewRow {
  id: string;
  ext_id: string;
  user_id: string;
  user_name: string;
  avatar_url: string;
  rating: number;
  body: string | null;
  version: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  hidden_at: string | null;
  extension_replies: ReplyRow[];
}

interface ReviewTabProps {
  extensionId: string;
  extensionVersion?: string;
  avgRating?: number;
  ratingCount?: number;
  isPublisherVerified?: boolean;
  ownerId?: string;
}

// ─── Safe Markdown Subset Renderer (no raw HTML, no images, http/https only) ──

const SafeMarkdownText: React.FC<{ text: string }> = ({ text }) => {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const TOKEN_RE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))/g;

  return (
    <div style={{ fontSize: '13px', color: 'var(--ms-text-main)', lineHeight: 1.6, wordBreak: 'break-word' }}>
      {lines.map((line, lineIdx) => {
        const nodes: React.ReactNode[] = [];
        let lastIndex = 0;
        let match: RegExpExecArray | null;
        TOKEN_RE.lastIndex = 0;

        while ((match = TOKEN_RE.exec(line)) !== null) {
          if (match.index > lastIndex) {
            nodes.push(line.slice(lastIndex, match.index));
          }
          const full = match[0];
          const key = `${lineIdx}-${match.index}`;
          if (full.startsWith('`') && full.endsWith('`')) {
            nodes.push(
              <code
                key={key}
                style={{
                  background: 'var(--ms-bg-active, rgba(128,128,128,0.16))',
                  padding: '1px 5px',
                  borderRadius: '3px',
                  fontFamily: 'monospace',
                  fontSize: '12px',
                }}
              >
                {full.slice(1, -1)}
              </code>,
            );
          } else if (full.startsWith('**') && full.endsWith('**')) {
            nodes.push(<strong key={key} style={{ color: 'var(--ms-text-bright)' }}>{full.slice(2, -2)}</strong>);
          } else if (full.startsWith('*') && full.endsWith('*')) {
            nodes.push(<em key={key}>{full.slice(1, -1)}</em>);
          } else if (match[2] && match[3]) {
            try {
              const u = new URL(match[3]);
              if (u.protocol === 'http:' || u.protocol === 'https:') {
                nodes.push(
                  <a
                    key={key}
                    href={u.toString()}
                    target="_blank"
                    rel="nofollow noopener noreferrer"
                    style={{ color: 'var(--ms-accent)', textDecoration: 'underline' }}
                    onClick={(e) => {
                      e.preventDefault();
                      openExternal(u.toString());
                    }}
                  >
                    {match[2]}
                  </a>,
                );
              } else {
                nodes.push(full);
              }
            } catch {
              nodes.push(full);
            }
          }
          lastIndex = match.index + full.length;
        }
        if (lastIndex < line.length) nodes.push(line.slice(lastIndex));
        return (
          <p key={lineIdx} style={{ margin: lineIdx === 0 ? 0 : '6px 0 0' }}>
            {nodes.length > 0 ? nodes : '\u00A0'}
          </p>
        );
      })}
    </div>
  );
};

// ─── Sub-components ───────────────────────────────────────────────────────────

const StarDisplay: React.FC<{ value: number; size?: number }> = ({ value, size = 13 }) => (
  <span
    style={{
      display: 'inline-flex',
      gap: '1px',
      color: 'var(--ms-warning, #e5c07b)',
      fontSize: `${size}px`,
      lineHeight: 1,
    }}
    aria-label={`${value.toFixed(1)} out of 5`}
  >
    {[1, 2, 3, 4, 5].map((star) => (
      <span key={star} style={{ opacity: star <= Math.round(value) ? 1 : 0.25 }}>
        ★
      </span>
    ))}
  </span>
);

const StarPicker: React.FC<{ value: number; onChange: (n: number) => void }> = ({ value, onChange }) => {
  const [hover, setHover] = useState<number>(0);
  const active = hover || value;
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }} role="radiogroup" aria-label={t('Rating')}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          onClick={() => onChange(n)}
          onMouseEnter={() => setHover(n)}
          onMouseLeave={() => setHover(0)}
          aria-label={tn('{0} star', '{0} stars', n, n)}
          aria-checked={value === n}
          role="radio"
          style={{
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            padding: '2px',
            fontSize: '20px',
            lineHeight: 1,
            color: n <= active ? 'var(--ms-warning, #e5c07b)' : 'var(--ms-text-faded)',
            opacity: n <= active ? 1 : 0.35,
            transition: 'transform 120ms ease',
          }}
        >
          ★
        </button>
      ))}
      <span style={{ fontSize: '12px', color: 'var(--ms-text-faded)', marginLeft: '6px', fontVariantNumeric: 'tabular-nums' }}>
        {value > 0 ? `${value}.0 / 5` : t('Select rating')}
      </span>
    </div>
  );
};

const Avatar: React.FC<{ src?: string; name: string; size?: number }> = ({ src, name, size = 28 }) => {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
      />
    );
  }
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        flexShrink: 0,
        background: 'var(--ms-bg-active, #3a3d41)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: Math.round(size * 0.44),
        fontWeight: 700,
        color: 'var(--ms-text-bright, #fff)',
      }}
    >
      {(name || 'U').charAt(0).toUpperCase()}
    </div>
  );
};

const REPORT_REASONS: Array<{ value: ReportReason; label: string }> = [
  { value: 'spam', label: 'Spam or promotional content' },
  { value: 'harassment', label: 'Harassment or abusive language' },
  { value: 'misleading', label: 'Misleading or off-topic' },
  { value: 'malicious', label: 'Malicious links or security abuse' },
  { value: 'copyright', label: 'Copyright or impersonation' },
  { value: 'other', label: 'Other' },
];

// ─── Main Component ───────────────────────────────────────────────────────────

export const ReviewTab: React.FC<ReviewTabProps> = ({
  extensionId,
  extensionVersion = '',
  avgRating = 0,
  ratingCount = 0,
}) => {
  useLocale();
  const signInWithGitHub = useGithubAuthStore((s) => s.signInWithGitHub);
  const isAuthenticating = useGithubAuthStore((s) => s.isAuthenticating);

  const [authUser, setAuthUser] = useState<{ id: string; name: string; avatar: string } | null>(null);
  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [isLoading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortMode>('newest');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Composer state (create / edit own review)
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftRating, setDraftRating] = useState<number>(5);
  const [draftBody, setDraftBody] = useState<string>('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // Reply state
  const [replyTarget, setReplyTarget] = useState<{ reviewId: string; parentId: string | null; label: string } | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [submittingReply, setSubmittingReply] = useState(false);

  // Inline edit reply state
  const [editingReplyId, setEditingReplyId] = useState<string | null>(null);
  const [editingReplyBody, setEditingReplyBody] = useState('');

  // Report modal state
  const [reportTarget, setReportTarget] = useState<{ type: 'review' | 'reply' | 'extension'; id: string; label: string } | null>(null);
  const [reportReason, setReportReason] = useState<ReportReason>('spam');
  const [reportDetails, setReportDetails] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  const reviewPageUrl = PATHS.API.STORE_ITEM(extensionId);

  // Track Supabase Auth session cleanly
  useEffect(() => {
    let active = true;
    const syncSession = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const u = data?.session?.user;
        if (!active) return;
        if (u) {
          setAuthUser({
            id: u.id,
            name: u.user_metadata?.full_name || u.user_metadata?.user_name || u.email?.split('@')[0] || 'Mono Studio User',
            avatar: u.user_metadata?.avatar_url || '',
          });
        } else {
          setAuthUser(null);
        }
      } catch {
        if (active) setAuthUser(null);
      }
    };
    syncSession();

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const u = session?.user;
      if (u) {
        setAuthUser({
          id: u.id,
          name: u.user_metadata?.full_name || u.user_metadata?.user_name || u.email?.split('@')[0] || 'Mono Studio User',
          avatar: u.user_metadata?.avatar_url || '',
        });
      } else {
        setAuthUser(null);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const fetchReviews = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: sbError } = await supabase
        .from('extension_reviews')
        .select(
          'id, ext_id, user_id, user_name, avatar_url, rating, body, version, created_at, updated_at, deleted_at, hidden_at, extension_replies(id, review_id, parent_id, depth, user_id, user_name, avatar_url, body, is_publisher_reply, is_verified_publisher, created_at, updated_at, deleted_at, hidden_at)',
        )
        .eq('ext_id', extensionId)
        .is('deleted_at', null)
        .is('hidden_at', null)
        .order('created_at', { ascending: false });

      if (sbError) throw sbError;
      const clean = ((data as ReviewRow[]) || []).map((rev) => ({
        ...rev,
        extension_replies: (rev.extension_replies || []).filter((r) => !r.deleted_at && !r.hidden_at),
      }));
      setReviews(clean);
    } catch (err: any) {
      setError(err?.message ?? t('Failed to load reviews.'));
    } finally {
      setLoading(false);
    }
  }, [extensionId]);

  useEffect(() => {
    fetchReviews();
  }, [fetchReviews]);

  // Refetch-on-focus baseline + Scoped Realtime active strictly while ReviewTab is mounted
  useEffect(() => {
    const onFocus = () => fetchReviews();
    window.addEventListener('focus', onFocus);

    const channel = supabase
      .channel(`reviews:${extensionId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'extension_reviews', filter: `ext_id=eq.${extensionId}` },
        () => fetchReviews(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'extension_replies' },
        () => fetchReviews(),
      )
      .subscribe();

    return () => {
      window.removeEventListener('focus', onFocus);
      supabase.removeChannel(channel);
    };
  }, [extensionId, fetchReviews]);

  const myReview = useMemo(
    () => (authUser ? reviews.find((r) => r.user_id === authUser.id) || null : null),
    [reviews, authUser],
  );

  const sortedReviews = useMemo(() => {
    const list = [...reviews];
    if (sortBy === 'highest') {
      list.sort((a, b) => b.rating - a.rating || new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    } else if (sortBy === 'lowest') {
      list.sort((a, b) => a.rating - b.rating || new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    } else {
      list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    }
    return list;
  }, [reviews, sortBy]);

  const totalReviews = reviews.length || ratingCount;
  const displayRating =
    reviews.length > 0
      ? reviews.reduce((sum, r) => sum + Number(r.rating), 0) / reviews.length
      : avgRating;

  const openComposerForEditOrNew = () => {
    if (!authUser) return;
    if (myReview) {
      setDraftRating(myReview.rating);
      setDraftBody(myReview.body || '');
    } else {
      setDraftRating(5);
      setDraftBody('');
    }
    setFeedback(null);
    setComposerOpen(true);
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser || draftRating < 1 || draftRating > 5) return;
    setSubmittingReview(true);
    setFeedback(null);
    try {
      const trimmedBody = draftBody.trim();
      if (trimmedBody.length > 4000) {
        throw new Error(t('Review text must be 4,000 characters or less.'));
      }
      if (myReview) {
        const { error: updErr } = await supabase
          .from('extension_reviews')
          .update({
            rating: draftRating,
            body: trimmedBody || null,
            user_name: authUser.name,
            avatar_url: authUser.avatar,
          })
          .eq('id', myReview.id)
          .eq('user_id', authUser.id);
        if (updErr) throw updErr;
        setFeedback({ type: 'ok', text: t('Your review has been updated.') });
      } else {
        const { error: insErr } = await supabase.from('extension_reviews').insert({
          ext_id: extensionId,
          user_id: authUser.id,
          user_name: authUser.name,
          avatar_url: authUser.avatar,
          rating: draftRating,
          body: trimmedBody || null,
          version: extensionVersion || '',
        });
        if (insErr) throw insErr;
        setFeedback({ type: 'ok', text: t('Thank you! Your review is live.') });
      }
      setComposerOpen(false);
      await fetchReviews();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || t('Could not save review.') });
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleSoftDeleteReview = async (reviewId: string) => {
    if (!authUser) return;
    setFeedback(null);
    try {
      const { error: delErr } = await supabase
        .from('extension_reviews')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', reviewId)
        .eq('user_id', authUser.id);
      if (delErr) throw delErr;
      setComposerOpen(false);
      setFeedback({ type: 'ok', text: t('Review deleted.') });
      await fetchReviews();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || t('Could not delete review.') });
    }
  };

  const handleSubmitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser || !replyTarget) return;
    const text = replyDraft.trim();
    if (!text) return;
    if (text.length > 2000) {
      setFeedback({ type: 'err', text: t('Reply must be 2,000 characters or less.') });
      return;
    }
    setSubmittingReply(true);
    setFeedback(null);
    try {
      const { error: insErr } = await supabase.from('extension_replies').insert({
        review_id: replyTarget.reviewId,
        parent_id: replyTarget.parentId,
        user_id: authUser.id,
        user_name: authUser.name,
        avatar_url: authUser.avatar,
        body: text,
      });
      if (insErr) throw insErr;
      setReplyDraft('');
      setReplyTarget(null);
      await fetchReviews();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || t('Could not post reply.') });
    } finally {
      setSubmittingReply(false);
    }
  };

  const handleSaveEditedReply = async (replyId: string) => {
    if (!authUser || !editingReplyBody.trim()) return;
    try {
      const { error: updErr } = await supabase
        .from('extension_replies')
        .update({ body: editingReplyBody.trim() })
        .eq('id', replyId)
        .eq('user_id', authUser.id);
      if (updErr) throw updErr;
      setEditingReplyId(null);
      setEditingReplyBody('');
      await fetchReviews();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || t('Could not update reply.') });
    }
  };

  const handleSoftDeleteReply = async (replyId: string) => {
    if (!authUser) return;
    try {
      const { error: delErr } = await supabase
        .from('extension_replies')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', replyId)
        .eq('user_id', authUser.id);
      if (delErr) throw delErr;
      await fetchReviews();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || t('Could not delete reply.') });
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser || !reportTarget) return;
    setSubmittingReport(true);
    setFeedback(null);
    try {
      const { error: repErr } = await supabase.from('review_reports').insert({
        target_type: reportTarget.type,
        target_id: reportTarget.id,
        reporter_id: authUser.id,
        reason: reportReason,
        details: reportDetails.trim().slice(0, 1000) || null,
      });
      if (repErr) {
        if (repErr.code === '23505') {
          throw new Error(t('You have already reported this item.'));
        }
        throw repErr;
      }
      setReportTarget(null);
      setReportDetails('');
      setFeedback({ type: 'ok', text: t('Report submitted for moderation review.') });
      await fetchReviews();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || t('Failed to submit report.') });
    } finally {
      setSubmittingReport(false);
    }
  };

  const renderReplyBranch = (reviewId: string, replies: ReplyRow[], parentId: string | null, depth: number) => {
    const children = replies
      .filter((r) => r.parent_id === parentId)
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    if (children.length === 0) return null;

    return (
      <div
        style={{
          marginTop: '10px',
          marginInlineStart: depth > 0 ? '18px' : '0',
          paddingInlineStart: depth > 0 ? '12px' : '0',
          borderInlineStart: depth > 0 ? '1px solid var(--ms-border, rgba(128,128,128,0.28))' : 'none',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        {children.map((reply) => {
          const isOwn = Boolean(authUser && reply.user_id === authUser.id);
          const canNestFurther = (reply.depth || depth + 1) < 3;
          const isEditing = editingReplyId === reply.id;

          return (
            <div key={reply.id}>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
                <Avatar src={reply.avatar_url} name={reply.user_name} size={22} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ms-text-bright)' }}>
                        {reply.user_name}
                      </span>
                      {reply.is_publisher_reply && (
                        <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--ms-accent)' }}>
                          · {reply.is_verified_publisher ? t('Verified Publisher') : t('Publisher')}
                        </span>
                      )}
                      <span style={{ fontSize: '11px', color: 'var(--ms-text-faded)' }}>
                        · {formatDate(reply.created_at)}
                      </span>
                    </div>
                  </div>

                  {isEditing ? (
                    <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <textarea
                        value={editingReplyBody}
                        onChange={(e) => setEditingReplyBody(e.target.value)}
                        rows={2}
                        maxLength={2000}
                        style={{
                          width: '100%',
                          boxSizing: 'border-box',
                          background: 'var(--ms-bg-main)',
                          color: 'var(--ms-text-bright)',
                          border: '1px solid var(--ms-border)',
                          borderRadius: '4px',
                          padding: '6px 8px',
                          fontSize: '12px',
                          fontFamily: 'inherit',
                        }}
                      />
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          type="button"
                          onClick={() => handleSaveEditedReply(reply.id)}
                          style={{
                            background: 'var(--ms-accent)',
                            color: '#fff',
                            border: 'none',
                            borderRadius: '4px',
                            padding: '4px 10px',
                            fontSize: '11px',
                            cursor: 'pointer',
                          }}
                        >
                          {t('Save')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingReplyId(null)}
                          style={{
                            background: 'transparent',
                            color: 'var(--ms-text-faded)',
                            border: '1px solid var(--ms-border)',
                            borderRadius: '4px',
                            padding: '4px 10px',
                            fontSize: '11px',
                            cursor: 'pointer',
                          }}
                        >
                          {t('Cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ marginTop: '4px' }}>
                      <SafeMarkdownText text={reply.body} />
                    </div>
                  )}

                  {/* Reply action row */}
                  {!isEditing && (
                    <div style={{ display: 'flex', gap: '12px', marginTop: '5px', fontSize: '11px' }}>
                      {authUser && canNestFurther && (
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTarget({ reviewId, parentId: reply.id, label: reply.user_name });
                            setReplyDraft('');
                          }}
                          style={{ background: 'none', border: 'none', padding: 0, color: 'var(--ms-text-faded)', cursor: 'pointer', fontSize: '11px' }}
                        >
                          {t('Reply')}
                        </button>
                      )}
                      {isOwn && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingReplyId(reply.id);
                              setEditingReplyBody(reply.body);
                            }}
                            style={{ background: 'none', border: 'none', padding: 0, color: 'var(--ms-text-faded)', cursor: 'pointer', fontSize: '11px' }}
                          >
                            {t('Edit')}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSoftDeleteReply(reply.id)}
                            style={{ background: 'none', border: 'none', padding: 0, color: '#dc2626', cursor: 'pointer', fontSize: '11px' }}
                          >
                            {t('Delete')}
                          </button>
                        </>
                      )}
                      {authUser && !isOwn && (
                        <button
                          type="button"
                          onClick={() => setReportTarget({ type: 'reply', id: reply.id, label: reply.user_name })}
                          style={{ background: 'none', border: 'none', padding: 0, color: 'var(--ms-text-faded)', cursor: 'pointer', fontSize: '11px' }}
                        >
                          {t('Report')}
                        </button>
                      )}
                    </div>
                  )}

                  {renderReplyBranch(reviewId, replies, reply.id, depth + 1)}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* ── Summary & Action Bar ── */}
      <div
        style={{
          background: 'var(--ms-bg-sidebar)',
          border: '1px solid var(--ms-border, rgba(128,128,128,0.25))',
          borderRadius: '6px',
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                fontSize: '36px',
                fontWeight: 800,
                lineHeight: 1,
                color: 'var(--ms-text-bright)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {displayRating.toFixed(1)}
            </div>
            <div>
              <StarDisplay value={displayRating} size={15} />
              <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                {tn('{0} review', '{0} reviews', totalReviews, totalReviews)}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {/* Sort segmented control */}
            <div
              style={{
                display: 'inline-flex',
                border: '1px solid var(--ms-border)',
                borderRadius: '5px',
                overflow: 'hidden',
              }}
            >
              {(
                [
                  ['newest', t('Newest')],
                  ['highest', t('Top')],
                  ['lowest', t('Lowest')],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSortBy(key)}
                  style={{
                    padding: '5px 10px',
                    fontSize: '11px',
                    fontWeight: 600,
                    border: 'none',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    background: sortBy === key ? 'var(--ms-accent)' : 'transparent',
                    color: sortBy === key ? '#fff' : 'var(--ms-text-main)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            {authUser ? (
              <button
                type="button"
                onClick={openComposerForEditOrNew}
                style={{
                  background: 'var(--ms-accent)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '5px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {myReview ? t('Edit My Review') : t('Write a Review')}
              </button>
            ) : (
              <button
                type="button"
                disabled={isAuthenticating}
                onClick={() => signInWithGitHub()}
                style={{
                  background: 'var(--ms-accent)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '5px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  opacity: isAuthenticating ? 0.6 : 1,
                }}
              >
                {isAuthenticating ? t('Signing in…') : t('Sign in to Review')}
              </button>
            )}
          </div>
        </div>

        {/* Auth guidance + Web Store link + Report Extension */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            paddingTop: '10px',
            borderTop: '1px solid var(--ms-border-light, rgba(128,128,128,0.18))',
            fontSize: '12px',
            color: 'var(--ms-text-faded)',
          }}
        >
          <span>
            {authUser
              ? t('Signed in as {0}. Reviews sync directly with Mono Studio Store.', authUser.name)
              : t('Sign in to your Mono Studio account to rate, review, reply, or report.')}
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '12px' }}>
            {authUser && (
              <button
                type="button"
                onClick={() => setReportTarget({ type: 'extension', id: extensionId, label: extensionId })}
                style={{ background: 'none', border: 'none', padding: 0, color: 'var(--ms-text-faded)', cursor: 'pointer', fontSize: '11px' }}
              >
                {t('Report Extension')}
              </button>
            )}
            <button
              type="button"
              onClick={() => openExternal(reviewPageUrl)}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                color: 'var(--ms-accent)',
                cursor: 'pointer',
                fontSize: '11px',
                fontWeight: 500,
                whiteSpace: 'nowrap',
              }}
            >
              {t('Open on Web Store ↗')}
            </button>
          </div>
        </div>
      </div>

      {/* ── Feedback Banner ── */}
      {feedback && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '5px',
            fontSize: '12px',
            border: `1px solid ${feedback.type === 'ok' ? 'rgba(22,163,74,0.4)' : 'rgba(220,38,38,0.4)'}`,
            background: feedback.type === 'ok' ? 'rgba(22,163,74,0.1)' : 'rgba(220,38,38,0.1)',
            color: feedback.type === 'ok' ? '#16a34a' : '#dc2626',
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* ── Inline Review Composer ── */}
      {composerOpen && authUser && (
        <form
          onSubmit={handleSubmitReview}
          style={{
            background: 'var(--ms-bg-sidebar)',
            border: '1px solid var(--ms-accent)',
            borderRadius: '6px',
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <strong style={{ fontSize: '13px', color: 'var(--ms-text-bright)' }}>
              {myReview ? t('Edit Your Review') : t('Rate & Review')}
            </strong>
            {extensionVersion && (
              <span style={{ fontSize: '11px', color: 'var(--ms-text-faded)' }}>
                {t('Version v{0}', extensionVersion)}
              </span>
            )}
          </div>

          <StarPicker value={draftRating} onChange={setDraftRating} />

          <textarea
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            rows={4}
            maxLength={4000}
            placeholder={t('Share your experience (supports **bold**, *italic*, `code`, and https:// links)...')}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              background: 'var(--ms-bg-main)',
              color: 'var(--ms-text-bright)',
              border: '1px solid var(--ms-border)',
              borderRadius: '5px',
              padding: '8px 10px',
              fontSize: '13px',
              fontFamily: 'inherit',
              resize: 'vertical',
            }}
          />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <span style={{ fontSize: '11px', color: 'var(--ms-text-faded)' }}>
              {draftBody.length} / 4000
            </span>
            <div style={{ display: 'flex', gap: '8px' }}>
              {myReview && (
                <button
                  type="button"
                  onClick={() => handleSoftDeleteReview(myReview.id)}
                  style={{
                    background: 'transparent',
                    color: '#dc2626',
                    border: '1px solid rgba(220,38,38,0.4)',
                    borderRadius: '5px',
                    padding: '5px 10px',
                    fontSize: '12px',
                    cursor: 'pointer',
                  }}
                >
                  {t('Delete')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                style={{
                  background: 'transparent',
                  color: 'var(--ms-text-main)',
                  border: '1px solid var(--ms-border)',
                  borderRadius: '5px',
                  padding: '5px 10px',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                {t('Cancel')}
              </button>
              <button
                type="submit"
                disabled={submittingReview}
                style={{
                  background: 'var(--ms-accent)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '5px',
                  padding: '5px 14px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  opacity: submittingReview ? 0.6 : 1,
                }}
              >
                {submittingReview ? t('Saving…') : myReview ? t('Update Review') : t('Post Review')}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ── Inline Report Modal ── */}
      {reportTarget && authUser && (
        <form
          onSubmit={handleSubmitReport}
          style={{
            background: 'var(--ms-bg-sidebar)',
            border: '1px solid rgba(217,119,6,0.55)',
            borderRadius: '6px',
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <strong style={{ fontSize: '13px', color: 'var(--ms-text-bright)' }}>
            {t('Report {0}: {1}', reportTarget.type, reportTarget.label)}
          </strong>
          <select
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value as ReportReason)}
            style={{
              background: 'var(--ms-bg-main)',
              color: 'var(--ms-text-bright)',
              border: '1px solid var(--ms-border)',
              borderRadius: '5px',
              padding: '6px 8px',
              fontSize: '12px',
            }}
          >
            {REPORT_REASONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.label)}
              </option>
            ))}
          </select>
          <textarea
            value={reportDetails}
            onChange={(e) => setReportDetails(e.target.value)}
            rows={2}
            maxLength={1000}
            placeholder={t('Optional details for moderators...')}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              background: 'var(--ms-bg-main)',
              color: 'var(--ms-text-bright)',
              border: '1px solid var(--ms-border)',
              borderRadius: '5px',
              padding: '6px 8px',
              fontSize: '12px',
              fontFamily: 'inherit',
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setReportTarget(null)}
              style={{
                background: 'transparent',
                color: 'var(--ms-text-main)',
                border: '1px solid var(--ms-border)',
                borderRadius: '5px',
                padding: '5px 10px',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              {t('Cancel')}
            </button>
            <button
              type="submit"
              disabled={submittingReport}
              style={{
                background: '#d97706',
                color: '#fff',
                border: 'none',
                borderRadius: '5px',
                padding: '5px 12px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {submittingReport ? t('Submitting…') : t('Submit Report')}
            </button>
          </div>
        </form>
      )}

      {/* ── Loading / Error / Empty ── */}
      {isLoading && (
        <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--ms-text-faded)', fontSize: '13px' }}>
          {t('Loading reviews…')}
        </div>
      )}

      {!isLoading && error && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: '5px',
            border: '1px solid rgba(220,38,38,0.35)',
            background: 'rgba(220,38,38,0.08)',
            color: '#dc2626',
            fontSize: '12px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={fetchReviews}
            style={{ background: 'none', border: 'none', color: '#dc2626', textDecoration: 'underline', cursor: 'pointer', fontSize: '11px' }}
          >
            {t('Retry')}
          </button>
        </div>
      )}

      {!isLoading && !error && sortedReviews.length === 0 && (
        <div style={{ textAlign: 'center', padding: '28px 0', color: 'var(--ms-text-faded)', fontSize: '13px' }}>
          {t('No reviews yet. Be the first to rate this extension!')}
        </div>
      )}

      {/* ── Review Cards ── */}
      {!isLoading &&
        !error &&
        sortedReviews.map((rev) => {
          const isOwn = Boolean(authUser && rev.user_id === authUser.id);
          const isReplyingHere = replyTarget?.reviewId === rev.id;

          return (
            <div
              key={rev.id}
              style={{
                background: 'var(--ms-bg-sidebar)',
                border: '1px solid var(--ms-border, rgba(128,128,128,0.25))',
                borderRadius: '6px',
                padding: '14px 16px',
              }}
            >
              <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
                <Avatar src={rev.avatar_url} name={rev.user_name || 'U'} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ms-text-bright)' }}>
                        {rev.user_name || t('Mono Studio User')}
                      </span>
                      {rev.version && (
                        <span style={{ fontSize: '11px', color: 'var(--ms-text-faded)', fontFamily: 'monospace' }}>
                          · v{rev.version}
                        </span>
                      )}
                    </div>
                    <span style={{ fontSize: '11px', color: 'var(--ms-text-faded)' }}>{formatDate(rev.created_at)}</span>
                  </div>

                  <div style={{ marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <StarDisplay value={Number(rev.rating)} />
                    <span style={{ fontSize: '11px', color: 'var(--ms-text-faded)', fontVariantNumeric: 'tabular-nums' }}>
                      {Number(rev.rating).toFixed(1)}
                    </span>
                  </div>
                </div>
              </div>

              {rev.body && (
                <div style={{ marginTop: '10px' }}>
                  <SafeMarkdownText text={rev.body} />
                </div>
              )}

              {/* Actions */}
              <div style={{ display: 'flex', gap: '14px', marginTop: '10px', fontSize: '11px' }}>
                {authUser ? (
                  <button
                    type="button"
                    onClick={() => {
                      setReplyTarget({ reviewId: rev.id, parentId: null, label: rev.user_name });
                      setReplyDraft('');
                    }}
                    style={{ background: 'none', border: 'none', padding: 0, color: 'var(--ms-text-faded)', cursor: 'pointer', fontSize: '11px' }}
                  >
                    {t('Reply')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => signInWithGitHub()}
                    style={{ background: 'none', border: 'none', padding: 0, color: 'var(--ms-accent)', cursor: 'pointer', fontSize: '11px' }}
                  >
                    {t('Sign in to reply')}
                  </button>
                )}

                {isOwn && (
                  <>
                    <button
                      type="button"
                      onClick={openComposerForEditOrNew}
                      style={{ background: 'none', border: 'none', padding: 0, color: 'var(--ms-text-faded)', cursor: 'pointer', fontSize: '11px' }}
                    >
                      {t('Edit')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSoftDeleteReview(rev.id)}
                      style={{ background: 'none', border: 'none', padding: 0, color: '#dc2626', cursor: 'pointer', fontSize: '11px' }}
                    >
                      {t('Delete')}
                    </button>
                  </>
                )}

                {authUser && !isOwn && (
                  <button
                    type="button"
                    onClick={() => setReportTarget({ type: 'review', id: rev.id, label: rev.user_name })}
                    style={{ background: 'none', border: 'none', padding: 0, color: 'var(--ms-text-faded)', cursor: 'pointer', fontSize: '11px' }}
                  >
                    {t('Report')}
                  </button>
                )}
              </div>

              {/* Inline Reply Composer */}
              {isReplyingHere && authUser && (
                <form
                  onSubmit={handleSubmitReply}
                  style={{
                    marginTop: '10px',
                    paddingTop: '10px',
                    borderTop: '1px solid var(--ms-border-light, rgba(128,128,128,0.18))',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <div style={{ fontSize: '11px', color: 'var(--ms-text-faded)' }}>
                    {t('Replying to {0}', replyTarget.label)}
                  </div>
                  <textarea
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    rows={2}
                    maxLength={2000}
                    placeholder={t('Write a reply...')}
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      background: 'var(--ms-bg-main)',
                      color: 'var(--ms-text-bright)',
                      border: '1px solid var(--ms-border)',
                      borderRadius: '4px',
                      padding: '6px 8px',
                      fontSize: '12px',
                      fontFamily: 'inherit',
                    }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setReplyTarget(null)}
                      style={{
                        background: 'transparent',
                        color: 'var(--ms-text-faded)',
                        border: '1px solid var(--ms-border)',
                        borderRadius: '4px',
                        padding: '4px 10px',
                        fontSize: '11px',
                        cursor: 'pointer',
                      }}
                    >
                      {t('Cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={submittingReply || !replyDraft.trim()}
                      style={{
                        background: 'var(--ms-accent)',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '4px',
                        padding: '4px 12px',
                        fontSize: '11px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        opacity: submittingReply || !replyDraft.trim() ? 0.55 : 1,
                      }}
                    >
                      {submittingReply ? t('Posting…') : t('Post Reply')}
                    </button>
                  </div>
                </form>
              )}

              {/* Nested Reply Tree */}
              {rev.extension_replies.length > 0 && renderReplyBranch(rev.id, rev.extension_replies, null, 0)}
            </div>
          );
        })}
    </div>
  );
};