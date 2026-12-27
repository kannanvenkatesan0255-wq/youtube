/**
 * VidTube Custom Interactive Video Timeline & Thumbnail Hover Preview
 * Supports click/drag seeking, buffered progress, touch scrubbing, ARIA slider semantics,
 * and zero-redundant-request sprite/poster preview popovers.
 */
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { formatDuration } from '../../utils/formatters';

export const ProgressBar = ({
  currentTime = 0,
  duration = 0,
  bufferedTime = 0,
  poster = '',
  previewThumbnails = null,
  onSeek,
  onDragStateChange
}) => {
  const barRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hoverPosition, setHoverPosition] = useState(null); // 0 - 1
  const [hoverTime, setHoverTime] = useState(null);
  const [barWidth, setBarWidth] = useState(0);
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    setPosterFailed(false);
  }, [poster, previewThumbnails?.spriteUrl]);

  useEffect(() => {
    onDragStateChange?.(isDragging);
  }, [isDragging, onDragStateChange]);

  const calculatePercentage = useCallback(
    (e) => {
      if (!barRef.current || duration <= 0) return 0;
      const rect = barRef.current.getBoundingClientRect();
      setBarWidth(rect.width);
      const clientX = e.clientX ?? (e.touches && e.touches[0]?.clientX) ?? (e.changedTouches && e.changedTouches[0]?.clientX) ?? 0;
      const offsetX = Math.max(0, Math.min(clientX - rect.left, rect.width));
      return rect.width > 0 ? offsetX / rect.width : 0;
    },
    [duration]
  );

  const handlePointerDown = (e) => {
    e.stopPropagation();
    if (e.cancelable && e.type === 'touchstart') {
      e.preventDefault();
    }
    setIsDragging(true);
    const pct = calculatePercentage(e);
    setHoverPosition(pct);
    setHoverTime(pct * duration);
    onSeek?.(pct * duration, true);
  };

  const handlePointerMove = (e) => {
    const pct = calculatePercentage(e);
    setHoverPosition(pct);
    setHoverTime(pct * duration);

    if (isDragging && onSeek) {
      onSeek(pct * duration, true);
    }
  };

  const handlePointerLeave = () => {
    if (!isDragging) {
      setHoverPosition(null);
      setHoverTime(null);
    }
  };

  useEffect(() => {
    if (!isDragging) return undefined;

    const handleGlobalMove = (e) => {
      if (e.cancelable && e.type === 'touchmove') {
        e.preventDefault();
      }
      const pct = calculatePercentage(e);
      setHoverPosition(pct);
      setHoverTime(pct * duration);
      onSeek?.(pct * duration, true);
    };

    const handleGlobalUp = () => {
      setIsDragging(false);
    };

    window.addEventListener('mousemove', handleGlobalMove);
    window.addEventListener('mouseup', handleGlobalUp);
    window.addEventListener('touchmove', handleGlobalMove, { passive: false });
    window.addEventListener('touchend', handleGlobalUp);

    return () => {
      window.removeEventListener('mousemove', handleGlobalMove);
      window.removeEventListener('mouseup', handleGlobalUp);
      window.removeEventListener('touchmove', handleGlobalMove);
      window.removeEventListener('touchend', handleGlobalUp);
    };
  }, [isDragging, calculatePercentage, duration, onSeek]);

  const spriteStyle = useMemo(() => {
    if (!previewThumbnails?.spriteUrl || hoverTime === null) return null;
    const interval = Math.max(1, previewThumbnails.intervalSeconds || 10);
    const cols = Math.max(1, previewThumbnails.columns || 10);
    const frameW = previewThumbnails.width || 160;
    const frameH = previewThumbnails.height || 90;
    const idx = Math.max(0, Math.floor(hoverTime / interval));
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    return {
      width: `${frameW}px`,
      height: `${frameH}px`,
      backgroundImage: `url(${previewThumbnails.spriteUrl})`,
      backgroundPosition: `-${col * frameW}px -${row * frameH}px`,
      backgroundRepeat: 'no-repeat'
    };
  }, [previewThumbnails, hoverTime]);

  const playedPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const bufferedPercent = duration > 0 ? Math.min(100, Math.max(0, (bufferedTime / duration) * 100)) : 0;
  const hoverPercent = hoverPosition !== null ? hoverPosition * 100 : 0;

  // Clamp tooltip/preview horizontal coordinate cleanly inside timeline bounds
  const safeTooltipLeft = useMemo(() => {
    if (hoverPosition === null) return '0%';
    if (!barWidth || barWidth < 160) return `${hoverPercent}%`;
    const halfCard = spriteStyle || (poster && !posterFailed) ? 74 : 28;
    const px = Math.max(halfCard, Math.min(barWidth - halfCard, hoverPosition * barWidth));
    return `${px}px`;
  }, [hoverPosition, hoverPercent, barWidth, spriteStyle, poster, posterFailed]);

  const handleSliderKeyDown = (e) => {
    if (duration <= 0) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      onSeek?.(currentTime + 5, false);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      onSeek?.(currentTime - 5, false);
    }
  };

  const hasPreviewThumbnail = Boolean(spriteStyle || (poster && !posterFailed));

  return (
    <div
      ref={barRef}
      role="slider"
      tabIndex={0}
      aria-label="Seek timeline"
      aria-valuemin={0}
      aria-valuemax={Math.floor(duration || 0)}
      aria-valuenow={Math.floor(currentTime || 0)}
      aria-valuetext={`${formatDuration(currentTime)} of ${formatDuration(duration)}`}
      onKeyDown={handleSliderKeyDown}
      onMouseDown={handlePointerDown}
      onMouseMove={handlePointerMove}
      onMouseLeave={handlePointerLeave}
      onTouchStart={handlePointerDown}
      className="relative w-full h-5 flex items-center cursor-pointer group select-none py-1 touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF0033] rounded"
    >
      {/* Timeline Hover Preview & Timestamp Popover */}
      {hoverTime !== null && hoverPosition !== null && duration > 0 && (
        <div
          className="absolute bottom-7 transform -translate-x-1/2 flex flex-col items-center pointer-events-none z-30"
          style={{ left: safeTooltipLeft }}
        >
          {hasPreviewThumbnail && (
            <div className="mb-1.5 rounded-lg overflow-hidden border-2 border-white/80 bg-black shadow-2xl">
              {spriteStyle ? (
                <div style={spriteStyle} aria-hidden="true" />
              ) : (
                <img
                  src={poster}
                  alt=""
                  onError={() => setPosterFailed(true)}
                  className="w-32 h-[72px] object-cover block"
                />
              )}
            </div>
          )}
          <div className="px-2 py-0.5 rounded bg-black/90 text-white text-[11px] font-mono font-semibold shadow-md border border-white/10">
            {formatDuration(hoverTime)}
          </div>
        </div>
      )}

      {/* Main Track Background */}
      <div className="relative w-full h-1 group-hover:h-1.5 group-focus-visible:h-1.5 transition-all motion-reduce:transition-none duration-150 bg-white/25 rounded-full overflow-hidden">
        {/* Buffered Range */}
        <div
          className="absolute top-0 bottom-0 left-0 bg-white/45 transition-all motion-reduce:transition-none duration-200"
          style={{ width: `${bufferedPercent}%` }}
        />

        {/* Hover Preview Ghost */}
        {hoverPosition !== null && (
          <div
            className="absolute top-0 bottom-0 left-0 bg-white/30 transition-none"
            style={{ width: `${Math.min(100, Math.max(0, hoverPercent))}%` }}
          />
        )}

        {/* Played Progress */}
        <div
          className="absolute top-0 bottom-0 left-0 bg-[#FF0033] transition-none"
          style={{ width: `${playedPercent}%` }}
        />
      </div>

      {/* Scrubber Thumb Knob */}
      <div
        className={`absolute top-1/2 transform -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-[#FF0033] shadow-md pointer-events-none transition-transform motion-reduce:transition-none duration-100 ${
          isDragging || hoverPosition !== null
            ? 'scale-100 opacity-100'
            : 'scale-0 opacity-0 group-hover:scale-100 group-hover:opacity-100 group-focus-visible:scale-100 group-focus-visible:opacity-100'
        }`}
        style={{ left: `${playedPercent}%` }}
      />
    </div>
  );
};

export default ProgressBar;
