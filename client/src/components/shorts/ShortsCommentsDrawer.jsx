/**
 * VidTube Shorts Slide-Over Comments Drawer
 * Full parity with Watch Page Commenting: Multilingual, Translation, @Mentions,
 * Likes/Dislikes, Replies, Sorting, Time-Limited Edit/Delete, and Reporting.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { X, MessageSquare, Loader2, ArrowUpDown, Languages } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import commentService from '../../services/commentService';
import socketService from '../../services/socketService';
import {
  DEFAULT_SUPPORTED_LANGUAGES,
  loadGuestPreferredLanguage,
  saveGuestPreferredLanguage
} from '../../utils/languagePreferences';
import CommentInput from '../comments/CommentInput';
import CommentItem from '../comments/CommentItem';

const SORT_OPTIONS = [
  { value: 'most_relevant', label: 'Most relevant' },
  { value: 'most_liked', label: 'Most liked' },
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' }
];

export const ShortsCommentsDrawer = ({
  isOpen = false,
  onClose,
  shortId,
  commentsCount = 0
}) => {
  const { user, isAuthenticated, updateProfile } = useAuth();
  const [comments, setComments] = useState([]);
  const [totalCount, setTotalCount] = useState(commentsCount);
  const [sort, setSort] = useState('most_relevant');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [supportedLanguages, setSupportedLanguages] = useState(DEFAULT_SUPPORTED_LANGUAGES);
  const [defaultLanguage, setDefaultLanguage] = useState('en');
  const [preferredLanguage, setPreferredLanguage] = useState(() =>
    (user?.preferredLanguage || loadGuestPreferredLanguage(DEFAULT_SUPPORTED_LANGUAGES) || 'en').toLowerCase()
  );

  useEffect(() => {
    if (isAuthenticated && user?.preferredLanguage) {
      setPreferredLanguage(user.preferredLanguage.toLowerCase());
    }
  }, [isAuthenticated, user?.preferredLanguage]);

  const handleChangeLanguage = async (nextLang) => {
    const normalized = String(nextLang || 'en').toLowerCase();
    setPreferredLanguage(normalized);
    saveGuestPreferredLanguage(normalized);
    if (isAuthenticated && updateProfile) {
      await updateProfile({ preferredLanguage: normalized }).catch(() => {});
    }
  };

  useEffect(() => {
    if (commentsCount !== undefined && commentsCount !== null) {
      setTotalCount(commentsCount);
    }
  }, [commentsCount]);

  useEffect(() => {
    if (!isOpen) return;
    commentService
      .getLanguagesConfig()
      .then((res) => {
        if (res?.data?.languages) setSupportedLanguages(res.data.languages);
        if (res?.data?.defaultLanguage) setDefaultLanguage(res.data.defaultLanguage);
      })
      .catch(() => {});
  }, [isOpen]);

  const fetchComments = useCallback(
    async (pageNum = 1, append = false, currentSort = sort) => {
      if (!shortId || !isOpen) return;
      if (pageNum === 1) setLoading(true);
      else setLoadingMore(true);
      setError(null);

      try {
        const res = await commentService.getComments('Short', shortId, {
          page: pageNum,
          limit: 20,
          sort: currentSort
        });
        const items = res?.data?.comments || [];
        const pagination = res?.data?.pagination || {};

        setComments((prev) => {
          if (!append) return items;
          const seen = new Set(prev.map((c) => c._id));
          return [...prev, ...items.filter((c) => !seen.has(c._id))];
        });
        setPage(pagination.page || pageNum);
        setHasMore((pagination.page || pageNum) < (pagination.pages || 1));
        if (pagination.total !== undefined) {
          setTotalCount(pagination.total);
        }
      } catch (err) {
        console.error('Failed to load Short comments:', err);
        setError('Could not load comments.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [shortId, isOpen, sort]
  );

  useEffect(() => {
    fetchComments(1, false, sort);
  }, [fetchComments, sort]);

  // Real-time Socket.IO room subscription
  useEffect(() => {
    if (!shortId || !isOpen) return;

    const token = localStorage.getItem('vidtube_token') || localStorage.getItem('token');
    socketService.connect(token);
    socketService.joinContentRoom('Short', shortId);

    const offAdded = socketService.onCommentAdded((newComment) => {
      if (newComment && !newComment.parentComment) {
        setComments((prev) => {
          if (prev.some((c) => c._id === newComment._id)) return prev;
          return [newComment, ...prev];
        });
        setTotalCount((c) => c + 1);
      }
    });

    const offUpdated = socketService.onCommentUpdated((updated) => {
      if (!updated?._id) return;
      setComments((prev) =>
        prev.map((c) => (c._id === updated._id ? { ...c, ...updated } : c))
      );
    });

    const offDeleted = socketService.onCommentDeleted((payload) => {
      if (!payload?.commentId) return;
      if (payload.softDeletedWithReplies) {
        setComments((prev) =>
          prev.map((c) =>
            c._id === payload.commentId
              ? {
                  ...c,
                  isDeleted: true,
                  content: payload.placeholder || 'This comment has been deleted.',
                  text: payload.placeholder || 'This comment has been deleted.',
                  user: null,
                  channel: null,
                  canEdit: false,
                  canDelete: false
                }
              : c
          )
        );
      } else if (!payload.parentComment) {
        setComments((prev) => prev.filter((c) => c._id !== payload.commentId));
        setTotalCount((c) => Math.max(0, c - 1));
      }
    });

    return () => {
      socketService.leaveContentRoom('Short', shortId);
      offAdded?.();
      offUpdated?.();
      offDeleted?.();
    };
  }, [shortId, isOpen]);

  const handleAddComment = async (text, extraPayload = {}) => {
    const res = await commentService.createComment('Short', shortId, {
      text,
      ...extraPayload
    });
    const created = res?.data?.comment || res?.data;
    if (created) {
      setComments((prev) => {
        if (prev.some((c) => c._id === created._id)) return prev;
        return [created, ...prev];
      });
      setTotalCount((c) => c + 1);
    }
    return created;
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-xs transition-opacity"
      />

      <div className="relative z-10 w-full max-w-md h-full bg-white dark:bg-[#181818] shadow-2xl flex flex-col text-[#0f0f0f] dark:text-[#f1f1f1]">
        {/* Header with Count + Sort */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-neutral-200 dark:border-neutral-800 gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold">Comments</h3>
            <span className="text-xs text-neutral-500 font-medium">
              {Number(totalCount || 0).toLocaleString()}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-[11px]">
              <Languages className="w-3 h-3 text-blue-600 dark:text-blue-400" />
              <select
                aria-label="Preferred Short translation language"
                value={preferredLanguage}
                onChange={(e) => handleChangeLanguage(e.target.value)}
                className="bg-transparent text-[11px] font-medium focus:outline-none dark:bg-neutral-800"
              >
                {supportedLanguages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.code.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1 text-xs">
              <ArrowUpDown className="w-3.5 h-3.5 text-neutral-500" />
              <select
                aria-label="Sort Short comments"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                className="bg-transparent text-xs font-medium focus:outline-none dark:bg-[#181818]"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close comments"
              className="p-1.5 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Comments Scrollable Feed */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-16 gap-2 text-neutral-400">
              <Loader2 className="w-6 h-6 animate-spin text-[#FF0033]" />
              <span className="text-xs">Loading comments...</span>
            </div>
          ) : error ? (
            <div className="text-center py-12 text-red-500 text-sm">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => fetchComments(1, false, sort)}
                className="mt-2 text-xs font-semibold underline"
              >
                Retry
              </button>
            </div>
          ) : comments.length === 0 ? (
            <div className="text-center py-16 text-neutral-400">
              <MessageSquare className="w-10 h-10 mx-auto mb-2 opacity-40" />
              <p className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">
                No comments yet
              </p>
              <p className="text-xs">Be the first to comment on this Short!</p>
            </div>
          ) : (
            <>
              {comments.map((comment) => (
                <CommentItem
                  key={comment._id}
                  comment={comment}
                  contentType="Short"
                  contentId={shortId}
                  preferredLanguage={preferredLanguage}
                  defaultLanguage={defaultLanguage}
                  supportedLanguages={supportedLanguages}
                  onCommentUpdated={(updated) =>
                    setComments((prev) =>
                      prev.map((c) => (c._id === updated._id ? { ...c, ...updated } : c))
                    )
                  }
                  onCommentDeleted={(deletedId) => {
                    setComments((prev) => prev.filter((c) => c._id !== deletedId));
                    setTotalCount((c) => Math.max(0, c - 1));
                  }}
                />
              ))}

              {hasMore && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => fetchComments(page + 1, true, sort)}
                    className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                  >
                    {loadingMore ? 'Loading...' : 'Load more comments'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Rich Comment Input Footer */}
        <div className="p-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#121212]">
          <CommentInput
            onSubmit={handleAddComment}
            placeholder="Add a comment... Use @ to mention"
            buttonLabel="Send"
            isReply
          />
        </div>
      </div>
    </div>
  );
};

export default ShortsCommentsDrawer;
