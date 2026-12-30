/**
 * VidTube Watch Page
 * Complete YouTube-exact video watching experience with adaptive video player,
 * theater mode, channel header, action buttons, expandable description, and related video recommendations.
 */
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Share2,
  Bookmark,
  MoreHorizontal,
  Check,
  Loader2,
  AlertCircle,
  ListVideo,
  ChevronLeft,
  ChevronRight,
  Flag,
  Download
} from 'lucide-react';
import VideoPlayer from '../components/player/VideoPlayer';
import Avatar from '../components/common/Avatar';
import { VerifiedBadge, DurationBadge } from '../components/common/Badge';
import LikeDislikeButtons from '../components/engagement/LikeDislikeButtons';
import SubscribeButton from '../components/engagement/SubscribeButton';
import CommentSection from '../components/comments/CommentSection';
import SaveToPlaylistModal from '../components/playlists/SaveToPlaylistModal';
import ReportModal from '../components/common/ReportModal';
import DownloadModal from '../components/downloads/DownloadModal';
import { videoService } from '../services/videoService';
import playlistService from '../services/playlistService';
import watchLaterService from '../services/watchLaterService';
import authService from '../services/authService';
import recommendationService from '../services/recommendationService';
import { useAuth } from '../context/AuthContext';
import { formatViews, formatTimeAgo, formatDuration } from '../utils/formatters';
import {
  getSavedTheaterMode,
  saveTheaterMode,
  getSavedAutoplay,
  saveAutoplay,
  getGuestProgress,
  saveGuestProgress
} from '../utils/playerRegistry';

export const WatchPage = () => {
  const { videoId } = useParams();
  const [searchParams] = useSearchParams();
  const listId = searchParams.get('list');
  const listIndex = parseInt(searchParams.get('index'), 10) || 0;
  const startTimeParam = Math.max(0, parseInt(searchParams.get('t'), 10) || 0);

  const navigate = useNavigate();
  const { user } = useAuth();

  // Video State
  const [video, setVideo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Resume Progress
  const [initialTime, setInitialTime] = useState(0);
  const [wasCompleted, setWasCompleted] = useState(false);

  // Related Videos
  const [relatedVideos, setRelatedVideos] = useState([]);
  const [relatedLoading, setRelatedLoading] = useState(true);

  // Playlist queue state
  const [playlistQueue, setPlaylistQueue] = useState(null);

  // Persistent Player UI States
  const [isTheaterMode, setIsTheaterMode] = useState(() => getSavedTheaterMode());
  const [autoplayEnabled, setAutoplayEnabled] = useState(() =>
    typeof user?.autoplayNext === 'boolean' ? user.autoplayNext : getSavedAutoplay()
  );
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState(false);

  // View tracking and progress save refs
  const hasTrackedViewRef = useRef(false);
  const currentProgressRef = useRef({
    currentTime: 0,
    duration: 0,
    cumulativeWatchedSeconds: 0,
    seekedToEnd: false
  });

  useEffect(() => {
    if (typeof user?.autoplayNext === 'boolean') {
      setAutoplayEnabled(user.autoplayNext);
      saveAutoplay(user.autoplayNext);
    }
  }, [user?.autoplayNext]);

  const handleToggleTheater = useCallback(() => {
    setIsTheaterMode((prev) => {
      const next = !prev;
      saveTheaterMode(next);
      return next;
    });
  }, []);

  const handleToggleAutoplay = useCallback(() => {
    setAutoplayEnabled((prev) => {
      const next = !prev;
      saveAutoplay(next);
      if (user) {
        authService.updateProfile({ autoplayNext: next }).catch(() => { });
      }
      return next;
    });
  }, [user]);

  /**
   * 1. Load Video Playback Details & Saved Resume Progress
   */
  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setError(null);
    setInitialTime(0);
    setWasCompleted(false);
    hasTrackedViewRef.current = false;
    currentProgressRef.current = {
      currentTime: 0,
      duration: 0,
      cumulativeWatchedSeconds: 0,
      seekedToEnd: false
    };

    const fetchVideoData = async () => {
      try {
        // Fetch authorized playback info
        const res = await videoService.getPlaybackInfo(videoId);
        if (!isMounted) return;

        const videoData = res.data?.data || res.data;
        setVideo(videoData);

        if (startTimeParam > 0) {
          setInitialTime(startTimeParam);
        }

        // Fetch saved watch progress from backend (authenticated) or localStorage (guest)
        if (user) {
          try {
            const progRes = await videoService.getProgress(videoId);
            const progData = progRes.data?.data || progRes.data;
            if (!isMounted) return;
            if (progData?.completed) {
              setWasCompleted(true);
            }
            if (startTimeParam <= 0 && progData?.hasHistory && progData.progress > 5 && !progData.completed) {
              setInitialTime(progData.progress);
            }
          } catch (e) {
            console.debug('No prior watch history:', e.message);
          }
        } else {
          const guestProg = getGuestProgress(videoId);
          if (guestProg?.completed) {
            setWasCompleted(true);
          } else if (startTimeParam <= 0 && guestProg && guestProg.progress > 5) {
            setInitialTime(guestProg.progress);
          }
        }
      } catch (err) {
        if (!isMounted) return;
        const errMeta = err.response?.data?.errors?.[0] || {};
        const msg =
          err.response?.data?.message ||
          (err.response?.status === 403
            ? 'This video is private. You do not have permission to view it.'
            : 'Video could not be loaded.');
        setError({
          status: err.response?.status || 500,
          message: msg,
          code: errMeta.code || null,
          requiredTier: errMeta.requiredTier || null
        });
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchVideoData();
    window.scrollTo({ top: 0, behavior: 'smooth' });

    return () => {
      isMounted = false;
    };
  }, [videoId, user]);

  /**
   * 2. Load Playlist Queue (if list parameter is present)
   */
  useEffect(() => {
    if (!listId) {
      setPlaylistQueue(null);
      return;
    }
    let isMounted = true;
    const fetchQueue = async () => {
      try {
        let res;
        if (listId === 'WL') {
          res = await watchLaterService.getWatchLater();
        } else {
          res = await playlistService.getPlaylistById(listId);
        }
        if (isMounted && res?.data) {
          setPlaylistQueue(res.data);
        }
      } catch (err) {
        console.debug('Failed to load playlist queue', err);
      }
    };
    fetchQueue();
    return () => {
      isMounted = false;
    };
  }, [listId]);

  /**
   * 3. Load Related Video Recommendations
   */
  useEffect(() => {
    let isMounted = true;
    setRelatedLoading(true);

    const fetchRelated = async () => {
      try {
        const res = await recommendationService.getRelated(videoId, { limit: 15 });
        if (!isMounted) return;

        const list = Array.isArray(res?.data) ? res.data : [];
        setRelatedVideos(list);
      } catch {
        if (!isMounted) return;
        setRelatedVideos([]);
      } finally {
        if (isMounted) setRelatedLoading(false);
      }
    };

    fetchRelated();

    return () => {
      isMounted = false;
    };
  }, [videoId]);

  /**
   * 4. Handle Time Updates (track view >= 5s) + Unified Progress Persistence
   */
  const handleTimeUpdate = useCallback(
    (currentTime, duration) => {
      currentProgressRef.current.currentTime = currentTime;
      currentProgressRef.current.duration = duration;

      // Legitimate View Tracking: Count view after 5s of cumulative playback
      if (!hasTrackedViewRef.current && currentTime >= 5) {
        hasTrackedViewRef.current = true;
        videoService
          .trackView(videoId, { watchTime: Math.floor(currentTime) })
          .then((res) => {
            const trackData = res.data?.data || res.data;
            if (trackData?.incremented) {
              setVideo((prev) => (prev ? { ...prev, views: trackData.views } : prev));
            }
          })
          .catch((err) => console.debug('View tracking notice:', err.message));
      }
    },
    [videoId]
  );

  const handleSaveProgress = useCallback(
    ({
      currentTime,
      duration,
      cumulativeWatchedSeconds = 0,
      seekedToEnd = false,
      isRestart = false,
      trigger = 'periodic'
    }) => {
      currentProgressRef.current = {
        currentTime,
        duration,
        cumulativeWatchedSeconds,
        seekedToEnd
      };

      const cleanProgress = Math.max(0, Math.floor(currentTime));
      const cleanDuration = Math.max(0, Math.floor(duration || video?.duration || 0));

      if (!user) {
        saveGuestProgress(videoId, {
          progress: cleanProgress,
          duration: cleanDuration,
          cumulativeWatchedSeconds,
          seekedToEnd,
          isRestart,
          completionThresholdPercent: video?.completionThresholdPercent || 90
        });
        return;
      }

      if (cleanProgress < 3 && !isRestart) return;

      const payload = {
        progress: cleanProgress,
        duration: cleanDuration,
        cumulativeWatchedSeconds: Math.floor(cumulativeWatchedSeconds),
        seekedToEnd: Boolean(seekedToEnd),
        isRestart: Boolean(isRestart)
      };

      // Use fetch with keepalive during page unload/refresh for best-effort delivery
      if (trigger === 'pagehide' && typeof fetch === 'function') {
        const apiBase = import.meta.env.VITE_API_BASE_URL || '/api';
        fetch(`${apiBase}/videos/${videoId}/progress`, {
          method: 'POST',
          credentials: 'include',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).catch(() => { });
        return;
      }

      videoService
        .saveProgress(videoId, payload)
        .then((res) => {
          const saved = res?.data?.data || res?.data;
          if (saved?.completed) {
            setWasCompleted(true);
          }
        })
        .catch(() => { });
    },
    [videoId, user, video?.duration, video?.completionThresholdPercent]
  );

  /**
   * 5. Save Final Progress on Route Change / Component Unmount
   */
  useEffect(() => {
    return () => {
      const snap = currentProgressRef.current;
      if (snap.duration > 0 && snap.currentTime >= 3) {
        if (user) {
          videoService
            .saveProgress(videoId, {
              progress: Math.floor(snap.currentTime),
              duration: Math.floor(snap.duration),
              cumulativeWatchedSeconds: Math.floor(snap.cumulativeWatchedSeconds || 0),
              seekedToEnd: Boolean(snap.seekedToEnd)
            })
            .catch(() => { });
        } else {
          saveGuestProgress(videoId, {
            progress: Math.floor(snap.currentTime),
            duration: Math.floor(snap.duration),
            cumulativeWatchedSeconds: Math.floor(snap.cumulativeWatchedSeconds || 0),
            seekedToEnd: Boolean(snap.seekedToEnd)
          });
        }
      }
    };
  }, [videoId, user]);

  /**
   * Resolve Next Video (Playlist takes precedence over Related recommendations)
   */
  const nextVideoItem = useMemo(() => {
    if (playlistQueue?.videos?.length > 0 && listIndex + 1 < playlistQueue.videos.length) {
      const entry = playlistQueue.videos[listIndex + 1]?.video;
      if (entry && typeof entry === 'object') return entry;
    }
    return relatedVideos.length > 0 ? relatedVideos[0] : null;
  }, [playlistQueue, listIndex, relatedVideos]);

  /**
   * Interactive Action Handlers
   */
  const handleShare = () => {
    navigator.clipboard
      ?.writeText(window.location.href)
      .then(() => {
        setShareCopied(true);
        setTimeout(() => setShareCopied(false), 2500);
      })
      .catch(() => {
        alert(`Video link: ${window.location.href}`);
      });
  };

  const handleNextVideo = () => {
    if (playlistQueue && playlistQueue.videos && playlistQueue.videos.length > 0) {
      const nextIdx = listIndex + 1;
      if (nextIdx < playlistQueue.videos.length) {
        const nextVid = playlistQueue.videos[nextIdx]?.video;
        const nextId = nextVid?._id || nextVid;
        if (nextId) {
          navigate(`/watch/${nextId}?list=${listId}&index=${nextIdx}`);
          return;
        }
      }
    }
    if (relatedVideos.length > 0) {
      const nextId = relatedVideos[0]._id || relatedVideos[0].id;
      navigate(`/watch/${nextId}`);
    }
  };

  // Loading State
  if (loading) {
    return (
      <div className="w-full min-h-[70vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-10 h-10 text-[#FF0033] animate-spin" />
        <p className="text-sm text-neutral-500 font-medium">Loading VidTube watch stream...</p>
      </div>
    );
  }

  // Error / Premium Tier Lock State
  if (error || !video) {
    const isTierLocked = [
      'SUBSCRIPTION_TIER_REQUIRED',
      'AUTH_REQUIRED_FOR_PREMIUM',
      'COURSE_ACCESS_REQUIRED',
      'DAILY_WATCH_LIMIT_EXCEEDED'
    ].includes(error?.code);

    return (
      <div className="w-full max-w-2xl mx-auto px-4 py-20 text-center">
        <div className="w-16 h-16 rounded-2xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto mb-4 text-[#FF0033]">
          <AlertCircle className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold mb-2">
          {isTierLocked ? 'Subscription Membership Required' : 'Video Unavailable'}
        </h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400 mb-6">
          {error?.message || 'The requested video could not be found or has been removed.'}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {isTierLocked && (
            <Link
              to="/plans"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition shadow-md"
            >
              Upgrade Membership
            </Link>
          )}
          <Link
            to="/"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#FF0033] text-white text-xs font-semibold hover:bg-[#d9002c] transition shadow-md"
          >
            Return to VidTube Home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full pb-16">
      {/* Share Copied Toast */}
      {shareCopied && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0f0f0f] text-white text-xs font-medium shadow-2xl border border-neutral-700 animate-in fade-in duration-150">
          <Check className="w-4 h-4 text-emerald-400" />
          <span>Link copied to clipboard</span>
        </div>
      )}

      {/* Main Watch Page Single-Tree Grid (Theater Mode switches span without unmounting VideoPlayer!) */}
      <div className="max-w-[1720px] mx-auto px-0 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_390px] xl:grid-cols-[minmax(0,1fr)_410px] gap-6">
          {/* Persistent Video Player Wrapper */}
          <div
            className={
              isTheaterMode
                ? 'lg:col-span-2 bg-black sm:rounded-2xl overflow-hidden'
                : 'lg:col-start-1'
            }
          >
            <VideoPlayer
              key={video._id || videoId}
              videoId={video._id || videoId}
              src={video.videoUrl}
              hlsUrl={video.hlsUrl}
              poster={video.thumbnailUrl}
              title={video.title}
              resolution={video.resolution}
              subtitles={video.subtitles || []}
              previewThumbnails={video.previewThumbnails || null}
              initialTime={initialTime}
              wasCompleted={wasCompleted}
              completionThresholdPercent={video.completionThresholdPercent || 90}
              maxStreamingQuality={video.entitlements?.maxStreamingQuality || 'auto'}
              isTheaterMode={isTheaterMode}
              autoplayEnabled={autoplayEnabled}
              nextVideo={nextVideoItem}
              onToggleTheater={handleToggleTheater}
              onToggleAutoplay={handleToggleAutoplay}
              onTimeUpdate={handleTimeUpdate}
              onSaveProgress={handleSaveProgress}
              onNextVideo={handleNextVideo}
            />
          </div>

          {/* Left Column: Primary Video Details & Comments */}
          <div className="lg:col-start-1 min-w-0 px-4 sm:px-0">

            {/* Video Title */}
            <h1 className="text-lg sm:text-xl font-bold leading-snug text-[#0f0f0f] dark:text-[#f1f1f1] mb-3">
              {video.title}
            </h1>

            {/* Channel Info & Actions Bar */}
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-neutral-200 dark:border-neutral-800">
              {/* Channel Profile & Subscribe */}
              <div className="flex items-center gap-3">
                <Avatar
                  src={video.channel?.avatar}
                  name={video.channel?.name || 'Channel'}
                  size="lg"
                />
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-sm text-[#0f0f0f] dark:text-[#f1f1f1]">
                      {video.channel?.name || 'VidTube Creator'}
                    </span>
                    {video.channel?.isVerified && <VerifiedBadge />}
                  </div>
                  <span className="text-xs text-neutral-500">
                    {formatViews(video.channel?.subscribersCount || 0)} subscribers
                  </span>
                </div>

                <div className="ml-2">
                  <SubscribeButton
                    channelId={video.channel?._id}
                    channelOwnerId={video.owner?._id || video.owner}
                    initialSubscribersCount={video.channel?.subscribersCount}
                    initialIsSubscribed={video.channel?.isSubscribed}
                  />
                </div>
              </div>

              {/* Action Buttons: Like/Dislike, Share, Save */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
                {/* Unified Mutual Like / Dislike Pill Group */}
                <LikeDislikeButtons
                  contentType="Video"
                  contentId={video._id}
                  initialLikesCount={video.likesCount}
                  initialDislikesCount={video.dislikesCount}
                />

                {/* Share Button */}
                <button
                  type="button"
                  onClick={handleShare}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition text-xs font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Share</span>
                </button>

                {/* Save Button */}
                <button
                  type="button"
                  onClick={() => setIsSaveModalOpen(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition text-xs font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]"
                >
                  <Bookmark className="w-4 h-4" />
                  <span>Save</span>
                </button>

                {/* Download Button */}
                {video.allowDownload !== false && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!user) {
                        navigate('/login');
                        return;
                      }
                      setIsDownloadModalOpen(true);
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition text-xs font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]"
                    title="Download Video"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download</span>
                  </button>
                )}

                {/* Report Button */}
                <button
                  type="button"
                  onClick={() => setIsReportModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition text-xs font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]"
                  title="Report Video"
                >
                  <Flag className="w-3.5 h-3.5 text-red-500" />
                  <span>Report</span>
                </button>

                {/* More Options */}
                <button
                  type="button"
                  aria-label="More actions"
                  className="p-2 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition text-[#0f0f0f] dark:text-[#f1f1f1]"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Expandable Video Description Box */}
            <div className="mt-4 p-3 sm:p-4 rounded-2xl bg-neutral-100 dark:bg-neutral-800/60 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 transition text-xs sm:text-sm">
              <div className="flex flex-wrap items-center gap-2 font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] mb-2">
                <span>{formatViews(video.views)} views</span>
                <span>•</span>
                <span>{formatTimeAgo(video.publishedAt || video.createdAt)}</span>
                {video.category && (
                  <span className="px-2 py-0.5 rounded-md bg-neutral-200 dark:bg-neutral-700 text-xs">
                    {video.category}
                  </span>
                )}
                {video.visibility === 'unlisted' && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 text-xs font-semibold">
                    Unlisted
                  </span>
                )}
                {video.visibility === 'private' && (
                  <span className="px-2 py-0.5 rounded-md bg-red-500/10 text-red-600 dark:text-red-400 text-xs font-semibold">
                    Private
                  </span>
                )}
              </div>

              {/* Description Body */}
              <div
                className={`text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line ${isDescriptionExpanded ? '' : 'line-clamp-3'
                  }`}
              >
                {video.description || 'No description provided by the creator.'}
              </div>

              {/* Tags List */}
              {video.tags && video.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-3 pt-2 border-t border-neutral-200 dark:border-neutral-700/60">
                  {video.tags.map((tag) => (
                    <span
                      key={tag}
                      className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              {/* Toggle More/Less Button */}
              {video.description && video.description.length > 120 && (
                <button
                  type="button"
                  onClick={() => setIsDescriptionExpanded((p) => !p)}
                  className="mt-2 text-xs font-bold text-[#0f0f0f] dark:text-[#f1f1f1] hover:underline"
                >
                  {isDescriptionExpanded ? 'Show less' : '...more'}
                </button>
              )}
            </div>

            {/* Community Comments Section */}
            <CommentSection
              contentType="Video"
              contentId={video._id}
              commentsCount={video.commentsCount || 0}
            />
          </div>

          {/* Right Column: Playlist Queue & Related Video Recommendations */}
          <div
            className={`w-full space-y-4 px-4 sm:px-0 ${isTheaterMode ? 'lg:col-start-2 lg:row-start-2' : 'lg:col-start-2 lg:row-start-1 lg:row-span-2'
              }`}
          >
            {/* Playlist Queue Header (if active) */}
            {playlistQueue && (
              <div className="p-4 rounded-2xl bg-neutral-100 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 shadow-sm">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2 truncate">
                    <ListVideo className="w-4 h-4 text-blue-600 dark:text-blue-400 flex-shrink-0" />
                    <span className="font-bold text-xs truncate text-[#0f0f0f] dark:text-[#f1f1f1]">
                      {playlistQueue.title || 'Playlist'}
                    </span>
                  </div>
                  <span className="text-[11px] text-neutral-500 flex-shrink-0">
                    {listIndex + 1} / {playlistQueue.videos?.length || 0}
                  </span>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-neutral-200 dark:border-neutral-700/60">
                  <button
                    onClick={() => {
                      if (listIndex > 0) {
                        const prevVid = playlistQueue.videos[listIndex - 1]?.video;
                        const prevId = prevVid?._id || prevVid;
                        if (prevId) navigate(`/watch/${prevId}?list=${listId}&index=${listIndex - 1}`);
                      }
                    }}
                    disabled={listIndex <= 0}
                    className="flex items-center gap-1 text-xs font-semibold text-neutral-700 dark:text-neutral-300 disabled:opacity-30 hover:text-blue-600"
                  >
                    <ChevronLeft className="w-4 h-4" /> Previous
                  </button>

                  <button
                    onClick={handleNextVideo}
                    disabled={listIndex >= (playlistQueue.videos?.length || 0) - 1}
                    className="flex items-center gap-1 text-xs font-semibold text-neutral-700 dark:text-neutral-300 disabled:opacity-30 hover:text-blue-600"
                  >
                    Next <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-3 px-1">
                <h3 className="text-sm font-bold uppercase tracking-wider text-neutral-500">
                  Up Next &amp; Related
                </h3>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoplayEnabled}
                  onClick={handleToggleAutoplay}
                  className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-600 dark:text-neutral-300"
                >
                  <span>Autoplay</span>
                  <span
                    className={`w-8 h-4 rounded-full relative transition-colors ${autoplayEnabled ? 'bg-blue-600' : 'bg-neutral-400 dark:bg-neutral-700'
                      }`}
                  >
                    <span
                      className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform ${autoplayEnabled ? 'translate-x-4' : 'translate-x-0.5'
                        }`}
                    />
                  </span>
                </button>
              </div>

              {relatedLoading ? (
                <div className="flex items-center justify-center py-12 text-neutral-400">
                  <Loader2 className="w-6 h-6 animate-spin" />
                </div>
              ) : relatedVideos.length === 0 ? (
                <div className="py-10 px-4 text-center rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400">
                  No related videos available yet.
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {relatedVideos.map((rec) => {
                    const recId = rec._id || rec.id;
                    const durationFormatted =
                      typeof rec.duration === 'number'
                        ? formatDuration(rec.duration)
                        : rec.duration;

                    return (
                      <Link
                        key={recId}
                        to={`/watch/${recId}`}
                        className="group flex gap-2.5 rounded-xl p-1 hover:bg-neutral-100 dark:hover:bg-neutral-800/80 transition"
                      >
                        {/* Compact Thumbnail (16:9 ratio, fixed 168px width) */}
                        <div className="relative w-40 sm:w-44 flex-shrink-0 aspect-video rounded-xl overflow-hidden bg-neutral-200 dark:bg-neutral-800">
                          {rec.thumbnailUrl ? (
                            <img
                              src={rec.thumbnailUrl}
                              alt={rec.title}
                              loading="lazy"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                              className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                            />
                          ) : null}
                          <DurationBadge durationText={durationFormatted} />
                        </div>

                        {/* Video Info */}
                        <div className="flex-1 min-w-0 pr-1">
                          <h4
                            className="text-xs sm:text-sm font-semibold line-clamp-2 leading-tight text-[#0f0f0f] dark:text-[#f1f1f1] group-hover:text-blue-600 dark:group-hover:text-blue-400 transition"
                            title={rec.title}
                          >
                            {rec.title}
                          </h4>
                          <div className="flex items-center gap-1 mt-1 text-[11px] text-neutral-500 hover:text-[#0f0f0f] dark:hover:text-white transition">
                            <span className="truncate">{rec.channel?.name || 'VidTube Creator'}</span>
                            {rec.channel?.isVerified && <VerifiedBadge />}
                          </div>
                          <div className="text-[11px] text-neutral-500 mt-0.5">
                            <span>{formatViews(rec.views || 0)}</span>
                            <span className="mx-1">•</span>
                            <span>{formatTimeAgo(rec.publishedAt || rec.createdAt)}</span>
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Save to Playlist Modal */}
      {isSaveModalOpen && (
        <SaveToPlaylistModal
          videoId={video._id}
          isOpen={isSaveModalOpen}
          onClose={() => setIsSaveModalOpen(false)}
        />
      )}

      {/* Content Moderation Reporting Modal */}
      {isReportModalOpen && (
        <ReportModal
          isOpen={isReportModalOpen}
          onClose={() => setIsReportModalOpen(false)}
          contentType="video"
          contentId={video._id}
          contentTitle={video.title}
        />
      )}

      {/* Subscription Video Download Modal */}
      {isDownloadModalOpen && (
        <DownloadModal
          isOpen={isDownloadModalOpen}
          onClose={() => setIsDownloadModalOpen(false)}
          video={video}
        />
      )}
    </div>
  );
};

export default WatchPage;
