/**
 * VidTube Custom Player Control Bar
 * Responsive YouTube-inspired control bar featuring +/-10s seek, volume slider,
 * speed selector (0.5x–2x), quality selector, WebVTT captions, autoplay toggle,
 * remaining time readout, PiP, Theater mode, and Fullscreen controls.
 */
import React, { useState, useRef, useEffect } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  Volume1,
  VolumeX,
  Maximize,
  Minimize,
  RectangleHorizontal,
  Settings,
  PictureInPicture2,
  SkipForward,
  Captions,
  Check
} from 'lucide-react';
import ProgressBar from './ProgressBar';
import { formatDuration } from '../../utils/formatters';

export const PLAYBACK_SPEEDS = [0.5, 1, 1.25, 1.5, 2];

export const PlayerControls = ({
  isPlaying = false,
  isEnded = false,
  currentTime = 0,
  duration = 0,
  bufferedTime = 0,
  poster = '',
  previewThumbnails = null,
  volume = 1,
  isMuted = false,
  playbackSpeed = 1,
  qualityLevels = [],
  currentQuality = -1,
  activeResolutionLabel = '',
  subtitles = [],
  captionsEnabled = false,
  activeSubtitleIndex = -1,
  autoplayEnabled = true,
  isTheaterMode = false,
  isFullscreen = false,
  isPipSupported = false,
  isPipActive = false,
  onPlayPause,
  onSeek,
  onSeekRelative,
  onVolumeChange,
  onToggleMute,
  onSpeedChange,
  onQualityChange,
  onToggleCaptions,
  onSelectSubtitle,
  onToggleAutoplay,
  onToggleTheater,
  onToggleFullscreen,
  onTogglePip,
  onNextVideo,
  onInteractionChange
}) => {
  const [activeMenu, setActiveMenu] = useState(null); // 'settings' | 'speed' | 'quality' | 'captions' | null
  const [showVolumeSlider, setShowVolumeSlider] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [showRemaining, setShowRemaining] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    onInteractionChange?.(Boolean(activeMenu) || isScrubbing);
  }, [activeMenu, isScrubbing, onInteractionChange]);

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setActiveMenu(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, []);

  const getVolumeIcon = () => {
    if (isMuted || volume === 0) return <VolumeX className="w-5 h-5 text-white" />;
    if (volume < 0.5) return <Volume1 className="w-5 h-5 text-white" />;
    return <Volume2 className="w-5 h-5 text-white" />;
  };

  const getQualityLabel = () => {
    if (currentQuality === -1) {
      return activeResolutionLabel ? `Auto (${activeResolutionLabel})` : 'Auto';
    }
    const found = qualityLevels.find((q) => q.levelIndex === currentQuality);
    return found ? found.label : activeResolutionLabel || 'Auto';
  };

  const remainingSeconds = Math.max(0, (duration || 0) - (currentTime || 0));
  const hasSubtitles = Array.isArray(subtitles) && subtitles.length > 0;
  const activeSubtitleLabel =
    captionsEnabled && activeSubtitleIndex >= 0 && subtitles[activeSubtitleIndex]
      ? subtitles[activeSubtitleIndex].label
      : 'Off';

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute inset-x-0 bottom-0 z-20 flex flex-col justify-end px-2.5 sm:px-4 pb-2 pt-12 bg-gradient-to-t from-black/85 via-black/45 to-transparent"
    >
      {/* Interactive Timeline with Hover Preview */}
      <ProgressBar
        currentTime={currentTime}
        duration={duration}
        bufferedTime={bufferedTime}
        poster={poster}
        previewThumbnails={previewThumbnails}
        onSeek={onSeek}
        onDragStateChange={setIsScrubbing}
      />

      {/* Bottom Controls Row */}
      <div className="flex items-center justify-between text-white select-none mt-1 gap-1">
        {/* Left Controls */}
        <div className="flex items-center gap-0.5 sm:gap-1.5 min-w-0">
          {/* Play / Pause / Replay */}
          <button
            type="button"
            onClick={onPlayPause}
            aria-label={isEnded ? 'Replay video' : isPlaying ? 'Pause (k)' : 'Play (k)'}
            title={isEnded ? 'Replay video' : isPlaying ? 'Pause (k)' : 'Play (k)'}
            className="p-2 rounded-full hover:bg-white/15 active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {isEnded ? (
              <RotateCcw className="w-5 h-5 text-white" />
            ) : isPlaying ? (
              <Pause className="w-5 h-5 fill-white text-white" />
            ) : (
              <Play className="w-5 h-5 fill-white text-white" />
            )}
          </button>

          {/* Seek Backward 10s */}
          <button
            type="button"
            onClick={() => onSeekRelative?.(-10)}
            aria-label="Rewind 10 seconds (Left Arrow)"
            title="Rewind 10s (←)"
            className="relative p-2 rounded-full hover:bg-white/15 active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <RotateCcw className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white" />
            <span className="sr-only">-10s</span>
          </button>

          {/* Seek Forward 10s */}
          <button
            type="button"
            onClick={() => onSeekRelative?.(10)}
            aria-label="Forward 10 seconds (Right Arrow)"
            title="Forward 10s (→)"
            className="relative p-2 rounded-full hover:bg-white/15 active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <RotateCw className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white" />
            <span className="sr-only">+10s</span>
          </button>

          {/* Next Video */}
          {onNextVideo && (
            <button
              type="button"
              onClick={onNextVideo}
              aria-label="Next video (Shift+N)"
              title="Next video (Shift+N)"
              className="hidden sm:inline-flex p-2 rounded-full hover:bg-white/15 active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <SkipForward className="w-5 h-5 fill-white text-white" />
            </button>
          )}

          {/* Volume Mute + Responsive Slider */}
          <div
            className="flex items-center"
            onMouseEnter={() => setShowVolumeSlider(true)}
            onMouseLeave={() => setShowVolumeSlider(false)}
          >
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Unmute (m)' : 'Mute (m)'}
              title={isMuted ? 'Unmute (m)' : 'Mute (m)'}
              className="p-2 rounded-full hover:bg-white/15 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {getVolumeIcon()}
            </button>

            <div
              className={`flex items-center transition-all motion-reduce:transition-none duration-200 overflow-hidden ${
                showVolumeSlider ? 'w-16 sm:w-20 opacity-100 ml-1 mr-1' : 'w-12 sm:w-0 opacity-90 sm:opacity-0 sm:focus-within:w-20 sm:focus-within:opacity-100'
              }`}
            >
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                aria-label="Volume slider"
                className="w-full h-1 bg-white/30 rounded-lg appearance-none cursor-pointer accent-white hover:accent-[#FF0033] touch-none"
              />
            </div>
          </div>

          {/* Time Readout: Current / Total & Remaining */}
          <button
            type="button"
            onClick={() => setShowRemaining((prev) => !prev)}
            title="Click to toggle remaining time"
            aria-label={`Elapsed ${formatDuration(currentTime)} of ${formatDuration(duration)}, remaining ${formatDuration(remainingSeconds)}`}
            className="text-[11px] sm:text-[13px] font-mono tracking-tight ml-1 px-1.5 py-1 rounded hover:bg-white/10 text-white/95 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <span>{formatDuration(currentTime)}</span>
            <span className="mx-1 text-white/55">/</span>
            <span>{showRemaining ? `-${formatDuration(remainingSeconds)}` : formatDuration(duration)}</span>
            <span className="hidden md:inline text-white/60 ml-1.5 text-[11px]">
              (-{formatDuration(remainingSeconds)})
            </span>
          </button>
        </div>

        {/* Right Controls */}
        <div className="relative flex items-center gap-0.5 sm:gap-1" ref={menuRef}>
          {/* Autoplay Next Quick Toggle */}
          {onToggleAutoplay && (
            <button
              type="button"
              role="switch"
              aria-checked={autoplayEnabled}
              aria-label={autoplayEnabled ? 'Autoplay is on' : 'Autoplay is off'}
              title={autoplayEnabled ? 'Autoplay is on' : 'Autoplay is off'}
              onClick={onToggleAutoplay}
              className="hidden sm:inline-flex items-center px-2 py-1 rounded-full hover:bg-white/15 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <div
                className={`w-7 h-3.5 rounded-full relative transition-colors ${
                  autoplayEnabled ? 'bg-white/90' : 'bg-white/30'
                }`}
              >
                <span
                  className={`absolute top-0.5 w-2.5 h-2.5 rounded-full transition-transform ${
                    autoplayEnabled
                      ? 'translate-x-4 bg-[#FF0033]'
                      : 'translate-x-0.5 bg-neutral-300'
                  }`}
                />
              </div>
            </button>
          )}

          {/* Captions / Subtitles Toggle */}
          <button
            type="button"
            onClick={() => {
              if (!hasSubtitles) return;
              onToggleCaptions?.();
            }}
            aria-disabled={!hasSubtitles}
            aria-pressed={hasSubtitles && captionsEnabled}
            aria-label={
              hasSubtitles
                ? captionsEnabled
                  ? 'Turn off captions (c)'
                  : 'Turn on captions (c)'
                : 'Subtitles unavailable for this video'
            }
            title={
              hasSubtitles
                ? captionsEnabled
                  ? 'Turn off captions (c)'
                  : 'Turn on captions (c)'
                : 'Subtitles unavailable'
            }
            className={`relative p-2 rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
              hasSubtitles ? 'hover:bg-white/15 cursor-pointer' : 'opacity-40 cursor-not-allowed'
            }`}
          >
            <Captions className="w-5 h-5 text-white" />
            {hasSubtitles && captionsEnabled && (
              <span className="absolute left-2 right-2 bottom-1 h-0.5 bg-[#FF0033] rounded-full" />
            )}
          </button>

          {/* Settings Menu Trigger */}
          <button
            type="button"
            onClick={() => setActiveMenu((prev) => (prev ? null : 'settings'))}
            aria-label="Player settings"
            aria-expanded={Boolean(activeMenu)}
            title="Settings"
            className={`p-2 rounded-full hover:bg-white/15 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
              activeMenu ? 'bg-white/20' : ''
            }`}
          >
            <Settings className={`w-5 h-5 text-white transition-transform duration-200 ${activeMenu ? 'rotate-45' : ''}`} />
          </button>

          {/* Popover: Main Settings */}
          {activeMenu === 'settings' && (
            <div className="absolute right-0 bottom-12 w-60 rounded-xl bg-[#181818]/95 backdrop-blur-md border border-neutral-700/80 shadow-2xl py-1.5 text-xs text-white z-50 overflow-hidden">
              <div className="px-3 py-1.5 border-b border-neutral-700/60 font-semibold text-neutral-400 text-[11px] uppercase tracking-wider">
                Player Settings
              </div>

              {onToggleAutoplay && (
                <button
                  type="button"
                  onClick={onToggleAutoplay}
                  className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-white/10 transition text-left"
                >
                  <span>Autoplay next video</span>
                  <span className={`font-semibold ${autoplayEnabled ? 'text-[#FF0033]' : 'text-neutral-400'}`}>
                    {autoplayEnabled ? 'On' : 'Off'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveMenu('speed')}
                className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-white/10 transition text-left"
              >
                <span>Playback speed (&lt;/&gt;)</span>
                <span className="text-neutral-300 flex items-center gap-1">
                  {playbackSpeed === 1 ? '1× (Normal)' : `${playbackSpeed}×`}
                  <span>&rsaquo;</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveMenu('captions')}
                className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-white/10 transition text-left"
              >
                <span>Subtitles / CC (c)</span>
                <span className="text-neutral-300 flex items-center gap-1">
                  {hasSubtitles ? activeSubtitleLabel : 'Unavailable'}
                  <span>&rsaquo;</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveMenu('quality')}
                className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-white/10 transition text-left"
              >
                <span>Quality</span>
                <span className="text-neutral-300 flex items-center gap-1">
                  {getQualityLabel()}
                  <span>&rsaquo;</span>
                </span>
              </button>
            </div>
          )}

          {/* Popover: Speeds */}
          {activeMenu === 'speed' && (
            <div className="absolute right-0 bottom-12 w-52 rounded-xl bg-[#181818]/95 backdrop-blur-md border border-neutral-700/80 shadow-2xl py-1.5 text-xs text-white z-50">
              <button
                type="button"
                onClick={() => setActiveMenu('settings')}
                className="w-full flex items-center gap-2 px-3 py-2 border-b border-neutral-700/60 font-semibold text-neutral-300 hover:bg-white/10 text-left"
              >
                <span>&lsaquo;</span>
                <span>Playback speed</span>
              </button>
              <div className="py-1">
                {PLAYBACK_SPEEDS.map((speed) => (
                  <button
                    key={speed}
                    type="button"
                    onClick={() => {
                      onSpeedChange(speed);
                      setActiveMenu(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 hover:bg-white/10 transition text-left"
                  >
                    <span>{speed === 1 ? '1× (Normal)' : `${speed}×`}</span>
                    {playbackSpeed === speed && <Check className="w-4 h-4 text-[#FF0033]" />}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Popover: Captions */}
          {activeMenu === 'captions' && (
            <div className="absolute right-0 bottom-12 w-56 rounded-xl bg-[#181818]/95 backdrop-blur-md border border-neutral-700/80 shadow-2xl py-1.5 text-xs text-white z-50">
              <button
                type="button"
                onClick={() => setActiveMenu('settings')}
                className="w-full flex items-center gap-2 px-3 py-2 border-b border-neutral-700/60 font-semibold text-neutral-300 hover:bg-white/10 text-left"
              >
                <span>&lsaquo;</span>
                <span>Subtitles / CC</span>
              </button>
              {hasSubtitles ? (
                <div className="max-h-56 overflow-y-auto py-1">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSubtitle?.(-1);
                      setActiveMenu(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 hover:bg-white/10 transition text-left"
                  >
                    <span>Off</span>
                    {!captionsEnabled && <Check className="w-4 h-4 text-[#FF0033]" />}
                  </button>
                  {subtitles.map((track, idx) => (
                    <button
                      key={`${track.language}-${idx}`}
                      type="button"
                      onClick={() => {
                        onSelectSubtitle?.(idx);
                        setActiveMenu(null);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 hover:bg-white/10 transition text-left"
                    >
                      <span>{track.label || track.language?.toUpperCase()}</span>
                      {captionsEnabled && activeSubtitleIndex === idx && (
                        <Check className="w-4 h-4 text-[#FF0033]" />
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="px-3 py-3 text-[11px] text-neutral-400">
                  No subtitle tracks are available for this video.
                </div>
              )}
            </div>
          )}

          {/* Popover: Quality */}
          {activeMenu === 'quality' && (
            <div className="absolute right-0 bottom-12 w-56 rounded-xl bg-[#181818]/95 backdrop-blur-md border border-neutral-700/80 shadow-2xl py-1.5 text-xs text-white z-50">
              <button
                type="button"
                onClick={() => setActiveMenu('settings')}
                className="w-full flex items-center gap-2 px-3 py-2 border-b border-neutral-700/60 font-semibold text-neutral-300 hover:bg-white/10 text-left"
              >
                <span>&lsaquo;</span>
                <span>Quality</span>
              </button>
              <div className="max-h-56 overflow-y-auto py-1">
                {qualityLevels.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onQualityChange(-1);
                        setActiveMenu(null);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 hover:bg-white/10 transition text-left"
                    >
                      <div className="flex flex-col">
                        <span>Auto</span>
                        <span className="text-[10px] text-neutral-400">
                          {activeResolutionLabel ? `Adaptive (${activeResolutionLabel})` : 'Adaptive multi-bitrate'}
                        </span>
                      </div>
                      {currentQuality === -1 && <Check className="w-4 h-4 text-[#FF0033]" />}
                    </button>
                    {qualityLevels.map((lvl) => (
                      <button
                        key={lvl.levelIndex}
                        type="button"
                        onClick={() => {
                          onQualityChange(lvl.levelIndex);
                          setActiveMenu(null);
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 hover:bg-white/10 transition text-left"
                      >
                        <span>{lvl.label}</span>
                        {currentQuality === lvl.levelIndex && (
                          <Check className="w-4 h-4 text-[#FF0033]" />
                        )}
                      </button>
                    ))}
                  </>
                ) : (
                  <div className="px-3 py-2.5 space-y-0.5">
                    <div className="flex items-center justify-between">
                      <span>{activeResolutionLabel || 'Standard HD'}</span>
                      <Check className="w-4 h-4 text-[#FF0033]" />
                    </div>
                    <p className="text-[10px] text-neutral-400">
                      Single resolution stream available for this video
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Picture in Picture */}
          <button
            type="button"
            onClick={() => isPipSupported && onTogglePip?.()}
            aria-disabled={!isPipSupported}
            aria-pressed={isPipActive}
            aria-label={isPipSupported ? 'Picture in picture (p)' : 'Picture in picture unsupported'}
            title={isPipSupported ? 'Picture-in-Picture (p)' : 'Picture-in-Picture not supported in this browser'}
            className={`p-2 rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
              isPipSupported ? 'hover:bg-white/15 cursor-pointer' : 'opacity-40 cursor-not-allowed'
            }`}
          >
            <PictureInPicture2 className={`w-5 h-5 ${isPipActive ? 'text-[#FF0033]' : 'text-white'}`} />
          </button>

          {/* Theater Mode */}
          {onToggleTheater && (
            <button
              type="button"
              onClick={onToggleTheater}
              aria-pressed={isTheaterMode}
              aria-label={isTheaterMode ? 'Default view (t)' : 'Theater mode (t)'}
              title={isTheaterMode ? 'Default view (t)' : 'Theater mode (t)'}
              className="hidden sm:inline-flex p-2 rounded-full hover:bg-white/15 active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <RectangleHorizontal
                className={`w-5 h-5 ${isTheaterMode ? 'text-[#FF0033]' : 'text-white'}`}
              />
            </button>
          )}

          {/* Fullscreen */}
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit full screen (f)' : 'Full screen (f)'}
            title={isFullscreen ? 'Exit full screen (f)' : 'Full screen (f)'}
            className="p-2 rounded-full hover:bg-white/15 active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {isFullscreen ? (
              <Minimize className="w-5 h-5 text-white" />
            ) : (
              <Maximize className="w-5 h-5 text-white" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default PlayerControls;
