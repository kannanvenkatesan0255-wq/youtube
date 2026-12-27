/**
 * VidTube Video Card Component
 * Reproduction of YouTube video card layout, metadata, badges, fallback visuals, and action menu
 */
import React, { useState, useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { MoreVertical, Clock, Check, Play, Share2, Tv } from 'lucide-react';
import Avatar from '../common/Avatar';
import { DurationBadge, VerifiedBadge } from '../common/Badge';
import { formatViews, formatTimeAgo, formatDuration } from '../../utils/formatters';
import watchLaterService from '../../services/watchLaterService';
import { useAuth } from '../../context/AuthContext';

export const VideoCard = ({ video }) => {
  const { isAuthenticated } = useAuth();
  const [isSavedToWL, setIsSavedToWL] = useState(false);
  const [wlLoading, setWlLoading] = useState(false);
  const [thumbError, setThumbError] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    setThumbError(false);
  }, [video?.thumbnailUrl]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen]);

  if (!video) return null;

  const videoId = video._id || video.id;
  if (!videoId) return null;

  const watchUrl = `/watch/${videoId}`;
  const channelId = video.channel?._id || video.channel?.id || '';
  const channelName = video.channel?.name || video.owner?.name || video.owner?.username || 'VidTube Channel';
  const channelUrl = channelId ? `/channel/${channelId}` : null;

  const durationFormatted =
    typeof video.duration === 'number' && video.duration > 0
      ? formatDuration(video.duration)
      : typeof video.duration === 'string' && video.duration
        ? video.duration
        : null;

  const viewsFormatted =
    typeof video.views === 'number'
      ? formatViews(video.views)
      : typeof video.views === 'string' && video.views
        ? video.views
        : formatViews(0);

  const timeAgoFormatted = formatTimeAgo(video.createdAt || video.publishedAt) || 'Recently';

  const handleToggleWatchLater = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isAuthenticated) return;
    setWlLoading(true);
    try {
      if (isSavedToWL) {
        await watchLaterService.removeFromWatchLater(videoId);
        setIsSavedToWL(false);
      } else {
        await watchLaterService.addToWatchLater(videoId);
        setIsSavedToWL(true);
      }
    } catch (err) {
      console.error('Failed to toggle Watch Later', err);
    } finally {
      setWlLoading(false);
      setMenuOpen(false);
    }
  };

  const handleShareCopy = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const url = `${window.location.origin}${watchUrl}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => {
        setCopiedLink(false);
        setMenuOpen(false);
      }, 1200);
    } catch {
      setMenuOpen(false);
    }
  };

  return (
    <article className="group flex flex-col select-none relative">
      {/* Thumbnail Container (16:9 ratio) */}
      <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-neutral-200 dark:bg-neutral-800 transition-all duration-200 group-hover:rounded-lg group-hover:shadow-md block">
        <Link to={watchUrl} className="block w-full h-full">
          {video.thumbnailUrl && !thumbError ? (
            <img
              src={video.thumbnailUrl}
              alt={video.title || 'VidTube video'}
              loading="lazy"
              onError={() => setThumbError(true)}
              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-neutral-800 via-neutral-900 to-black text-neutral-300 px-4 text-center">
              <div className="w-11 h-11 rounded-full bg-white/10 flex items-center justify-center mb-1.5 group-hover:scale-110 transition-transform">
                <Play className="w-5 h-5 fill-current text-white ml-0.5" />
              </div>
              <span className="text-[11px] font-medium text-neutral-400 line-clamp-1">
                {video.category || 'VidTube'}
              </span>
            </div>
          )}
        </Link>

        {/* Quick Action: Watch Later Icon Button */}
        {isAuthenticated && (
          <button
            type="button"
            title={isSavedToWL ? 'Remove from Watch Later' : 'Watch Later'}
            onClick={handleToggleWatchLater}
            disabled={wlLoading}
            className={`absolute top-2 right-2 p-1.5 rounded bg-black/80 hover:bg-black text-white opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity z-10 shadow ${
              isSavedToWL ? '!opacity-100 bg-blue-600' : ''
            }`}
          >
            {isSavedToWL ? <Check className="w-4 h-4 text-white" /> : <Clock className="w-4 h-4" />}
          </button>
        )}

        {/* Video Duration Badge */}
        <DurationBadge durationText={durationFormatted} />
      </div>

      {/* Video Details & Channel Info */}
      <div className="flex gap-3 items-start mt-3 px-0.5">
        {/* Channel Avatar */}
        <div className="flex-shrink-0 mt-0.5">
          {channelUrl ? (
            <Link to={channelUrl} title={channelName} className="block rounded-full hover:opacity-90 transition">
              <Avatar src={video.channel?.avatar} name={channelName} size="md" />
            </Link>
          ) : (
            <Avatar src={video.channel?.avatar} name={channelName} size="md" />
          )}
        </div>

        {/* Video Metadata */}
        <div className="flex-1 min-w-0 pr-1">
          {/* Video Title (2 lines clamp) */}
          <Link to={watchUrl}>
            <h3
              className="text-sm font-semibold leading-snug line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1] group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors"
              title={video.title || 'Untitled Video'}
            >
              {video.title || 'Untitled Video'}
            </h3>
          </Link>

          {/* Channel Name */}
          <div className="flex items-center gap-1.5 mt-1 text-xs text-[#606060] dark:text-[#aaaaaa]">
            {channelUrl ? (
              <Link
                to={channelUrl}
                className="truncate hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1] transition-colors"
              >
                {channelName}
              </Link>
            ) : (
              <span className="truncate">{channelName}</span>
            )}
            {video.channel?.isVerified && <VerifiedBadge />}
          </div>

          {/* Views & Timestamp */}
          <div className="flex items-center gap-1 text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
            <span>{viewsFormatted}</span>
            <span className="text-[10px] leading-none">•</span>
            <span>{timeAgoFormatted}</span>
          </div>
        </div>

        {/* Three-dot context menu */}
        <div ref={menuRef} className="relative flex-shrink-0 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <button
            type="button"
            aria-label="Video actions"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuOpen((prev) => !prev);
            }}
            className="p-1 rounded-full hover:bg-neutral-200 dark:hover:bg-neutral-800 text-[#0f0f0f] dark:text-[#f1f1f1] transition-colors"
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 bottom-8 sm:top-8 sm:bottom-auto w-48 rounded-xl bg-white dark:bg-[#282828] border border-neutral-200 dark:border-neutral-700 shadow-xl py-1.5 z-30 text-xs text-[#0f0f0f] dark:text-[#f1f1f1]">
              {isAuthenticated && (
                <button
                  type="button"
                  onClick={handleToggleWatchLater}
                  disabled={wlLoading}
                  className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-700/70 transition text-left"
                >
                  {isSavedToWL ? <Check className="w-4 h-4 text-blue-500" /> : <Clock className="w-4 h-4" />}
                  <span>{isSavedToWL ? 'Saved in Watch Later' : 'Save to Watch Later'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleShareCopy}
                className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-700/70 transition text-left"
              >
                <Share2 className="w-4 h-4" />
                <span>{copiedLink ? 'Link copied!' : 'Copy video link'}</span>
              </button>
              {channelUrl && (
                <Link
                  to={channelUrl}
                  onClick={() => setMenuOpen(false)}
                  className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-700/70 transition"
                >
                  <Tv className="w-4 h-4" />
                  <span>Go to channel</span>
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
};

export default VideoCard;
