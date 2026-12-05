/**
 * Advanced Comment & Reply Input Component
 * Supports @username mention autocomplete (mouse, touch & keyboard),
 * character counter, emoji picker, CAPTCHA gate, and detailed safety/edit error banners.
 */
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Smile, AtSign, AlertCircle, CheckCircle2 } from 'lucide-react';
import Avatar from '../common/Avatar';
import Button from '../common/Button';
import { useAuth } from '../../context/AuthContext';
import commentService from '../../services/commentService';
import CaptchaChallengeBox from './CaptchaChallengeBox';

const QUICK_EMOJIS = ['😀', '👍', '❤️', '🔥', '👏', '😂', '🎉', '🙏', '😍', '💯', '🤔', '🤩'];

export const CommentInput = ({
  onSubmit,
  placeholder = 'Add a comment...',
  buttonLabel = 'Comment',
  initialText = '',
  onCancel,
  autoFocus = false,
  isReply = false,
  conflictInfo = null,
  onReloadLatest = null
}) => {
  const { user, isAuthenticated } = useAuth();
  const [text, setText] = useState(initialText);
  const [isFocused, setIsFocused] = useState(autoFocus);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);

  // @Mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState(null); // string after '@' or null
  const [mentionStartPos, setMentionStartPos] = useState(-1);
  const [mentionSuggestions, setMentionSuggestions] = useState([]);
  const [activeMentionIndex, setActiveMentionIndex] = useState(0);
  const [loadingMentions, setLoadingMentions] = useState(false);

  // CAPTCHA state
  const [captchaRequiredInfo, setCaptchaRequiredInfo] = useState(null);
  const [captchaToken, setCaptchaToken] = useState('');

  const textareaRef = useRef(null);
  const searchTimeoutRef = useRef(null);

  useEffect(() => {
    setText(initialText);
  }, [initialText]);

  // Query backend for matching registered users when typing @
  useEffect(() => {
    if (mentionQuery === null) {
      setMentionSuggestions([]);
      return;
    }

    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

    searchTimeoutRef.current = setTimeout(async () => {
      try {
        setLoadingMentions(true);
        const res = await commentService.searchMentionUsers(mentionQuery, 6);
        const users = res?.data?.users || [];
        setMentionSuggestions(users);
        setActiveMentionIndex(0);
      } catch {
        setMentionSuggestions([]);
      } finally {
        setLoadingMentions(false);
      }
    }, 150);

    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [mentionQuery]);

  // Detect active @token before cursor
  const updateMentionContext = useCallback((value, cursorPos) => {
    const beforeCursor = value.slice(0, cursorPos);
    const match = beforeCursor.match(/(^|[\s([{"'])@([a-zA-Z0-9_]{0,30})$/);
    if (match) {
      const prefixLen = match[1] ? match[1].length : 0;
      setMentionStartPos(match.index + prefixLen);
      setMentionQuery(match[2]);
    } else {
      setMentionStartPos(-1);
      setMentionQuery(null);
    }
  }, []);

  const handleTextChange = (e) => {
    const val = e.target.value;
    setText(val);
    if (errorMsg) setErrorMsg('');
    updateMentionContext(val, e.target.selectionStart || val.length);
  };

  const insertMention = (selectedUser) => {
    if (!selectedUser?.username) return;
    const textarea = textareaRef.current;
    const cursorPos = textarea ? textarea.selectionStart : text.length;
    const start = mentionStartPos >= 0 ? mentionStartPos : text.lastIndexOf('@');

    if (start >= 0) {
      const before = text.slice(0, start);
      const after = text.slice(cursorPos);
      const inserted = `@${selectedUser.username} `;
      const nextText = `${before}${inserted}${after}`;
      setText(nextText);
      setMentionQuery(null);
      setMentionSuggestions([]);

      requestAnimationFrame(() => {
        if (textarea) {
          textarea.focus();
          const newCursor = before.length + inserted.length;
          textarea.setSelectionRange(newCursor, newCursor);
        }
      });
    }
  };

  const insertEmoji = (emoji) => {
    const textarea = textareaRef.current;
    const start = textarea ? textarea.selectionStart : text.length;
    const end = textarea ? textarea.selectionEnd : text.length;
    const nextText = `${text.slice(0, start)}${emoji}${text.slice(end)}`;
    setText(nextText);
    setShowEmojiPicker(false);
    setIsFocused(true);
    requestAnimationFrame(() => {
      if (textarea) {
        textarea.focus();
        const nextPos = start + emoji.length;
        textarea.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleKeyDown = (e) => {
    if (mentionQuery !== null && mentionSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveMentionIndex((prev) => (prev + 1) % mentionSuggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveMentionIndex((prev) =>
          (prev - 1 + mentionSuggestions.length) % mentionSuggestions.length
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertMention(mentionSuggestions[activeMentionIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionQuery(null);
        setMentionSuggestions([]);
        return;
      }
    }

    // Submit with Ctrl/Cmd + Enter
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!text.trim() || isSubmitting) return;

    setErrorMsg('');

    try {
      setIsSubmitting(true);
      await onSubmit(text.trim(), { captchaToken: captchaToken || undefined });
      setText('');
      setCaptchaToken('');
      setCaptchaRequiredInfo(null);
      setMentionQuery(null);
      setMentionSuggestions([]);
      if (!isReply) {
        setIsFocused(false);
      }
    } catch (err) {
      const respData = err.response?.data || err;
      const errCode = respData?.code || err.code;
      const meta = respData?.meta || respData?.data || err.meta;
      const message =
        respData?.message || err.message || 'Failed to submit comment. Please try again.';

      setErrorMsg(message);

      if (errCode === 'CAPTCHA_REQUIRED' || meta?.captchaRequired) {
        setCaptchaRequiredInfo(meta || { captchaRequired: true });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = () => {
    setText('');
    setErrorMsg('');
    setMentionQuery(null);
    setMentionSuggestions([]);
    setShowEmojiPicker(false);
    setIsFocused(false);
    if (onCancel) onCancel();
  };

  if (!isAuthenticated) {
    return (
      <div className="flex items-center gap-3 p-3.5 rounded-2xl bg-neutral-100 dark:bg-neutral-800/60 text-xs text-neutral-600 dark:text-neutral-400">
        <Avatar size="sm" />
        <div className="flex-1">
          <Link to="/login" className="font-semibold text-blue-600 dark:text-blue-400 hover:underline">
            Sign in
          </Link>{' '}
          to add a comment, translate into your language, or mention creators.
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex gap-3 text-sm relative">
      <Avatar
        src={user?.avatar}
        name={user?.name || 'User'}
        size={isReply ? 'xs' : 'sm'}
        className="mt-1 flex-shrink-0"
      />

      <div className="flex-1 min-w-0 relative">
        <textarea
          ref={textareaRef}
          rows={isFocused || text ? (isReply ? 2 : 3) : 1}
          value={text}
          autoFocus={autoFocus}
          onChange={handleTextChange}
          onKeyDown={handleKeyDown}
          onFocus={() => setIsFocused(true)}
          placeholder={placeholder}
          maxLength={2000}
          aria-label={placeholder}
          className="w-full bg-transparent border-b border-neutral-300 dark:border-neutral-700 focus:border-[#0f0f0f] dark:focus:border-[#f1f1f1] outline-none text-[#0f0f0f] dark:text-[#f1f1f1] text-xs sm:text-sm py-1.5 resize-none transition-all duration-150"
        />

        {/* @Mention Autocomplete Suggestions Popup */}
        {mentionQuery !== null && (mentionSuggestions.length > 0 || loadingMentions) && (
          <div
            role="listbox"
            aria-label="User mention suggestions"
            className="absolute left-0 top-full mt-1 z-30 w-64 max-w-full bg-white dark:bg-[#242424] border border-neutral-200 dark:border-neutral-700 rounded-xl shadow-2xl py-1.5 overflow-hidden"
          >
            {loadingMentions && mentionSuggestions.length === 0 ? (
              <div className="px-3 py-2 text-xs text-neutral-400">Searching users...</div>
            ) : (
              mentionSuggestions.map((u, idx) => (
                <button
                  key={u._id}
                  type="button"
                  role="option"
                  aria-selected={idx === activeMentionIndex}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertMention(u);
                  }}
                  onTouchEnd={(e) => {
                    e.preventDefault();
                    insertMention(u);
                  }}
                  className={`w-full px-3 py-2 flex items-center gap-2.5 text-left text-xs transition ${
                    idx === activeMentionIndex
                      ? 'bg-neutral-100 dark:bg-neutral-800'
                      : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/60'
                  }`}
                >
                  <Avatar src={u.avatar} name={u.name || u.username} size="xs" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] truncate">
                      <span className="truncate">{u.name || u.username}</span>
                      {u.isVerified && <CheckCircle2 className="w-3 h-3 text-neutral-400 shrink-0" />}
                    </div>
                    <div className="text-[11px] text-neutral-500 truncate">@{u.username}</div>
                  </div>
                </button>
              ))
            )}
          </div>
        )}

        {/* Concurrent Edit Conflict Banner */}
        {conflictInfo && (
          <div
            role="alert"
            className="mt-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2"
          >
            <span>This comment was modified elsewhere while you were editing.</span>
            {onReloadLatest && (
              <button
                type="button"
                onClick={onReloadLatest}
                className="font-semibold underline shrink-0"
              >
                Reload latest
              </button>
            )}
          </div>
        )}

        {/* Validation / Safety / Rate-Limit Error Banner */}
        {errorMsg && (
          <div
            role="alert"
            className="mt-2 p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs text-red-600 dark:text-red-400 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* CAPTCHA Challenge UI when triggered */}
        {captchaRequiredInfo && (
          <CaptchaChallengeBox
            captchaInfo={captchaRequiredInfo}
            onTokenChange={setCaptchaToken}
            onDismiss={() => setCaptchaRequiredInfo(null)}
          />
        )}

        {/* Controls Footer: Emoji Picker, Mention Hint, Character Counter & Buttons */}
        {(isFocused || text || isReply) && (
          <div className="flex items-center justify-between mt-2 gap-2 flex-wrap">
            <div className="flex items-center gap-2 relative">
              <button
                type="button"
                onClick={() => setShowEmojiPicker((prev) => !prev)}
                aria-label="Insert emoji"
                title="Insert emoji"
                className="p-1.5 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-400 transition"
              >
                <Smile className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextVal = text && !text.endsWith(' ') ? `${text} @` : `${text}@`;
                  setText(nextVal);
                  setIsFocused(true);
                  requestAnimationFrame(() => {
                    if (textareaRef.current) {
                      textareaRef.current.focus();
                      const len = nextVal.length;
                      textareaRef.current.setSelectionRange(len, len);
                      updateMentionContext(nextVal, len);
                    }
                  });
                }}
                aria-label="Mention user"
                title="Mention someone (@username)"
                className="p-1.5 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-400 transition"
              >
                <AtSign className="w-4 h-4" />
              </button>

              {showEmojiPicker && (
                <div className="absolute left-0 top-full mt-1 z-30 p-2 bg-white dark:bg-[#242424] border border-neutral-200 dark:border-neutral-700 rounded-xl shadow-xl grid grid-cols-6 gap-1 w-48">
                  {QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => insertEmoji(em)}
                      className="p-1.5 text-base rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}

              <span
                className={`text-[11px] font-mono ${
                  text.length >= 1900
                    ? 'text-red-500 font-semibold'
                    : text.length >= 1500
                    ? 'text-amber-500'
                    : 'text-neutral-400'
                }`}
              >
                {text.length}/2000
              </span>
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleCancel}
                className="rounded-full text-xs"
              >
                Cancel
              </Button>

              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={!text.trim() || isSubmitting || (captchaRequiredInfo && !captchaToken)}
                isLoading={isSubmitting}
                className="rounded-full text-xs font-semibold px-4"
              >
                {buttonLabel}
              </Button>
            </div>
          </div>
        )}
      </div>
    </form>
  );
};

export default CommentInput;
