/**
 * Meeting Bottom Controls Toolbar
 * Provides responsive controls for Mic, Camera, Camera Flip (mobile), Screen Share,
 * Raise Hand, Reactions, Chat, Participants, Device Settings, Recording (host), Leave, and End for All.
 */
import React, { useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  SwitchCamera,
  MonitorUp,
  MonitorOff,
  Hand,
  Smile,
  MessageSquare,
  Users,
  Settings,
  PhoneOff,
  Power,
  Radio
} from 'lucide-react';

const QUICK_REACTIONS = ['👍', '👏', '❤️', '😂', '🎉', '🔥'];

export const MeetingControls = ({
  micMuted = false,
  cameraOff = false,
  isScreenSharing = false,
  canScreenShare = true,
  handRaised = false,
  isRecording = false,
  isHost = false,
  unreadChatCount = 0,
  waitingCount = 0,
  activeSidePanel = null, // 'participants' | 'chat' | null
  onToggleMic,
  onToggleCamera,
  onFlipCamera,
  onToggleScreenShare,
  onToggleHand,
  onSendReaction,
  onToggleSidePanel,
  onOpenSettings,
  onToggleRecording,
  onLeaveMeeting,
  onEndMeetingForAll
}) => {
  const [showReactions, setShowReactions] = useState(false);

  return (
    <div className="relative px-2 sm:px-6 py-3 bg-[#161616] border-t border-neutral-800 flex flex-wrap items-center justify-center sm:justify-between gap-2 text-white select-none">
      {/* Left/Center Core Media Controls */}
      <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2.5">
        <button
          type="button"
          onClick={onToggleMic}
          aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
          title={micMuted ? 'Unmute' : 'Mute'}
          className={`p-3 rounded-full transition ${
            micMuted ? 'bg-[#FF0033] hover:bg-[#d9002c]' : 'bg-neutral-800 hover:bg-neutral-700'
          }`}
        >
          {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
        </button>

        <button
          type="button"
          onClick={onToggleCamera}
          aria-label={cameraOff ? 'Turn camera on' : 'Turn camera off'}
          title={cameraOff ? 'Turn camera on' : 'Turn camera off'}
          className={`p-3 rounded-full transition ${
            cameraOff ? 'bg-[#FF0033] hover:bg-[#d9002c]' : 'bg-neutral-800 hover:bg-neutral-700'
          }`}
        >
          {cameraOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
        </button>

        <button
          type="button"
          onClick={onFlipCamera}
          aria-label="Switch front or rear camera"
          title="Flip camera"
          className="md:hidden p-3 rounded-full bg-neutral-800 hover:bg-neutral-700 transition"
        >
          <SwitchCamera className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={onToggleScreenShare}
          disabled={!canScreenShare && !isScreenSharing}
          aria-label={isScreenSharing ? 'Stop presenting screen' : 'Share screen'}
          title={
            !canScreenShare && !isScreenSharing
              ? 'Screen sharing disabled by host'
              : isScreenSharing
              ? 'Stop sharing'
              : 'Share screen'
          }
          className={`p-3 rounded-full transition ${
            isScreenSharing
              ? 'bg-emerald-600 hover:bg-emerald-700'
              : !canScreenShare
              ? 'bg-neutral-800/50 opacity-40 cursor-not-allowed'
              : 'bg-neutral-800 hover:bg-neutral-700'
          }`}
        >
          {isScreenSharing ? <MonitorOff className="w-5 h-5" /> : <MonitorUp className="w-5 h-5" />}
        </button>

        <button
          type="button"
          onClick={onToggleHand}
          aria-pressed={handRaised}
          aria-label={handRaised ? 'Lower hand' : 'Raise hand'}
          title={handRaised ? 'Lower hand' : 'Raise hand'}
          className={`p-3 rounded-full transition ${
            handRaised ? 'bg-amber-500 text-black hover:bg-amber-400' : 'bg-neutral-800 hover:bg-neutral-700'
          }`}
        >
          <Hand className="w-5 h-5" />
        </button>

        {/* Emoji Reactions Picker */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowReactions((s) => !s)}
            aria-label="Send reaction"
            title="Send emoji reaction"
            className="p-3 rounded-full bg-neutral-800 hover:bg-neutral-700 transition"
          >
            <Smile className="w-5 h-5" />
          </button>

          {showReactions && (
            <div className="absolute bottom-14 left-1/2 -translate-x-1/2 flex items-center gap-1 px-2.5 py-2 rounded-full bg-[#242424] border border-neutral-700 shadow-2xl z-40">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onSendReaction?.(emoji);
                    setShowReactions(false);
                  }}
                  className="text-lg hover:scale-125 transition px-1"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Host Optional Consented Recording Button */}
        {isHost && onToggleRecording && (
          <button
            type="button"
            onClick={onToggleRecording}
            aria-label={isRecording ? 'Stop recording' : 'Start consented recording'}
            title={isRecording ? 'Stop recording' : 'Record meeting (requests participant consent)'}
            className={`hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full text-xs font-semibold transition ${
              isRecording ? 'bg-red-700 hover:bg-red-600' : 'bg-neutral-800 hover:bg-neutral-700'
            }`}
          >
            <Radio className={`w-4 h-4 ${isRecording ? 'animate-pulse text-white' : 'text-[#FF0033]'}`} />
            <span>{isRecording ? 'Stop Rec' : 'Record'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Device and security settings"
          title="Audio, video & encryption settings"
          className="p-3 rounded-full bg-neutral-800 hover:bg-neutral-700 transition"
        >
          <Settings className="w-5 h-5" />
        </button>
      </div>

      {/* Right Side: Panels & Call Exit */}
      <div className="flex items-center gap-1.5 sm:gap-2.5">
        <button
          type="button"
          onClick={() => onToggleSidePanel?.(activeSidePanel === 'participants' ? null : 'participants')}
          aria-label="Toggle participants panel"
          title="Participants & Host Controls"
          className={`relative p-3 rounded-full transition ${
            activeSidePanel === 'participants'
              ? 'bg-blue-600'
              : 'bg-neutral-800 hover:bg-neutral-700'
          }`}
        >
          <Users className="w-5 h-5" />
          {waitingCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-black text-[10px] font-bold flex items-center justify-center">
              {waitingCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onToggleSidePanel?.(activeSidePanel === 'chat' ? null : 'chat')}
          aria-label="Toggle meeting chat"
          title="In-call Chat"
          className={`relative p-3 rounded-full transition ${
            activeSidePanel === 'chat' ? 'bg-blue-600' : 'bg-neutral-800 hover:bg-neutral-700'
          }`}
        >
          <MessageSquare className="w-5 h-5" />
          {unreadChatCount > 0 && activeSidePanel !== 'chat' && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF0033] text-white text-[10px] font-bold flex items-center justify-center">
              {unreadChatCount > 9 ? '9+' : unreadChatCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onLeaveMeeting}
          aria-label="Leave meeting"
          title="Leave meeting"
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#FF0033] hover:bg-[#d9002c] text-white text-xs sm:text-sm font-semibold transition"
        >
          <PhoneOff className="w-4 h-4" />
          <span>Leave</span>
        </button>

        {isHost && (
          <button
            type="button"
            onClick={onEndMeetingForAll}
            aria-label="End meeting for everyone"
            title="End meeting for everyone"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full bg-red-900 hover:bg-red-800 border border-red-700 text-white text-xs font-semibold transition"
          >
            <Power className="w-4 h-4" />
            <span className="hidden md:inline">End All</span>
          </button>
        )}
      </div>
    </div>
  );
};

export default MeetingControls;
