/**
 * Video Tile Component
 * Renders live video/screen track OR clean user avatar/initials when camera is off,
 * active speaker glow, mic/camera/hand/role badges, and connection quality indicator.
 */
import React, { useRef, useEffect } from 'react';
import {
  MicOff,
  VideoOff,
  Hand,
  MonitorUp,
  Crown,
  Shield,
  Pin
} from 'lucide-react';
import Avatar from '../common/Avatar';

export const VideoTile = ({
  participant,
  stream = null,
  isSelf = false,
  isPinned = false,
  onTogglePin,
  compact = false
}) => {
  const videoRef = useRef(null);

  const user = participant?.user || {};
  const displayName = user.name || user.username || 'Participant';
  const cameraOff = Boolean(participant?.cameraOff);
  const micMuted = Boolean(participant?.micMuted);
  const screenSharing = Boolean(participant?.screenSharing);
  const handRaised = Boolean(participant?.handRaised);
  const isSpeaking = Boolean(participant?.isSpeaking && !micMuted);
  const role = participant?.role || 'participant';
  const quality = participant?.connectionQuality || 'good';

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream) {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      el.play?.().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [stream]);

  const hasLiveVideoTrack = Boolean(
    stream &&
      stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled) &&
      (!cameraOff || screenSharing)
  );

  return (
    <div
      className={`relative w-full h-full min-h-[160px] rounded-2xl overflow-hidden bg-[#1b1b1b] border-2 transition-colors ${
        isSpeaking
          ? 'border-[#3ea6ff] shadow-[0_0_0_2px_rgba(62,166,255,0.3)]'
          : screenSharing
          ? 'border-emerald-500/70'
          : 'border-neutral-800'
      }`}
    >
      {/* Hidden audio playback element when stream exists even with camera off */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isSelf}
        className={`w-full h-full ${screenSharing ? 'object-contain bg-black' : 'object-cover'} ${
          isSelf && !screenSharing ? 'scale-x-[-1]' : ''
        } ${hasLiveVideoTrack ? 'block' : 'hidden'}`}
      />

      {/* Profile Avatar Fallback when Camera is Disabled */}
      {!hasLiveVideoTrack && (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2.5 bg-gradient-to-br from-[#202020] to-[#141414] p-4">
          <div className={`${isSpeaking ? 'ring-4 ring-[#3ea6ff] rounded-full' : ''}`}>
            <Avatar src={user.avatar} name={displayName} size={compact ? 'lg' : 'xl'} />
          </div>
          {cameraOff && (
            <span className="inline-flex items-center gap-1 text-[11px] text-neutral-400">
              <VideoOff className="w-3 h-3" /> Camera off
            </span>
          )}
        </div>
      )}

      {/* Top Overlay Badges: Hand Raised, Screen Share, Pin */}
      <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-1.5">
          {handRaised && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500 text-black text-xs font-bold shadow-lg">
              <Hand className="w-3.5 h-3.5" />
              <span>Hand raised</span>
            </span>
          )}
          {screenSharing && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-600 text-white text-xs font-semibold shadow-lg">
              <MonitorUp className="w-3.5 h-3.5" />
              <span>Presenting</span>
            </span>
          )}
        </div>

        {onTogglePin && (
          <button
            type="button"
            onClick={onTogglePin}
            title={isPinned ? 'Unpin tile' : 'Pin tile'}
            aria-label={isPinned ? 'Unpin video' : 'Pin video'}
            className={`pointer-events-auto p-1.5 rounded-full backdrop-blur-sm transition ${
              isPinned ? 'bg-[#FF0033] text-white' : 'bg-black/55 text-white/80 hover:bg-black/80'
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Bottom Nameplate & Media Indicators */}
      <div className="absolute inset-x-0 bottom-0 px-3 py-2 bg-gradient-to-t from-black/85 via-black/40 to-transparent flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0 text-white text-xs sm:text-sm font-medium">
          {role === 'host' && <Crown className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" title="Host" />}
          {role === 'co_host' && <Shield className="w-3.5 h-3.5 text-blue-400 flex-shrink-0" title="Co-host" />}
          <span className="truncate">
            {displayName} {isSelf ? '(You)' : ''}
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          {quality === 'poor' && (
            <span
              title="Poor connection quality"
              className="px-1.5 py-0.5 rounded bg-red-600/90 text-[10px] font-semibold text-white"
            >
              Weak
            </span>
          )}
          {micMuted && (
            <span
              title="Microphone muted"
              className="p-1 rounded-full bg-red-600/90 text-white"
            >
              <MicOff className="w-3.5 h-3.5" />
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export default VideoTile;
