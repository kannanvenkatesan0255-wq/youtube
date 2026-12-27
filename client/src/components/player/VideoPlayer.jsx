/**
 * VidTube Custom HTML5 Video Player
 * Production player with HLS adaptive streaming, MP4 fallback, WebVTT subtitles,
 * hover timeline preview, 16 keyboard shortcuts, mobile touch gestures,
 * anti-seek completion tracking, smart resume/restart, single-active-player lock,
 * Picture-in-Picture, Theater mode, Fullscreen, and Autoplay countdown overlay.
 */
import React, { useState, useRef, useEffect, useCallback, useId } from 'react';
import Hls from 'hls.js';
import {
  Play,
  RotateCcw,
  Loader2,
  AlertTriangle,
  SkipForward,
  X
} from 'lucide-react';
import PlayerControls, { PLAYBACK_SPEEDS } from './PlayerControls';
import {
  registerPlayerInstance,
  unregisterPlayerInstance,
  notifyPlayerStarted
} from '../../utils/playerRegistry';
import { formatDuration } from '../../utils/formatters';

export const VideoPlayer = ({
  videoId,
  src,
  hlsUrl,
  poster,
  title = 'VidTube Video',
  resolution = '',
  subtitles = [],
  previewThumbnails = null,
  initialTime = 0,
  wasCompleted = false,
  completionThresholdPercent = 90,
  maxStreamingQuality = 'auto',
  isTheaterMode = false,
  autoplayEnabled = true,
  nextVideo = null,
  onToggleTheater,
  onToggleAutoplay,
  onTimeUpdate,
  onSaveProgress,
  onEnded,
  onNextVideo
}) => {
  const instanceId = useId();
  const containerRef = useRef(null);
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const controlsTimeoutRef = useRef(null);
  const osdTimeoutRef = useRef(null);
  const initialSeekDoneRef = useRef(false);
  const lastPlaybackTickRef = useRef(null);
  const lastPeriodicSaveRef = useRef(0);
  const cumulativeWatchRef = useRef(0);
  const seekedToEndRef = useRef(false);
  const lastTapRef = useRef({ time: 0, side: null });
  const interactionActiveRef = useRef(false);

  // Playback states
  const [isPlaying, setIsPlaying] = useState(false);
  const [isEnded, setIsEnded] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [playbackError, setPlaybackError] = useState(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // User preferences
  const [volume, setVolume] = useState(() => {
    const saved = localStorage.getItem('vidtube_player_volume');
    return saved !== null && !Number.isNaN(parseFloat(saved)) ? parseFloat(saved) : 1;
  });
  const [isMuted, setIsMuted] = useState(() => {
    return localStorage.getItem('vidtube_player_muted') === 'true';
  });
  const [playbackSpeed, setPlaybackSpeed] = useState(() => {
    const saved = parseFloat(localStorage.getItem('vidtube_player_speed') || '1');
    return PLAYBACK_SPEEDS.includes(saved) ? saved : 1;
  });

  // Streaming quality & Subtitles
  const [qualityLevels, setQualityLevels] = useState([]);
  const [currentQuality, setCurrentQuality] = useState(-1);
  const [hasAdaptiveHls, setHasAdaptiveHls] = useState(false);
  const [activeResolutionLabel, setActiveResolutionLabel] = useState(resolution || '');
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [activeSubtitleIndex, setActiveSubtitleIndex] = useState(-1);

  // UI & Overlay states
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPipActive, setIsPipActive] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [controlsPinned, setControlsPinned] = useState(false);
  const [osdMessage, setOsdMessage] = useState('');
  const [showResumeBanner, setShowResumeBanner] = useState(false);
  const [autoplayCountdown, setAutoplayCountdown] = useState(null);

  const isPipSupported =
    typeof document !== 'undefined' &&
    Boolean(document.pictureInPictureEnabled || typeof HTMLVideoElement?.prototype?.webkitSetPresentationMode === 'function');

  const showOsd = useCallback((msg) => {
    setOsdMessage(msg);
    if (osdTimeoutRef.current) clearTimeout(osdTimeoutRef.current);
    osdTimeoutRef.current = setTimeout(() => setOsdMessage(''), 1200);
  }, []);

  /**
   * Register instance in global single-active-player registry
   */
  useEffect(() => {
    registerPlayerInstance(instanceId, () => {
      const video = videoRef.current;
      if (video && !video.paused) {
        video.pause();
      }
    });
    return () => {
      unregisterPlayerInstance(instanceId);
    };
  }, [instanceId]);

  /**
   * Reset playback trackers when videoId or source changes
   */
  useEffect(() => {
    initialSeekDoneRef.current = false;
    lastPlaybackTickRef.current = null;
    lastPeriodicSaveRef.current = 0;
    cumulativeWatchRef.current = 0;
    seekedToEndRef.current = false;
    setPlaybackError(null);
    setAutoplayCountdown(null);
    setIsEnded(false);
    setActiveResolutionLabel(resolution || '');

    const validSubs = Array.isArray(subtitles) ? subtitles : [];
    const defaultSubIdx = validSubs.findIndex((s) => s.isDefault);
    setActiveSubtitleIndex(defaultSubIdx >= 0 ? defaultSubIdx : validSubs.length > 0 ? 0 : -1);
    setCaptionsEnabled(defaultSubIdx >= 0);
  }, [videoId, src, hlsUrl, resolution, subtitles]);

  /**
   * Show clear Resume / Start-from-beginning banner when saved initialTime exists
   */
  useEffect(() => {
    if (initialTime > 5) {
      setShowResumeBanner(true);
      const t = setTimeout(() => setShowResumeBanner(false), 7000);
      return () => clearTimeout(t);
    }
    setShowResumeBanner(false);
    return undefined;
  }, [initialTime, videoId]);

  /**
   * Sync subtitle tracks visibility on native <video> textTracks
   */
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !video.textTracks) return;
    for (let i = 0; i < video.textTracks.length; i += 1) {
      video.textTracks[i].mode = captionsEnabled && i === activeSubtitleIndex ? 'showing' : 'disabled';
    }
  }, [captionsEnabled, activeSubtitleIndex, subtitles, src, hlsUrl]);

  /**
   * Initialize Media Stream (HLS.js -> Native HLS -> Direct MP4)
   */
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setQualityLevels([]);
    setCurrentQuality(-1);
    setHasAdaptiveHls(false);
    setIsLoading(true);
    setIsBuffering(false);

    const targetHls = hlsUrl && hlsUrl.trim().length > 0 ? hlsUrl : null;
    const targetMp4 = src && src.trim().length > 0 ? src : null;

    if (!targetHls && !targetMp4) {
      setIsLoading(false);
      setPlaybackError('No valid video stream URL is available for this video.');
      return undefined;
    }

    if (targetHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 90
      });
      hlsRef.current = hls;
      hls.attachMedia(video);

      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        hls.loadSource(targetHls);
      });

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        setIsLoading(false);
        setHasAdaptiveHls(true);

        if (data.levels && data.levels.length > 0) {
          const capHeight =
            maxStreamingQuality && maxStreamingQuality !== 'auto'
              ? parseInt(String(maxStreamingQuality).replace(/\D/g, ''), 10) || 1080
              : 4320;

          const allLevels = data.levels.map((level, idx) => ({
            label: level.height ? `${level.height}p` : `Level ${idx + 1}`,
            levelIndex: idx,
            height: level.height || 0,
            bitrate: level.bitrate
          }));

          const allowed = allLevels.filter((l) => !l.height || l.height <= capHeight);
          const formattedLevels = allowed.length > 0 ? allowed : [allLevels[allLevels.length - 1]];
          formattedLevels.sort((a, b) => b.height - a.height);
          setQualityLevels(formattedLevels);

          const highestAllowedIdx = formattedLevels.reduce(
            (best, l) => (l.height <= capHeight && l.levelIndex > best ? l.levelIndex : best),
            -1
          );
          if (highestAllowedIdx >= 0) {
            hls.autoLevelCapping = highestAllowedIdx;
            const matched = formattedLevels.find((l) => l.levelIndex === highestAllowedIdx);
            if (matched?.label) setActiveResolutionLabel(matched.label);
          }
        }
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        const level = hls.levels?.[data.level];
        if (level?.height) {
          setActiveResolutionLabel(`${level.height}p`);
        }
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (targetMp4) {
              hls.destroy();
              hlsRef.current = null;
              setHasAdaptiveHls(false);
              video.src = targetMp4;
              video.load();
            } else {
              setIsLoading(false);
              setIsBuffering(false);
              setPlaybackError('Network connection interrupted while loading video stream.');
            }
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else if (targetMp4) {
            hls.destroy();
            hlsRef.current = null;
            setHasAdaptiveHls(false);
            video.src = targetMp4;
            video.load();
          } else {
            hls.destroy();
            hlsRef.current = null;
            setIsLoading(false);
            setIsBuffering(false);
            setPlaybackError('Media playback failed. Please try again.');
          }
        }
      });
    } else if (targetHls && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = targetHls;
      setHasAdaptiveHls(true);
      setIsLoading(false);
    } else if (targetMp4) {
      video.src = targetMp4;
      setHasAdaptiveHls(false);
      setIsLoading(false);
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [src, hlsUrl, maxStreamingQuality, retryNonce]);

  /**
   * Apply volume/mute & speed preferences
   */
  useEffect(() => {
    if (!videoRef.current) return;
    videoRef.current.volume = isMuted ? 0 : volume;
    videoRef.current.muted = isMuted;
    localStorage.setItem('vidtube_player_volume', String(volume));
    localStorage.setItem('vidtube_player_muted', String(isMuted));
  }, [volume, isMuted]);

  useEffect(() => {
    if (!videoRef.current) return;
    videoRef.current.playbackRate = playbackSpeed;
    localStorage.setItem('vidtube_player_speed', String(playbackSpeed));
  }, [playbackSpeed]);

  /**
   * Auto-hide controls after 3s of inactivity while playing (never while paused or interacting)
   */
  const resetControlsTimer = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    if (isPlaying && !controlsPinned && !interactionActiveRef.current) {
      controlsTimeoutRef.current = setTimeout(() => {
        if (!controlsPinned && !interactionActiveRef.current) {
          setControlsVisible(false);
        }
      }, 3000);
    }
  }, [isPlaying, controlsPinned]);

  useEffect(() => {
    resetControlsTimer();
    return () => {
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    };
  }, [isPlaying, controlsPinned, resetControlsTimer]);

  /**
   * Persist progress helper
   */
  const flushProgress = useCallback(
    (trigger = 'periodic', overrideTime = null, isRestart = false) => {
      const video = videoRef.current;
      if (!video || !onSaveProgress) return;
      const totalDur = video.duration || duration || 0;
      const pos = overrideTime !== null ? overrideTime : video.currentTime || 0;
      if (totalDur <= 0 && pos <= 0) return;

      onSaveProgress({
        currentTime: pos,
        duration: totalDur,
        cumulativeWatchedSeconds: cumulativeWatchRef.current,
        seekedToEnd: seekedToEndRef.current,
        isRestart,
        trigger
      });
    },
    [duration, onSaveProgress]
  );

  /**
   * Save best-effort progress when tab closes / refreshes / becomes hidden
   */
  useEffect(() => {
    const handleVisibilityOrUnload = () => {
      if (document.visibilityState === 'hidden') {
        flushProgress('pagehide');
      }
    };
    const handlePageHide = () => flushProgress('pagehide');

    document.addEventListener('visibilitychange', handleVisibilityOrUnload);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrUnload);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [flushProgress]);

  /**
   * Buffered range tracker (updates even while paused as browser downloads segments)
   */
  const updateBufferedRange = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.buffered || video.buffered.length === 0) return;
    const nowPos = video.currentTime || 0;
    for (let i = video.buffered.length - 1; i >= 0; i -= 1) {
      if (video.buffered.start(i) <= nowPos + 0.5) {
        setBufferedTime(video.buffered.end(i));
        break;
      }
    }
  }, []);

  /**
   * Autoplay Countdown Ticker when Video Ends
   */
  useEffect(() => {
    if (autoplayCountdown === null) return undefined;
    if (autoplayCountdown <= 0) {
      setAutoplayCountdown(null);
      onNextVideo?.();
      return undefined;
    }
    const timer = setTimeout(() => {
      setAutoplayCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [autoplayCountdown, onNextVideo]);

  // Cancel countdown if user turns off autoplay mid-countdown
  useEffect(() => {
    if (!autoplayEnabled && autoplayCountdown !== null) {
      setAutoplayCountdown(null);
    }
  }, [autoplayEnabled, autoplayCountdown]);

  /**
   * Video DOM Event Handlers
   */
  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;

    const totalDur = video.duration || 0;
    setDuration(totalDur);
    setIsLoading(false);
    updateBufferedRange();

    if (!activeResolutionLabel && video.videoHeight) {
      setActiveResolutionLabel(`${video.videoHeight}p`);
    }

    if (!initialSeekDoneRef.current && initialTime > 5 && totalDur > 0 && initialTime < totalDur - 5) {
      video.currentTime = initialTime;
      setCurrentTime(initialTime);
      cumulativeWatchRef.current = Math.max(cumulativeWatchRef.current, Math.floor(initialTime * 0.6));
      initialSeekDoneRef.current = true;
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    const nowTime = video.currentTime || 0;
    const totalDur = video.duration || duration || 0;

    // Accumulate legitimate real playback time (ignores discontinuous timeline jumps)
    if (!video.paused && !video.seeking && lastPlaybackTickRef.current !== null) {
      const dt = nowTime - lastPlaybackTickRef.current;
      if (dt > 0 && dt <= 2.5) {
        cumulativeWatchRef.current += dt;
      }
    }
    lastPlaybackTickRef.current = nowTime;

    setCurrentTime(nowTime);
    updateBufferedRange();
    onTimeUpdate?.(nowTime, totalDur);

    // Periodic progress persistence every ~10 seconds during playback
    const floored = Math.floor(nowTime);
    if (!video.paused && floored >= 3 && Math.abs(floored - lastPeriodicSaveRef.current) >= 10) {
      lastPeriodicSaveRef.current = floored;
      flushProgress('periodic', nowTime);
    }
  };

  const handlePlay = () => {
    notifyPlayerStarted(instanceId);
    lastPlaybackTickRef.current = videoRef.current?.currentTime ?? 0;
    setIsPlaying(true);
    setIsEnded(false);
    setAutoplayCountdown(null);
    resetControlsTimer();
  };

  const handlePause = () => {
    lastPlaybackTickRef.current = null;
    setIsPlaying(false);
    setControlsVisible(true);
    flushProgress('pause');
  };

  const handleVideoEnded = () => {
    lastPlaybackTickRef.current = null;
    setIsPlaying(false);
    setIsEnded(true);
    setControlsVisible(true);
    flushProgress('ended', videoRef.current?.duration || duration);
    onEnded?.();

    if (autoplayEnabled && nextVideo && onNextVideo) {
      setAutoplayCountdown(5);
    }
  };

  const handleVideoError = () => {
    setIsLoading(false);
    setIsBuffering(false);
    if (!hasAdaptiveHls) {
      setPlaybackError('Unable to load video stream. Check your network connection or retry.');
    }
  };

  /**
   * Player Action Controls
   */
  const togglePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video || playbackError) return;

    if (isEnded) {
      setAutoplayCountdown(null);
      video.currentTime = 0;
      seekedToEndRef.current = false;
      setIsEnded(false);
      video.play().catch(() => {});
      return;
    }

    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [isEnded, playbackError]);

  const handleSeek = useCallback(
    (targetTime, fromTimelineDrag = false) => {
      const video = videoRef.current;
      if (!video) return;
      const totalDur = duration || video.duration || 0;
      const clampedTime = Math.max(0, Math.min(targetTime, totalDur));

      // Detect direct jump near end without watching video content
      const thresholdRatio = (completionThresholdPercent || 90) / 100;
      if (
        !wasCompleted &&
        totalDur > 20 &&
        clampedTime / totalDur >= thresholdRatio &&
        cumulativeWatchRef.current < Math.min(totalDur * 0.45, Math.max(10, totalDur * thresholdRatio * 0.5))
      ) {
        seekedToEndRef.current = true;
      } else if (totalDur > 0 && clampedTime / totalDur < thresholdRatio) {
        seekedToEndRef.current = false;
      }

      lastPlaybackTickRef.current = clampedTime;
      video.currentTime = clampedTime;
      setCurrentTime(clampedTime);
      setIsEnded(false);
      setAutoplayCountdown(null);
      if (!fromTimelineDrag) {
        flushProgress('seek', clampedTime);
      }
      resetControlsTimer();
    },
    [duration, completionThresholdPercent, wasCompleted, flushProgress, resetControlsTimer]
  );

  const handleSeekRelative = useCallback(
    (deltaSeconds) => {
      const video = videoRef.current;
      if (!video) return;
      const target = (video.currentTime || 0) + deltaSeconds;
      handleSeek(target);
      showOsd(`${deltaSeconds > 0 ? `+${deltaSeconds}` : deltaSeconds}s`);
    },
    [handleSeek, showOsd]
  );

  const handleRestartFromBeginning = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setShowResumeBanner(false);
    setAutoplayCountdown(null);
    seekedToEndRef.current = false;
    lastPlaybackTickRef.current = 0;
    video.currentTime = 0;
    setCurrentTime(0);
    setIsEnded(false);
    flushProgress('restart', 0, true);
    video.play().catch(() => {});
  }, [flushProgress]);

  const handleVolumeChange = useCallback((newVol) => {
    const clamped = Math.max(0, Math.min(1, parseFloat(newVol) || 0));
    setVolume(clamped);
    if (clamped > 0) setIsMuted(false);
    else setIsMuted(true);
    showOsd(`Volume ${Math.round(clamped * 100)}%`);
  }, [showOsd]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      showOsd(next ? 'Muted' : `Volume ${Math.round(volume * 100)}%`);
      return next;
    });
  }, [volume, showOsd]);

  const handleSpeedChange = useCallback((speed) => {
    setPlaybackSpeed(speed);
    showOsd(`Speed ${speed}×`);
  }, [showOsd]);

  const stepSpeed = useCallback(
    (direction) => {
      const idx = PLAYBACK_SPEEDS.indexOf(playbackSpeed);
      const baseIdx = idx === -1 ? PLAYBACK_SPEEDS.indexOf(1) : idx;
      const nextIdx = Math.max(0, Math.min(PLAYBACK_SPEEDS.length - 1, baseIdx + direction));
      const nextSpeed = PLAYBACK_SPEEDS[nextIdx];
      setPlaybackSpeed(nextSpeed);
      showOsd(`Speed ${nextSpeed}×`);
    },
    [playbackSpeed, showOsd]
  );

  const handleQualityChange = useCallback(
    (levelIndex) => {
      if (levelIndex !== -1 && !qualityLevels.some((l) => l.levelIndex === levelIndex)) return;
      setCurrentQuality(levelIndex);
      if (hlsRef.current) {
        hlsRef.current.currentLevel = levelIndex;
      }
      const label =
        levelIndex === -1
          ? 'Auto quality'
          : qualityLevels.find((l) => l.levelIndex === levelIndex)?.label || 'Quality updated';
      showOsd(label);
    },
    [qualityLevels, showOsd]
  );

  const toggleCaptions = useCallback(() => {
    if (!Array.isArray(subtitles) || subtitles.length === 0) {
      showOsd('No captions available');
      return;
    }
    setCaptionsEnabled((prev) => {
      const next = !prev;
      if (next && activeSubtitleIndex < 0) setActiveSubtitleIndex(0);
      showOsd(next ? 'Captions On' : 'Captions Off');
      return next;
    });
  }, [subtitles, activeSubtitleIndex, showOsd]);

  const selectSubtitleTrack = useCallback((idx) => {
    if (idx < 0) {
      setCaptionsEnabled(false);
      showOsd('Captions Off');
    } else {
      setActiveSubtitleIndex(idx);
      setCaptionsEnabled(true);
      showOsd(`Captions: ${subtitles[idx]?.label || 'On'}`);
    }
  }, [subtitles, showOsd]);

  const toggleFullscreen = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    if (!document.fullscreenElement) {
      (container.requestFullscreen || container.webkitRequestFullscreen)?.call(container)?.catch?.(() => {});
    } else {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
    }
  }, []);

  const togglePip = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !isPipSupported) return;

    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof video.requestPictureInPicture === 'function') {
        await video.requestPictureInPicture();
      } else if (typeof video.webkitSetPresentationMode === 'function') {
        const nextMode = video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
        video.webkitSetPresentationMode(nextMode);
      }
    } catch {
      showOsd('Picture-in-Picture unavailable');
    }
  }, [isPipSupported, showOsd]);

  // Track Fullscreen & PiP DOM events
  useEffect(() => {
    const video = videoRef.current;
    const handleFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const handleEnterPip = () => setIsPipActive(true);
    const handleLeavePip = () => setIsPipActive(false);

    document.addEventListener('fullscreenchange', handleFsChange);
    video?.addEventListener('enterpictureinpicture', handleEnterPip);
    video?.addEventListener('leavepictureinpicture', handleLeavePip);

    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      video?.removeEventListener('enterpictureinpicture', handleEnterPip);
      video?.removeEventListener('leavepictureinpicture', handleLeavePip);
    };
  }, []);

  /**
   * Complete Desktop Keyboard Shortcuts (with input & modifier safety guards)
   */
  useEffect(() => {
    const handleKeyDown = (e) => {
      const el = document.activeElement;
      const tag = el?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        el?.isContentEditable ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        return;
      }

      const video = videoRef.current;
      if (!video) return;

      if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        togglePlayPause();
        resetControlsTimer();
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSeekRelative(e.shiftKey ? -30 : -10);
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSeekRelative(e.shiftKey ? 30 : 10);
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleVolumeChange((isMuted ? 0 : volume) + 0.1);
        resetControlsTimer();
        return;
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleVolumeChange((isMuted ? 0 : volume) - 0.1);
        resetControlsTimer();
        return;
      }

      if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleMute();
        resetControlsTimer();
        return;
      }

      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
        resetControlsTimer();
        return;
      }

      if (e.key === 't' || e.key === 'T') {
        if (onToggleTheater) {
          e.preventDefault();
          onToggleTheater();
          resetControlsTimer();
        }
        return;
      }

      if (e.key === 'p' || e.key === 'P') {
        if (isPipSupported) {
          e.preventDefault();
          togglePip();
          resetControlsTimer();
        }
        return;
      }

      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        toggleCaptions();
        resetControlsTimer();
        return;
      }

      if (e.shiftKey && (e.key === 'N' || e.key === 'n')) {
        if (onNextVideo) {
          e.preventDefault();
          onNextVideo();
        }
        return;
      }

      if (e.key === '>' || (e.shiftKey && e.key === '.')) {
        e.preventDefault();
        stepSpeed(1);
        resetControlsTimer();
        return;
      }

      if (e.key === '<' || (e.shiftKey && e.key === ',')) {
        e.preventDefault();
        stepSpeed(-1);
        resetControlsTimer();
        return;
      }

      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        const targetPct = parseInt(e.key, 10) / 10;
        const targetTime = targetPct * (video.duration || duration || 0);
        handleSeek(targetTime);
        showOsd(`${targetPct * 100}%`);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    duration,
    volume,
    isMuted,
    isPipSupported,
    togglePlayPause,
    handleSeekRelative,
    handleVolumeChange,
    toggleMute,
    toggleFullscreen,
    onToggleTheater,
    togglePip,
    toggleCaptions,
    onNextVideo,
    stepSpeed,
    handleSeek,
    showOsd,
    resetControlsTimer
  ]);

  /**
   * Mobile Double-Tap Left/Right to Seek 10s + Touch Controls Show
   */
  const handleTouchTap = (e) => {
    resetControlsTimer();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const touchX = e.changedTouches?.[0]?.clientX;
    if (typeof touchX !== 'number') return;

    const relX = (touchX - rect.left) / rect.width;
    const side = relX < 0.35 ? 'left' : relX > 0.65 ? 'right' : 'center';
    const now = Date.now();

    if (side !== 'center' && lastTapRef.current.side === side && now - lastTapRef.current.time < 320) {
      handleSeekRelative(side === 'left' ? -10 : 10);
      lastTapRef.current = { time: 0, side: null };
    } else {
      lastTapRef.current = { time: now, side };
    }
  };

  const handleRetry = () => {
    setPlaybackError(null);
    setIsLoading(true);
    setRetryNonce((n) => n + 1);
  };

  const showControls = controlsVisible || !isPlaying || controlsPinned || isEnded || Boolean(playbackError);

  return (
    <div
      ref={containerRef}
      onMouseMove={resetControlsTimer}
      onMouseLeave={() => {
        if (isPlaying && !controlsPinned && !interactionActiveRef.current) {
          setControlsVisible(false);
        }
      }}
      onTouchEnd={handleTouchTap}
      className={`relative w-full bg-black select-none overflow-hidden group ${
        isFullscreen
          ? 'h-screen w-screen'
          : isTheaterMode
          ? 'aspect-video max-h-[82vh] w-full'
          : 'aspect-video w-full rounded-none sm:rounded-2xl shadow-xl'
      }`}
    >
      {/* Core HTML5 Video Element */}
      <video
        ref={videoRef}
        poster={poster}
        playsInline
        crossOrigin="anonymous"
        onClick={togglePlayPause}
        onDoubleClick={toggleFullscreen}
        onTimeUpdate={handleTimeUpdate}
        onProgress={updateBufferedRange}
        onLoadedMetadata={handleLoadedMetadata}
        onCanPlay={() => {
          setIsLoading(false);
          setIsBuffering(false);
        }}
        onPlay={handlePlay}
        onPause={handlePause}
        onWaiting={() => setIsBuffering(true)}
        onStalled={() => setIsBuffering(true)}
        onPlaying={() => {
          setIsBuffering(false);
          setIsLoading(false);
        }}
        onEnded={handleVideoEnded}
        onError={handleVideoError}
        className="w-full h-full object-contain cursor-pointer"
        aria-label={title}
      >
        {(Array.isArray(subtitles) ? subtitles : []).map((track, idx) => (
          <track
            key={`${track.language || 'sub'}-${idx}`}
            kind="subtitles"
            src={track.url}
            srcLang={track.language || 'en'}
            label={track.label || track.language || 'Subtitles'}
          />
        ))}
      </video>

      {/* Shortcut / Seek Feedback Pill */}
      {osdMessage && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-black/75 text-white text-xs font-semibold tracking-wide backdrop-blur-sm border border-white/15 z-30"
        >
          {osdMessage}
        </div>
      )}

      {/* Resume / Start from Beginning Prompt */}
      {showResumeBanner && !isEnded && !playbackError && (
        <div className="absolute top-3 left-3 z-30 flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-black/80 text-white text-xs border border-white/15 backdrop-blur-sm shadow-lg">
          <span>Resumed from {formatDuration(initialTime)}</span>
          <button
            type="button"
            onClick={handleRestartFromBeginning}
            className="font-semibold text-[#FF0033] hover:underline"
          >
            Start from beginning
          </button>
          <button
            type="button"
            onClick={() => setShowResumeBanner(false)}
            aria-label="Dismiss resume notice"
            className="text-neutral-400 hover:text-white ml-1"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Loading & Buffering Indicator (never displayed over failed state) */}
      {(isLoading || isBuffering) && !playbackError && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none bg-black/25 z-10">
          <div className="w-14 h-14 rounded-full bg-black/65 flex items-center justify-center backdrop-blur-sm">
            <Loader2 className="w-8 h-8 text-[#FF0033] animate-spin motion-reduce:animate-none" />
          </div>
        </div>
      )}

      {/* Network / Media Error Recovery Overlay */}
      {playbackError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 text-white p-6 text-center z-30">
          <AlertTriangle className="w-12 h-12 text-[#FF0033] mb-3" />
          <h3 className="text-base font-semibold mb-1">Playback Error</h3>
          <p className="text-xs text-neutral-300 max-w-md mb-4">{playbackError}</p>
          <button
            type="button"
            onClick={handleRetry}
            className="px-5 py-2 text-xs font-semibold rounded-full bg-[#FF0033] text-white hover:bg-[#d9002c] transition shadow-md"
          >
            Retry Playback
          </button>
        </div>
      )}

      {/* End of Video: Autoplay Countdown Card or Replay Overlay */}
      {isEnded && !playbackError && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/70 backdrop-blur-xs z-20 p-4">
          {autoplayCountdown !== null && nextVideo ? (
            <div className="w-full max-w-sm bg-[#1f1f1f]/95 border border-neutral-700 rounded-2xl p-4 text-white shadow-2xl space-y-3">
              <div className="flex items-center justify-between text-xs text-neutral-300">
                <span className="font-semibold uppercase tracking-wider text-[11px]">
                  Up next in {autoplayCountdown}s
                </span>
                <button
                  type="button"
                  onClick={() => setAutoplayCountdown(null)}
                  className="text-neutral-400 hover:text-white"
                  aria-label="Cancel autoplay"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-3">
                {nextVideo.thumbnailUrl && (
                  <img
                    src={nextVideo.thumbnailUrl}
                    alt={nextVideo.title || 'Next video'}
                    className="w-28 h-16 rounded-lg object-cover flex-shrink-0 bg-neutral-800"
                  />
                )}
                <div className="min-w-0">
                  <p className="text-sm font-semibold line-clamp-2 leading-snug">
                    {nextVideo.title}
                  </p>
                  {nextVideo.channel?.name && (
                    <p className="text-xs text-neutral-400 truncate mt-0.5">
                      {nextVideo.channel.name}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAutoplayCountdown(null)}
                  className="flex-1 py-2 px-3 rounded-full bg-neutral-700 hover:bg-neutral-600 text-xs font-semibold transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAutoplayCountdown(null);
                    onNextVideo?.();
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-full bg-[#FF0033] hover:bg-[#d9002c] text-xs font-semibold transition"
                >
                  <SkipForward className="w-3.5 h-3.5 fill-white" />
                  <span>Play Now</span>
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={togglePlayPause}
              aria-label="Replay video"
              className="p-4 rounded-full bg-[#FF0033] text-white hover:scale-110 active:scale-95 transition shadow-2xl"
            >
              <RotateCcw className="w-8 h-8" />
            </button>
          )}
        </div>
      )}

      {/* Center Play Overlay when Paused */}
      {!isPlaying && !isLoading && !isBuffering && !isEnded && !playbackError && (
        <div
          onClick={togglePlayPause}
          className="absolute inset-0 flex items-center justify-center bg-black/15 cursor-pointer"
        >
          <div className="w-16 h-16 rounded-full bg-black/60 text-white flex items-center justify-center hover:scale-110 active:scale-95 transition backdrop-blur-sm">
            <Play className="w-8 h-8 fill-white ml-1 text-white" />
          </div>
        </div>
      )}

      {/* Bottom Interactive Controls */}
      <div
        className={`transition-opacity motion-reduce:transition-none duration-300 ${
          showControls ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <PlayerControls
          isPlaying={isPlaying}
          isEnded={isEnded}
          currentTime={currentTime}
          duration={duration}
          bufferedTime={bufferedTime}
          poster={poster}
          previewThumbnails={previewThumbnails}
          volume={volume}
          isMuted={isMuted}
          playbackSpeed={playbackSpeed}
          qualityLevels={qualityLevels}
          currentQuality={currentQuality}
          activeResolutionLabel={activeResolutionLabel}
          subtitles={Array.isArray(subtitles) ? subtitles : []}
          captionsEnabled={captionsEnabled}
          activeSubtitleIndex={activeSubtitleIndex}
          autoplayEnabled={autoplayEnabled}
          isTheaterMode={isTheaterMode}
          isFullscreen={isFullscreen}
          isPipSupported={isPipSupported}
          isPipActive={isPipActive}
          onPlayPause={togglePlayPause}
          onSeek={handleSeek}
          onSeekRelative={handleSeekRelative}
          onVolumeChange={handleVolumeChange}
          onToggleMute={toggleMute}
          onSpeedChange={handleSpeedChange}
          onQualityChange={handleQualityChange}
          onToggleCaptions={toggleCaptions}
          onSelectSubtitle={selectSubtitleTrack}
          onToggleAutoplay={onToggleAutoplay}
          onToggleTheater={onToggleTheater}
          onToggleFullscreen={toggleFullscreen}
          onTogglePip={togglePip}
          onNextVideo={nextVideo ? onNextVideo : null}
          onInteractionChange={(active) => {
            interactionActiveRef.current = active;
            setControlsPinned(active);
          }}
        />
      </div>
    </div>
  );
};

export default VideoPlayer;
