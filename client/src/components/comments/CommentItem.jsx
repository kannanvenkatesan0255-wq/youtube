/**
 * Individual Comment / Reply Card Component
 * Supports clickable profile links, opt-in public location, detected language badge,
 * real-time backend translation toggle + retry on failure, @mentions, likes/dislikes,
 * progressive replies, time-limited editing with 409 concurrency resolution,
 * edit history inspector, soft-deleted parent tombstones, and reporting dialog.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  ThumbsUp,
  ThumbsDown,
  MoreVertical,
  Edit2,
  Trash2,
  Flag,
  Languages,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  MapPin,
  History,
  Loader2,
  AlertCircle,
  X
} from 'lucide-react';
import Avatar from '../common/Avatar';
import CommentInput from './CommentInput';
import MentionText from './MentionText';
import ReportCommentModal from './ReportCommentModal';
import commentService from '../../services/commentService';
import { useAuth } from '../../context/AuthContext';
import { formatTimeAgo, formatExactDateTime, formatViews } from '../../utils/formatters';
import {
  DEFAULT_SUPPORTED_LANGUAGES,
  getLanguageMeta
} from '../../utils/languagePreferences';

export const CommentItem = ({
  comment,
  contentType = 'Video',
  contentId,
  preferredLanguage,
  defaultLanguage = 'en',
  supportedLanguages = DEFAULT_SUPPORTED_LANGUAGES,
  onCommentUpdated,
  onCommentDeleted,
  onUpdate,
  onDelete,
  isReply = false
}) => {
  const { user, isAuthenticated } = useAuth();
  const handleUpdateCallback = onCommentUpdated || onUpdate;
  const handleDeleteCallback = onCommentDeleted || onDelete;
  const langList = supportedLanguages?.length ? supportedLanguages : DEFAULT_SUPPORTED_LANGUAGES;

  const [isEditing, setIsEditing] = useState(false);
  const [editConflictComment, setEditConflictComment] = useState(null);
  const [editDraftText, setEditDraftText] = useState(comment.content || '');
  const [showReplyInput, setShowReplyInput] = useState(false);
  const [showReplies, setShowReplies] = useState(Boolean(comment.isDeleted && comment.repliesCount > 0));
  const [replies, setReplies] = useState([]);
  const [repliesPage, setRepliesPage] = useState(1);
  const [repliesHasMore, setRepliesHasMore] = useState(false);
  const [isLoadingReplies, setIsLoadingReplies] = useState(false);
  const [repliesLoaded, setRepliesLoaded] = useState(false);
  const [showMenu, setShowMenu] = useState(false);

  // Translation State (Never mutates original comment text)
  const preferredLang = (preferredLanguage || user?.preferredLanguage || defaultLanguage || 'en').toLowerCase();
  const translationCacheRef = React.useRef({});
  const [translationState, setTranslationState] = useState({
    translatedText: null,
    sourceLanguage: comment.detectedLanguage || 'en',
    targetLanguage: preferredLang,
    provider: '',
    showingTranslated: false,
    loading: false,
    error: ''
  });
  const [selectedTranslateTarget, setSelectedTranslateTarget] = useState(preferredLang);

  // Report & Edit History Modals
  const [showReportModal, setShowReportModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [editHistory, setEditHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Reaction State
  const [userReaction, setUserReaction] = useState(comment.userReaction || null);
  const [likesCount, setLikesCount] = useState(comment.likesCount || 0);
  const [dislikesCount, setDislikesCount] = useState(comment.dislikesCount || 0);

  // Keep synced with incoming real-time/prop updates & clear stale translations if comment text changed
  useEffect(() => {
    setUserReaction(comment.userReaction || null);
    setLikesCount(comment.likesCount || 0);
    setDislikesCount(comment.dislikesCount || 0);
    if (!isEditing) {
      setEditDraftText(comment.content || '');
    }
    translationCacheRef.current = {};
    setTranslationState((prev) => ({
      ...prev,
      translatedText: null,
      showingTranslated: false,
      error: ''
    }));
  }, [comment.content, comment.likesCount, comment.dislikesCount, comment.userReaction, comment.version, isEditing]);

  // Reset or swap displayed translation whenever user changes global preferred language
  useEffect(() => {
    setSelectedTranslateTarget(preferredLang);
    setTranslationState((prev) => {
      const cached = translationCacheRef.current[preferredLang];
      if (cached) {
        return {
          ...prev,
          translatedText: cached.translatedText,
          sourceLanguage: cached.sourceLanguage,
          targetLanguage: preferredLang,
          provider: cached.provider,
          error: ''
        };
      }
      if (prev.targetLanguage !== preferredLang) {
        return {
          ...prev,
          translatedText: null,
          targetLanguage: preferredLang,
          showingTranslated: false,
          error: ''
        };
      }
      return prev;
    });
  }, [preferredLang]);

  const isDeleted = Boolean(comment.isDeleted);
  const isRemovedByModerator = Boolean(comment.isRemovedByModerator || comment.moderationStatus === 'removed');
  const isTombstone = isDeleted || isRemovedByModerator;

  const authorObj = comment.user && typeof comment.user === 'object' ? comment.user : null;
  const authorName = isDeleted
    ? 'Deleted Comment'
    : authorObj?.name || authorObj?.username || comment.channel?.name || 'VidTube User';
  const authorUsername = authorObj?.username || comment.channel?.handle?.replace(/^@/, '') || '';
  const authorAvatar = isDeleted ? '' : authorObj?.avatar || comment.channel?.avatar || '';
  const authorLocation = !isDeleted && authorObj?.publicLocation ? authorObj.publicLocation : '';
  const profileLink = authorUsername ? `/channel/@${authorUsername}` : '#';

  const isPrivileged = user && ['admin', 'super_admin', 'moderator'].includes(user.role);
  const isAuthor = Boolean(
    user && authorObj && (String(user._id) === String(authorObj._id) || String(user.id) === String(authorObj._id))
  );

  // Edit / Delete eligibility computed from backend or fallback 15-min window check
  const canEdit =
    !isTombstone &&
    (comment.canEdit !== undefined
      ? comment.canEdit
      : isAuthor && Date.now() - new Date(comment.createdAt).getTime() <= 15 * 60 * 1000);
  const canDelete =
    !isDeleted &&
    (comment.canDelete !== undefined
      ? comment.canDelete
      : isPrivileged || (isAuthor && Date.now() - new Date(comment.createdAt).getTime() <= 15 * 60 * 1000));

  // Load Replies (paginated)
  const fetchReplies = useCallback(
    async (pageNum = 1, append = false) => {
      try {
        setIsLoadingReplies(true);
        const res = await commentService.getReplies(comment._id, { page: pageNum, limit: 15 });
        const list = res?.data?.replies || res?.replies || [];
        const pag = res?.data?.pagination || {};

        setReplies((prev) => {
          if (!append) return list;
          const seen = new Set(prev.map((r) => r._id));
          return [...prev, ...list.filter((r) => !seen.has(r._id))];
        });
        setRepliesPage(pag.page || pageNum);
        setRepliesHasMore((pag.page || pageNum) < (pag.pages || 1));
        setRepliesLoaded(true);
      } catch (err) {
        console.error('Failed to load replies:', err);
      } finally {
        setIsLoadingReplies(false);
      }
    },
    [comment._id]
  );

  // Auto-load replies if parent was deleted cleanly and has replies
  useEffect(() => {
    if (comment.isDeleted && comment.repliesCount > 0 && !repliesLoaded && !isReply) {
      fetchReplies(1, false);
    }
  }, [comment.isDeleted, comment.repliesCount, repliesLoaded, isReply, fetchReplies]);

  const handleToggleReplies = async () => {
    if (!showReplies && !repliesLoaded) {
      await fetchReplies(1, false);
    }
    setShowReplies((prev) => !prev);
  };

  // Reaction Handler with optimistic UI + atomic rollback
  const handleReaction = async (reactionType) => {
    if (!isAuthenticated) {
      alert('Please sign in to react to comments.');
      return;
    }
    if (isTombstone) return;

    const prevReaction = userReaction;
    const prevLikes = likesCount;
    const prevDislikes = dislikesCount;

    let nextReaction = null;
    let nextLikes = prevLikes;
    let nextDislikes = prevDislikes;

    if (prevReaction === reactionType) {
      nextReaction = null;
      if (reactionType === 'like') nextLikes = Math.max(0, nextLikes - 1);
      if (reactionType === 'dislike') nextDislikes = Math.max(0, nextDislikes - 1);
    } else {
      nextReaction = reactionType;
      if (reactionType === 'like') {
        nextLikes += 1;
        if (prevReaction === 'dislike') nextDislikes = Math.max(0, nextDislikes - 1);
      } else {
        nextDislikes += 1;
        if (prevReaction === 'like') nextLikes = Math.max(0, nextLikes - 1);
      }
    }

    setUserReaction(nextReaction);
    setLikesCount(nextLikes);
    setDislikesCount(nextDislikes);

    try {
      const res = await commentService.reactToComment(comment._id, reactionType);
      const rData = res?.data?.data || res?.data || res;
      if (rData) {
        setUserReaction(rData.userReaction);
        if (typeof rData.likesCount === 'number') setLikesCount(rData.likesCount);
        if (typeof rData.dislikesCount === 'number') setDislikesCount(rData.dislikesCount);
      }
    } catch {
      setUserReaction(prevReaction);
      setLikesCount(prevLikes);
      setDislikesCount(prevDislikes);
    }
  };

  // Translate / Toggle Original
  const handleTranslate = async (overrideTarget = null, forceTranslate = false) => {
    const targetLang = (overrideTarget || selectedTranslateTarget || preferredLang || 'en').toLowerCase();
    const cachedForLang = translationCacheRef.current[targetLang];

    if (cachedForLang && !forceTranslate) {
      setTranslationState((prev) => ({
        ...prev,
        translatedText: cachedForLang.translatedText,
        sourceLanguage: cachedForLang.sourceLanguage,
        targetLanguage: targetLang,
        provider: cachedForLang.provider,
        showingTranslated: prev.targetLanguage === targetLang ? !prev.showingTranslated : true,
        error: ''
      }));
      return;
    }

    setTranslationState((prev) => ({
      ...prev,
      loading: true,
      error: ''
    }));

    try {
      const shouldForce =
        forceTranslate ||
        Boolean(comment.isUncertainLanguage || comment.isMixedLanguage || comment.isThanglish);
      const res = await commentService.translateComment(comment._id, targetLang, {
        force: shouldForce
      });
      const tData = res?.data || res;

      if (tData?.translatedText !== undefined) {
        const entry = {
          translatedText: tData.translatedText,
          sourceLanguage: tData.sourceLanguage || comment.detectedLanguage || 'en',
          targetLanguage: tData.targetLanguage || targetLang,
          provider: tData.provider || 'provider',
          sameLanguage: Boolean(tData.sameLanguage)
        };
        translationCacheRef.current = {
          ...translationCacheRef.current,
          [targetLang]: entry
        };
        setTranslationState({
          ...entry,
          showingTranslated: true,
          loading: false,
          error: ''
        });
      } else {
        throw new Error('Invalid translation response');
      }
    } catch (err) {
      const status = err.response?.status;
      const rawMsg = err.response?.data?.message || err.message || '';
      const friendlyMsg =
        status === 503
          ? 'Translation is currently unavailable. Please try again later.'
          : status === 429
            ? 'Too many translation requests. Please wait a moment.'
            : rawMsg || 'Unable to translate this comment right now.';
      setTranslationState((prev) => ({
        ...prev,
        loading: false,
        showingTranslated: false,
        error: friendlyMsg
      }));
    }
  };

  // Reply submission
  const handleAddReply = async (text, extraPayload = {}) => {
    const res = await commentService.replyToComment(comment._id, {
      text,
      ...extraPayload
    });
    const newReply = res?.data?.comment || res?.data;
    if (newReply) {
      setReplies((prev) => [...prev, newReply]);
      setShowReplies(true);
      setShowReplyInput(false);
      setRepliesLoaded(true);
      if (handleUpdateCallback) {
        handleUpdateCallback({
          ...comment,
          repliesCount: (comment.repliesCount || 0) + 1
        });
      }
    }
  };

  // Save Edit (with Optimistic Concurrency version check)
  const handleSaveEdit = async (newText) => {
    try {
      setEditConflictComment(null);
      const res = await commentService.updateComment(comment._id, {
        text: newText,
        version: comment.version || 1
      });
      const updated = res?.data?.comment || res?.data;
      if (updated) {
        setIsEditing(false);
        if (handleUpdateCallback) {
          handleUpdateCallback(updated);
        }
      }
    } catch (err) {
      const errCode = err.response?.data?.code;
      const latest = err.response?.data?.meta?.latestComment;
      if (err.response?.status === 409 && errCode === 'EDIT_CONFLICT' && latest) {
        setEditConflictComment(latest);
      }
      throw err;
    }
  };

  const handleReloadLatestForEdit = () => {
    if (editConflictComment) {
      if (handleUpdateCallback) {
        handleUpdateCallback(editConflictComment);
      }
      setEditDraftText(editConflictComment.content || '');
      setEditConflictComment(null);
    }
  };

  // Delete Comment
  const handleDeleteComment = async () => {
    if (!window.confirm('Delete this comment?')) return;
    try {
      const res = await commentService.deleteComment(comment._id);
      const result = res?.data || {};
      if (result.preservedReplies && handleUpdateCallback) {
        handleUpdateCallback({
          ...comment,
          isDeleted: true,
          content: 'This comment has been deleted.',
          text: 'This comment has been deleted.',
          user: null,
          channel: null,
          canEdit: false,
          canDelete: false
        });
      } else if (handleDeleteCallback) {
        handleDeleteCallback(comment._id);
      }
    } catch (err) {
      alert(err.response?.data?.message || err.message || 'Failed to delete comment.');
    }
  };

  // Load Edit History
  const handleOpenHistory = async () => {
    setShowMenu(false);
    setShowHistoryModal(true);
    setLoadingHistory(true);
    try {
      const res = await commentService.getCommentHistory(comment._id);
      setEditHistory(res?.data?.editHistory || []);
    } catch {
      setEditHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  };

  const detectedLangCode = (comment.detectedLanguage || 'en').toLowerCase();
  const detectedLangUpper = detectedLangCode.toUpperCase();
  const targetLangMeta = getLanguageMeta(selectedTranslateTarget, langList);
  const sourceLangMeta = getLanguageMeta(translationState.sourceLanguage || detectedLangCode, langList);
  const canAutoOfferTranslate =
    comment.hasTranslatableText !== false &&
    (detectedLangCode !== selectedTranslateTarget ||
      Boolean(comment.isUncertainLanguage || comment.isMixedLanguage || comment.isThanglish));

  return (
    <div
      id={`comment-${comment._id}`}
      className={`group flex gap-3 text-xs sm:text-sm ${
        isReply ? 'mt-3 pl-3 border-l-2 border-neutral-200 dark:border-neutral-800' : ''
      }`}
    >
      {isDeleted ? (
        <div className="w-8 h-8 rounded-full bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center text-neutral-400 text-xs shrink-0">
          ?
        </div>
      ) : (
        <Link to={profileLink} className="shrink-0 focus:outline-none">
          <Avatar
            src={authorAvatar}
            name={authorName}
            size={isReply ? 'xs' : 'sm'}
            className="mt-0.5 hover:opacity-90 transition"
          />
        </Link>
      )}

      <div className="flex-1 min-w-0">
        {/* Comment Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {isDeleted ? (
              <span className="font-semibold text-neutral-500 dark:text-neutral-400 italic text-xs">
                [Deleted user]
              </span>
            ) : (
              <Link
                to={profileLink}
                className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] hover:underline truncate max-w-[180px]"
              >
                {authorUsername ? `@${authorUsername}` : authorName}
              </Link>
            )}

            {!isDeleted && comment.channel?.isVerified && (
              <CheckCircle2
                className="w-3.5 h-3.5 text-neutral-500 shrink-0"
                aria-label="Verified creator"
              />
            )}

            {/* Public Location Badge (Strict opt-in only) */}
            {authorLocation && (
              <span
                title={`Public location: ${authorLocation}`}
                className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400"
              >
                <MapPin className="w-2.5 h-2.5" />
                {authorLocation}
              </span>
            )}

            {/* Detected Original Language Pill */}
            {!isTombstone && comment.detectedLanguage && comment.detectedLanguage !== 'und' && (
              <span
                title={`Original language: ${detectedLangUpper}`}
                className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 font-medium"
              >
                {detectedLangUpper}
              </span>
            )}

            {/* Relative Timestamp with Exact Date-Time Tooltip */}
            <time
              dateTime={comment.createdAt}
              title={formatExactDateTime(comment.createdAt)}
              aria-label={`Posted ${formatExactDateTime(comment.createdAt)}`}
              className="text-[11px] text-neutral-500 cursor-default"
            >
              {formatTimeAgo(comment.createdAt)}
            </time>

            {comment.isEdited && !isTombstone && (
              <span
                title={comment.editedAt ? `Edited ${formatExactDateTime(comment.editedAt)}` : 'Edited'}
                className="text-[10px] text-neutral-400 font-medium"
              >
                (edited)
              </span>
            )}

            {comment.moderationStatus === 'flagged' && isPrivileged && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400 font-semibold uppercase">
                Flagged
              </span>
            )}
          </div>

          {/* More Actions Menu */}
          {!isEditing && (isAuthenticated || canEdit || canDelete) && !isDeleted && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowMenu((prev) => !prev)}
                aria-label="More comment actions"
                className="p-1 rounded-full text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition"
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              {showMenu && (
                <div className="absolute right-0 top-6 z-20 w-40 bg-white dark:bg-[#282828] border border-neutral-200 dark:border-neutral-700 rounded-xl shadow-xl py-1 text-xs text-[#0f0f0f] dark:text-[#f1f1f1]">
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditDraftText(comment.content);
                        setIsEditing(true);
                        setShowMenu(false);
                      }}
                      className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-neutral-100 dark:hover:bg-neutral-700/60 text-left"
                    >
                      <Edit2 className="w-3.5 h-3.5" /> Edit
                    </button>
                  )}

                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        handleDeleteComment();
                      }}
                      className="w-full px-3 py-1.5 flex items-center gap-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 text-left"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  )}

                  {comment.isEdited && (isAuthor || isPrivileged) && (
                    <button
                      type="button"
                      onClick={handleOpenHistory}
                      className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-neutral-100 dark:hover:bg-neutral-700/60 text-left"
                    >
                      <History className="w-3.5 h-3.5" /> Edit history
                    </button>
                  )}

                  {!isTombstone && comment.hasTranslatableText !== false && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        handleTranslate(selectedTranslateTarget, true);
                      }}
                      className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-neutral-100 dark:hover:bg-neutral-700/60 text-left"
                    >
                      <Languages className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      Translate to {targetLangMeta.name}
                    </button>
                  )}

                  {isAuthenticated && !isTombstone && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        setShowReportModal(true);
                      }}
                      className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-neutral-100 dark:hover:bg-neutral-700/60 text-left"
                    >
                      <Flag className="w-3.5 h-3.5 text-amber-500" /> Report
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Comment Body or Inline Edit */}
        {isEditing ? (
          <div className="mt-2">
            <CommentInput
              initialText={editDraftText}
              onSubmit={handleSaveEdit}
              buttonLabel="Save"
              onCancel={() => {
                setIsEditing(false);
                setEditConflictComment(null);
              }}
              conflictInfo={editConflictComment}
              onReloadLatest={handleReloadLatestForEdit}
              autoFocus
              isReply
            />
          </div>
        ) : isTombstone ? (
          <p className="mt-1 text-neutral-500 dark:text-neutral-400 italic text-xs sm:text-sm">
            {comment.content}
          </p>
        ) : (
          <div className="mt-1">
            {/* Original comment always remains visible */}
            <p className="text-[#0f0f0f] dark:text-[#e5e5e5] leading-relaxed text-xs sm:text-sm whitespace-pre-wrap break-words">
              <MentionText text={comment.content} mentions={comment.mentions} />
            </p>

            {/* Translated comment displayed cleanly below original */}
            {translationState.showingTranslated && translationState.translatedText && (
              <div className="mt-2 rounded-xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200/70 dark:border-blue-900/40 px-3 py-2">
                <div className="flex items-center justify-between gap-2 text-[11px] text-blue-700 dark:text-blue-300 mb-1">
                  <span className="font-medium">
                    Translated to {targetLangMeta.name} ({targetLangMeta.nativeName})
                    {translationState.sourceLanguage &&
                      translationState.sourceLanguage !== 'und' &&
                      translationState.sourceLanguage !== 'auto' &&
                      translationState.sourceLanguage !== translationState.targetLanguage && (
                        <> &bull; from {sourceLangMeta.name}</>
                      )}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setTranslationState((prev) => ({ ...prev, showingTranslated: false }))
                    }
                    className="font-semibold hover:underline inline-flex items-center gap-1 shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" /> Show Original
                  </button>
                </div>
                <p className="text-[#0f0f0f] dark:text-[#f1f1f1] leading-relaxed text-xs sm:text-sm whitespace-pre-wrap break-words">
                  <MentionText text={translationState.translatedText} mentions={comment.mentions} />
                </p>
              </div>
            )}

            {/* Translation Error Notice + Retry */}
            {translationState.error && (
              <div className="mt-1.5 p-2 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-[11px] text-red-600 dark:text-red-400 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  {translationState.error}
                </span>
                <button
                  type="button"
                  onClick={() => handleTranslate(selectedTranslateTarget, true)}
                  className="font-semibold underline shrink-0"
                >
                  Retry
                </button>
              </div>
            )}
          </div>
        )}

        {/* Action Bar: Likes, Dislikes, Translate, Reply */}
        {!isEditing && !isTombstone && (
          <div className="flex items-center flex-wrap gap-2 sm:gap-3 mt-1.5 text-xs text-neutral-600 dark:text-neutral-400">
            <button
              type="button"
              onClick={() => handleReaction('like')}
              aria-label={`Like comment (${likesCount})`}
              className={`flex items-center gap-1 px-1.5 py-1 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 transition ${
                userReaction === 'like' ? 'text-[#FF0033]' : ''
              }`}
            >
              <ThumbsUp className={`w-3.5 h-3.5 ${userReaction === 'like' ? 'fill-[#FF0033]' : ''}`} />
              {likesCount > 0 && <span className="text-[11px] font-semibold">{formatViews(likesCount)}</span>}
            </button>

            <button
              type="button"
              onClick={() => handleReaction('dislike')}
              aria-label={`Dislike comment (${dislikesCount})`}
              className={`flex items-center gap-1 px-1.5 py-1 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 transition ${
                userReaction === 'dislike' ? 'text-black dark:text-white' : ''
              }`}
            >
              <ThumbsDown
                className={`w-3.5 h-3.5 ${userReaction === 'dislike' ? 'fill-black dark:fill-white' : ''}`}
              />
              {dislikesCount > 0 && <span className="text-[11px]">{formatViews(dislikesCount)}</span>}
            </button>

            {/* Unobtrusive Translate / Show Original Action */}
            {(canAutoOfferTranslate || translationState.showingTranslated) && (
              <button
                type="button"
                onClick={() => handleTranslate()}
                disabled={translationState.loading}
                aria-expanded={translationState.showingTranslated}
                aria-label={
                  translationState.showingTranslated
                    ? 'Show original comment'
                    : `Translate comment to ${targetLangMeta.name}`
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[11px] font-medium transition disabled:opacity-50"
              >
                {translationState.loading ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Languages className="w-3.5 h-3.5" />
                )}
                <span>
                  {translationState.loading
                    ? 'Translating...'
                    : translationState.showingTranslated
                      ? 'Show Original'
                      : `Translate to ${targetLangMeta.name}`}
                </span>
              </button>
            )}

            {/* Reply Button (Disabled cleanly if parent deleted/removed; only shown on top-level) */}
            {!isReply && (
              <button
                type="button"
                onClick={() => setShowReplyInput((prev) => !prev)}
                className="px-2.5 py-1 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 font-semibold text-[11px] transition"
              >
                Reply
              </button>
            )}
          </div>
        )}

        {/* Inline Reply Input */}
        {showReplyInput && !isReply && !isTombstone && (
          <div className="mt-3">
            <CommentInput
              onSubmit={handleAddReply}
              placeholder={`Reply to ${authorUsername ? `@${authorUsername}` : authorName}...`}
              buttonLabel="Reply"
              onCancel={() => setShowReplyInput(false)}
              autoFocus
              isReply
            />
          </div>
        )}

        {/* View Replies Toggle & Threaded Replies */}
        {!isReply && (comment.repliesCount > 0 || replies.length > 0) && (
          <div className="mt-2">
            <button
              type="button"
              onClick={handleToggleReplies}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-xs font-semibold transition"
            >
              {showReplies ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Hide {comment.repliesCount || replies.length} replies</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>
                    View {comment.repliesCount || replies.length}{' '}
                    {(comment.repliesCount || replies.length) === 1 ? 'reply' : 'replies'}
                  </span>
                </>
              )}
            </button>

            {showReplies && (
              <div className="mt-1 space-y-2">
                {isLoadingReplies && replies.length === 0 ? (
                  <div className="py-2 pl-4 text-xs text-neutral-400 animate-pulse">
                    Loading replies...
                  </div>
                ) : (
                  <>
                    {replies.map((reply) => (
                      <CommentItem
                        key={reply._id}
                        comment={reply}
                        contentType={contentType}
                        contentId={contentId}
                        preferredLanguage={preferredLang}
                        defaultLanguage={defaultLanguage}
                        supportedLanguages={langList}
                        isReply={true}
                        onCommentUpdated={(updated) => {
                          setReplies((prev) => prev.map((r) => (r._id === updated._id ? updated : r)));
                        }}
                        onCommentDeleted={(deletedId) => {
                          setReplies((prev) => prev.filter((r) => r._id !== deletedId));
                          if (handleUpdateCallback) {
                            handleUpdateCallback({
                              ...comment,
                              repliesCount: Math.max(0, (comment.repliesCount || 1) - 1)
                            });
                          }
                        }}
                      />
                    ))}

                    {repliesHasMore && (
                      <button
                        type="button"
                        disabled={isLoadingReplies}
                        onClick={() => fetchReplies(repliesPage + 1, true)}
                        className="ml-4 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                      >
                        {isLoadingReplies ? 'Loading...' : 'Load more replies'}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Report Modal */}
      <ReportCommentModal
        isOpen={showReportModal}
        onClose={() => setShowReportModal(false)}
        commentId={comment._id}
        commentPreview={comment.content}
      />

      {/* Edit History Modal */}
      {showHistoryModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#212121] rounded-2xl w-full max-w-md border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                <History className="w-4 h-4" /> Edit History
              </div>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="p-1 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="w-4 h-4 text-neutral-500" />
              </button>
            </div>
            <div className="p-4 max-h-80 overflow-y-auto space-y-3">
              {loadingHistory ? (
                <div className="py-8 text-center text-xs text-neutral-400">Loading edit history...</div>
              ) : editHistory.length === 0 ? (
                <div className="py-8 text-center text-xs text-neutral-400">No edit history recorded.</div>
              ) : (
                editHistory.map((h) => (
                  <div
                    key={h._id}
                    className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px] text-neutral-500">
                      <span>Version {h.version}</span>
                      <span>{formatExactDateTime(h.editedAt)}</span>
                    </div>
                    <p className="text-neutral-500 line-through">Previous: {h.previousText}</p>
                    <p className="text-[#0f0f0f] dark:text-[#f1f1f1] font-medium">Updated: {h.updatedText}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CommentItem;
