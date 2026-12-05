/**
 * VidTube CommentSection
 * Handles multilingual comments, backend sorting (most_relevant, most_liked, newest, oldest),
 * deduplicated pagination, real-time Socket.IO events + refresh fallback, and language preferences.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  MessageSquare,
  ArrowUpDown,
  ChevronDown,
  Loader2,
  RefreshCw,
  Languages
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import commentService from '../../services/commentService';
import socketService from '../../services/socketService';
import CommentInput from './CommentInput';
import CommentItem from './CommentItem';

const SORT_OPTIONS = [
  { value: 'most_relevant', label: 'Most relevant' },
  { value: 'most_liked', label: 'Most liked' },
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' }
];

export default function CommentSection({
  contentType = 'Video',
  contentId,
  commentsCount = 0
}) {
  const { user, isAuthenticated } = useAuth();

  const [comments, setComments] = useState([]);
  const [totalComments, setTotalComments] = useState(commentsCount);
  const [sort, setSort] = useState('most_relevant');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [error, setError] = useState(null);

  // Language configuration from backend
  const [supportedLanguages, setSupportedLanguages] = useState([]);
  const [defaultLanguage, setDefaultLanguage] = useState('en');

  useEffect(() => {
    if (commentsCount !== undefined && commentsCount !== null) {
      setTotalComments(commentsCount);
    }
  }, [commentsCount]);

  useEffect(() => {
    let isMounted = true;
    commentService
      .getLanguagesConfig()
      .then((res) => {
        if (!isMounted) return;
        const cfg = res?.data;
        if (cfg?.languages) setSupportedLanguages(cfg.languages);
        if (cfg?.defaultLanguage) setDefaultLanguage(cfg.defaultLanguage);
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, []);

  // Fetch comments (prevents duplicate IDs across pages)
  const fetchComments = useCallback(
    async (pageNum = 1, append = false, currentSort = sort) => {
      if (!contentId) return;
      if (pageNum === 1) setLoading(true);
      else setLoadingMore(true);
      setError(null);

      try {
        const res = await commentService.getComments(contentType, contentId, {
          page: pageNum,
          limit: 20,
          sort: currentSort
        });

        const newItems = res?.data?.comments || [];
        const pagination = res?.data?.pagination || {};

        setComments((prev) => {
          if (!append) return newItems;
          const seen = new Set(prev.map((c) => c._id));
          return [...prev, ...newItems.filter((c) => !seen.has(c._id))];
        });
        setPage(pagination.page || pageNum);
        setHasMore((pagination.page || pageNum) < (pagination.pages || 1));
        if (pagination.total !== undefined) {
          setTotalComments(pagination.total);
        }
      } catch (err) {
        console.error('Failed to load comments:', err);
        setError('Failed to load comments. Please try again.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [contentType, contentId, sort]
  );

  useEffect(() => {
    fetchComments(1, false, sort);
  }, [fetchComments, sort]);

  // Real-time Socket.IO room subscriptions (with polling fallback if disconnected)
  useEffect(() => {
    if (!contentId) return;

    const token = localStorage.getItem('vidtube_token') || localStorage.getItem('token');
    socketService.connect(token);
    socketService.joinContentRoom(contentType, contentId);

    const offAdded = socketService.onCommentAdded((newComment) => {
      if (newComment && !newComment.parentComment) {
        setComments((prev) => {
          if (prev.some((c) => c._id === newComment._id)) return prev;
          return [newComment, ...prev];
        });
        setTotalComments((prev) => prev + 1);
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
        setTotalComments((prev) => Math.max(0, prev - 1));
      }
    });

    const offReaction = socketService.onCommentReactionUpdated((payload) => {
      if (!payload?.commentId) return;
      setComments((prev) =>
        prev.map((c) =>
          c._id === payload.commentId
            ? { ...c, likesCount: payload.likesCount, dislikesCount: payload.dislikesCount }
            : c
        )
      );
    });

    const offModerated = socketService.onCommentModerated((payload) => {
      if (!payload?.commentId) return;
      setComments((prev) =>
        prev.flatMap((c) => {
          if (c._id !== payload.commentId) return [c];
          if (payload.isRemovedByModerator && (c.repliesCount || 0) === 0) {
            return [];
          }
          return [
            {
              ...c,
              moderationStatus: payload.moderationStatus,
              isRemovedByModerator: payload.isRemovedByModerator,
              content: payload.isRemovedByModerator
                ? '[This comment was removed by a moderator.]'
                : c.content
            }
          ];
        })
      );
    });

    return () => {
      socketService.leaveContentRoom(contentType, contentId);
      offAdded?.();
      offUpdated?.();
      offDeleted?.();
      offReaction?.();
      offModerated?.();
    };
  }, [contentType, contentId]);

  const handleCreateComment = async (text, extraPayload = {}) => {
    const res = await commentService.createComment(contentType, contentId, {
      text,
      ...extraPayload
    });
    const created = res?.data?.comment || res?.data;
    if (created) {
      setComments((prev) => {
        if (prev.some((c) => c._id === created._id)) return prev;
        return [created, ...prev];
      });
      setTotalComments((prev) => prev + 1);
    }
    return created;
  };

  const handleDeleteComment = (commentId) => {
    setComments((prev) => prev.filter((c) => c._id !== commentId));
    setTotalComments((prev) => Math.max(0, prev - 1));
  };

  const handleUpdateComment = (updatedComment) => {
    setComments((prev) =>
      prev.map((c) => (c._id === updatedComment._id ? { ...c, ...updatedComment } : c))
    );
  };

  const handleSortChange = (newSort) => {
    setIsSortOpen(false);
    if (sort !== newSort) {
      setSort(newSort);
    }
  };

  const activeSortLabel = SORT_OPTIONS.find((s) => s.value === sort)?.label || 'Most relevant';
  const activeLangCode = (user?.preferredLanguage || defaultLanguage || 'en').toUpperCase();

  return (
    <div className="w-full mt-6 pt-6 border-t border-neutral-200 dark:border-neutral-800">
      {/* Header: Total Comments, Sort By & Preferred Language Link */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-4 sm:gap-6 flex-wrap">
          <h2 className="text-lg sm:text-xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
            {Number(totalComments || 0).toLocaleString()} Comments
          </h2>

          {/* Sort Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsSortOpen((prev) => !prev)}
              aria-haspopup="listbox"
              aria-expanded={isSortOpen}
              className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] py-1.5 px-2.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            >
              <ArrowUpDown className="w-4 h-4" />
              <span>{activeSortLabel}</span>
              <ChevronDown className="w-3.5 h-3.5 text-neutral-500" />
            </button>

            {isSortOpen && (
              <div
                role="listbox"
                aria-label="Sort comments"
                className="absolute left-0 mt-1.5 w-48 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#242424] shadow-xl z-20 py-1.5"
              >
                {SORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={sort === opt.value}
                    onClick={() => handleSortChange(opt.value)}
                    className={`w-full text-left px-4 py-2 text-xs sm:text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors ${
                      sort === opt.value
                        ? 'font-bold text-[#FF0033]'
                        : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-neutral-500">
          {isAuthenticated && (
            <Link
              to="/profile"
              title="Change preferred translation language"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-300 transition"
            >
              <Languages className="w-3.5 h-3.5" />
              <span>Translate lang: {activeLangCode}</span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => fetchComments(1, false, sort)}
            aria-label="Refresh comments"
            title="Refresh comments"
            className="p-1.5 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Top Comment Input */}
      <div className="mb-8">
        <CommentInput
          onSubmit={handleCreateComment}
          placeholder="Add a comment... Use @ to mention someone"
          autoFocus={false}
        />
      </div>

      {/* Error Banner */}
      {error && (
        <div className="p-3 mb-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs sm:text-sm flex items-center justify-between">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => fetchComments(1, false, sort)}
            className="font-semibold underline hover:opacity-80"
          >
            Retry
          </button>
        </div>
      )}

      {/* Comment List */}
      {loading ? (
        <div className="space-y-6 animate-pulse">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="flex gap-4">
              <div className="w-10 h-10 rounded-full bg-neutral-200 dark:bg-neutral-800 flex-shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 bg-neutral-200 dark:bg-neutral-800 rounded w-1/4" />
                <div className="h-4 bg-neutral-200 dark:bg-neutral-800 rounded w-3/4" />
                <div className="h-3 bg-neutral-200 dark:bg-neutral-800 rounded w-1/6" />
              </div>
            </div>
          ))}
        </div>
      ) : comments.length === 0 ? (
        <div className="text-center py-12 px-4 rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/40">
          <MessageSquare className="w-10 h-10 text-neutral-400 mx-auto mb-3 opacity-60" />
          <h3 className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] mb-1">No comments yet</h3>
          <p className="text-xs sm:text-sm text-neutral-500">
            Be the first to share what you think in any language!
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {comments.map((comment) => (
            <CommentItem
              key={comment._id}
              comment={comment}
              contentType={contentType}
              contentId={contentId}
              defaultLanguage={defaultLanguage}
              supportedLanguages={supportedLanguages}
              onCommentDeleted={handleDeleteComment}
              onCommentUpdated={handleUpdateComment}
            />
          ))}

          {/* Load More Button */}
          {hasMore && (
            <div className="pt-4 text-center">
              <button
                type="button"
                onClick={() => fetchComments(page + 1, true, sort)}
                disabled={loadingMore}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs sm:text-sm font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] transition-colors disabled:opacity-50"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-neutral-500" />
                    <span>Loading more comments...</span>
                  </>
                ) : (
                  <span>Load more comments</span>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
