/**
 * Meeting Header / Connection Telemetry Bar
 * Displays title, unpredictable room code, copy invite link, elapsed timer,
 * participant count, lock/privacy badge, encryption badge, and network status.
 */
import React, { useState, useEffect } from 'react';
import {
  Wifi,
  WifiOff,
  Lock,
  ShieldCheck,
  Users,
  Copy,
  Check,
  Clock
} from 'lucide-react';

const formatElapsed = (seconds) => {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

export const ConnectionStatus = ({
  meeting,
  participantCount = 1,
  connectionState = 'connected',
  connectionQuality = 'good',
  e2eeActive = false,
  mediaArchitecture = 'p2p_mesh'
}) => {
  const [copied, setCopied] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    const startTs = meeting?.startedAt ? new Date(meeting.startedAt).getTime() : Date.now();
    const update = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startTs) / 1000)));
    };
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [meeting?.startedAt]);

  const handleCopyInvite = () => {
    const link = `${window.location.origin}/meet/${meeting.meetingCode}${
      meeting.inviteToken ? `?invite=${meeting.inviteToken}` : ''
    }`;
    navigator.clipboard?.writeText(link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  };

  const qualityBadge =
    connectionQuality === 'poor'
      ? 'text-red-400 bg-red-950/60 border-red-800'
      : connectionQuality === 'fair'
      ? 'text-amber-300 bg-amber-950/60 border-amber-800'
      : 'text-emerald-300 bg-emerald-950/60 border-emerald-800';

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-5 py-2.5 bg-[#161616] border-b border-neutral-800 text-white">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="w-2.5 h-2.5 rounded-full bg-[#FF0033] animate-pulse flex-shrink-0" />
        <h1 className="font-semibold text-sm sm:text-base truncate max-w-[200px] sm:max-w-xs">
          {meeting?.title || 'VidTube Meeting'}
        </h1>
        <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-md bg-neutral-800 text-neutral-300 font-mono text-xs">
          {meeting?.meetingCode}
        </span>
        {meeting?.isLocked && (
          <span
            title="Meeting is locked by host"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-950/70 text-amber-300 text-[11px] font-medium border border-amber-800"
          >
            <Lock className="w-3 h-3" />
            <span className="hidden sm:inline">Locked</span>
          </span>
        )}
        <button
          type="button"
          onClick={handleCopyInvite}
          title="Copy shareable invite link"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-neutral-800 hover:bg-neutral-700 text-xs font-medium transition"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy invite'}</span>
        </button>
      </div>

      <div className="flex items-center gap-2 text-xs">
        <span
          title={
            e2eeActive
              ? 'Experimental AES-GCM Insertable Streams frame E2EE active on supported browsers'
              : 'Standard WebRTC DTLS-SRTP transport encryption active (not full end-to-end key escrow)'
          }
          className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full border ${
            e2eeActive
              ? 'bg-emerald-950/60 border-emerald-700 text-emerald-300'
              : 'bg-neutral-800/90 border-neutral-700 text-neutral-300'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>{e2eeActive ? 'E2EE Frames Active' : 'DTLS-SRTP Encrypted'}</span>
        </span>

        {mediaArchitecture === 'p2p_mesh' && participantCount >= 6 && (
          <span
            title="Peer-to-peer mesh active; configure LiveKit SFU for optimal large-group scaling"
            className="hidden lg:inline-flex items-center px-2 py-1 rounded-full bg-amber-950/60 border border-amber-800 text-amber-300 text-[11px]"
          >
            P2P Mesh ({participantCount})
          </span>
        )}

        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-neutral-800 text-neutral-200 font-mono">
          <Clock className="w-3.5 h-3.5 text-neutral-400" />
          <span>{formatElapsed(elapsedSeconds)}</span>
        </div>

        <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-neutral-800 text-neutral-200">
          <Users className="w-3.5 h-3.5 text-neutral-400" />
          <span>{participantCount}</span>
        </div>

        <div className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border ${qualityBadge}`}>
          {connectionState === 'reconnecting' || connectionState === 'disconnected' ? (
            <WifiOff className="w-3.5 h-3.5 animate-pulse" />
          ) : (
            <Wifi className="w-3.5 h-3.5" />
          )}
          <span className="hidden sm:inline capitalize">
            {connectionState === 'connected' ? connectionQuality : connectionState}
          </span>
        </div>
      </div>
    </div>
  );
};

export default ConnectionStatus;
