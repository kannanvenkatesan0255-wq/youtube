/**
 * Meeting Participant List & Host/Co-host Moderation Panel
 * All actions hit server-enforced endpoints; never trusts client-side role checks alone.
 */
import React from 'react';
import {
  X,
  Mic,
  MicOff,
  VideoOff,
  Hand,
  Crown,
  Shield,
  UserMinus,
  Lock,
  Unlock,
  Check,
  XCircle,
  MessageSquare,
  MonitorUp
} from 'lucide-react';
import Avatar from '../common/Avatar';

export const ParticipantPanel = ({
  meeting,
  participants = [],
  waitingList = [],
  selfUserId = '',
  myRole = 'participant',
  onModerate,
  onUpdatePermissions,
  onClose
}) => {
  const isHost = myRole === 'host';
  const isMod = isHost || (myRole === 'co_host' && meeting?.permissions?.allowCoHostModeration);

  return (
    <aside className="w-full sm:w-80 bg-[#1a1a1a] border-l border-neutral-800 flex flex-col h-full text-white">
      <div className="px-4 py-3 border-b border-neutral-800 flex items-center justify-between">
        <h2 className="text-sm font-bold">Participants ({participants.length})</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close participants panel"
          className="p-1.5 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Host Security & Permission Controls */}
      {isHost && (
        <div className="p-3 border-b border-neutral-800 bg-[#151515] space-y-2 text-xs">
          <div className="font-semibold text-neutral-400 uppercase tracking-wider text-[10px]">
            Host Security Controls
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onModerate(meeting?.isLocked ? 'unlock_meeting' : 'lock_meeting')}
              className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-medium transition ${
                meeting?.isLocked
                  ? 'bg-amber-950/60 border-amber-700 text-amber-300'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-200 hover:bg-neutral-700'
              }`}
            >
              {meeting?.isLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              <span>{meeting?.isLocked ? 'Locked' : 'Lock Room'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdatePermissions({
                  waitingRoomEnabled: !meeting?.waitingRoomEnabled
                })
              }
              className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-medium transition ${
                meeting?.waitingRoomEnabled
                  ? 'bg-blue-950/60 border-blue-700 text-blue-300'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-200 hover:bg-neutral-700'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>{meeting?.waitingRoomEnabled ? 'Lobby On' : 'Lobby Off'}</span>
            </button>
          </div>

          <label className="flex items-center justify-between py-1 cursor-pointer">
            <span className="flex items-center gap-1.5 text-neutral-300">
              <MonitorUp className="w-3.5 h-3.5 text-neutral-400" /> Participant screen share
            </span>
            <input
              type="checkbox"
              checked={Boolean(meeting?.permissions?.allowParticipantScreenShare)}
              onChange={(e) =>
                onUpdatePermissions({ allowParticipantScreenShare: e.target.checked })
              }
              className="accent-[#FF0033]"
            />
          </label>

          <label className="flex items-center justify-between py-1 cursor-pointer">
            <span className="flex items-center gap-1.5 text-neutral-300">
              <MessageSquare className="w-3.5 h-3.5 text-neutral-400" /> Participant chat
            </span>
            <input
              type="checkbox"
              checked={Boolean(meeting?.permissions?.allowParticipantChat)}
              onChange={(e) => onUpdatePermissions({ allowParticipantChat: e.target.checked })}
              className="accent-[#FF0033]"
            />
          </label>

          <label className="flex items-center justify-between py-1 cursor-pointer">
            <span className="flex items-center gap-1.5 text-neutral-300">
              <Shield className="w-3.5 h-3.5 text-neutral-400" /> Co-host moderation
            </span>
            <input
              type="checkbox"
              checked={Boolean(meeting?.permissions?.allowCoHostModeration)}
              onChange={(e) => onUpdatePermissions({ allowCoHostModeration: e.target.checked })}
              className="accent-[#FF0033]"
            />
          </label>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Waiting Room Admission Queue */}
        {isMod && waitingList.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              Waiting to join ({waitingList.length})
            </div>
            {waitingList.map((w) => {
              const uid = (w.user?._id || w.user).toString();
              return (
                <div
                  key={uid}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-amber-950/30 border border-amber-800/60"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Avatar src={w.user?.avatar} name={w.user?.name || 'Guest'} size="xs" />
                    <span className="text-xs font-medium truncate">{w.user?.name}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onModerate('approve_participant', uid)}
                      title="Admit"
                      className="p-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onModerate('reject_participant', uid)}
                      title="Decline"
                      className="p-1.5 rounded-full bg-red-600 hover:bg-red-500 text-white"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Active Participants List */}
        <div className="space-y-2">
          {participants.map((p) => {
            const uid = (p.user?._id || p.user).toString();
            const isSelf = uid === selfUserId;
            const canTargetMod =
              isMod &&
              !isSelf &&
              (isHost || p.role === 'participant');

            return (
              <div
                key={uid}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-neutral-900/80 border border-neutral-800"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className={`relative ${p.isSpeaking && !p.micMuted ? 'ring-2 ring-[#3ea6ff] rounded-full' : ''}`}>
                    <Avatar src={p.user?.avatar} name={p.user?.name || 'User'} size="sm" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 text-xs font-semibold truncate">
                      <span className="truncate">
                        {p.user?.name} {isSelf ? '(You)' : ''}
                      </span>
                      {p.role === 'host' && <Crown className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />}
                      {p.role === 'co_host' && <Shield className="w-3.5 h-3.5 text-blue-400 flex-shrink-0" />}
                    </div>
                    <div className="text-[10px] text-neutral-400 flex items-center gap-2">
                      <span className="capitalize">{p.role.replace('_', '-')}</span>
                      <span>•</span>
                      <span className="capitalize">{p.connectionQuality || 'good'}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 flex-shrink-0">
                  {p.handRaised && <Hand className="w-4 h-4 text-amber-400 mr-1" title="Hand raised" />}
                  {p.micMuted ? (
                    <MicOff className="w-4 h-4 text-red-400" />
                  ) : (
                    <Mic className="w-4 h-4 text-emerald-400" />
                  )}
                  {p.cameraOff && <VideoOff className="w-4 h-4 text-neutral-500 ml-0.5" />}

                  {canTargetMod && (
                    <div className="flex items-center gap-1 ml-1 pl-1 border-l border-neutral-700">
                      {!p.micMuted && (
                        <button
                          type="button"
                          onClick={() => onModerate('mute_participant', uid)}
                          title="Mute participant"
                          className="p-1 rounded hover:bg-neutral-800 text-neutral-300 hover:text-amber-300"
                        >
                          <MicOff className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isHost && p.role !== 'host' && (
                        <button
                          type="button"
                          onClick={() =>
                            onModerate(p.role === 'co_host' ? 'demote_cohost' : 'promote_cohost', uid)
                          }
                          title={p.role === 'co_host' ? 'Remove co-host' : 'Make co-host'}
                          className={`p-1 rounded hover:bg-neutral-800 ${
                            p.role === 'co_host' ? 'text-blue-400' : 'text-neutral-300 hover:text-blue-400'
                          }`}
                        >
                          <Shield className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onModerate('remove_participant', uid)}
                        title="Remove from meeting"
                        className="p-1 rounded hover:bg-neutral-800 text-neutral-300 hover:text-red-400"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
};

export default ParticipantPanel;
