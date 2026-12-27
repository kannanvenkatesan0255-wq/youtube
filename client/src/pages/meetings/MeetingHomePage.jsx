/**
 * VidTube Meetings Hub Page (/meetings)
 * Create instant/scheduled 1:1 or group meetings, join by room code or link,
 * copy shareable invite links, manage ended meetings, and download private host recordings.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Video,
  Plus,
  Link2,
  Calendar,
  Users,
  Copy,
  Check,
  ShieldCheck,
  Radio,
  Download,
  Trash2,
  LogIn,
  Lock
} from 'lucide-react';
import meetingService from '../../services/meetingService';
import CreateMeetingModal from '../../components/meetings/CreateMeetingModal';
import Button from '../../components/common/Button';
import { useAuth } from '../../hooks/useAuth';

export const MeetingHomePage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [meetings, setMeetings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState('');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [copiedCode, setCopiedCode] = useState('');
  const [recordingsByCode, setRecordingsByCode] = useState({});
  const [expandedRecCode, setExpandedRecCode] = useState('');

  const loadMeetings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await meetingService.getMyMeetings();
      setMeetings(res.data?.meetings || []);
    } catch {
      setMeetings([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMeetings();
  }, [loadMeetings]);

  const extractMeetingPathFromInput = (raw) => {
    const val = String(raw || '').trim();
    if (!val) return null;
    try {
      if (val.startsWith('http://') || val.startsWith('https://')) {
        const parsed = new URL(val);
        const parts = parsed.pathname.split('/').filter(Boolean);
        const code = parts[parts.length - 1];
        const invite = parsed.searchParams.get('invite');
        return code ? `/meet/${code}${invite ? `?invite=${encodeURIComponent(invite)}` : ''}` : null;
      }
    } catch {}
    const cleanCode = val.replace(/^\/+/, '').split('?')[0];
    if (/^[a-zA-Z0-9-]{6,32}$/.test(cleanCode)) {
      return `/meet/${cleanCode.toLowerCase()}`;
    }
    return null;
  };

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    setJoinError('');
    const target = extractMeetingPathFromInput(joinInput);
    if (!target) {
      setJoinError('Enter a valid meeting room code (e.g. abcd-efgh-ijkl) or invite link.');
      return;
    }
    navigate(target);
  };

  const handleCopyInvite = (m) => {
    const url = `${window.location.origin}/meet/${m.meetingCode}${
      m.inviteToken ? `?invite=${m.inviteToken}` : ''
    }`;
    navigator.clipboard?.writeText(url).then(() => {
      setCopiedCode(m.meetingCode);
      setTimeout(() => setCopiedCode(''), 2000);
    }).catch(() => {});
  };

  const handleToggleRecordings = async (meetingCode) => {
    if (expandedRecCode === meetingCode) {
      setExpandedRecCode('');
      return;
    }
    setExpandedRecCode(meetingCode);
    try {
      const res = await meetingService.getRecordings(meetingCode);
      setRecordingsByCode((prev) => ({ ...prev, [meetingCode]: res.data?.recordings || [] }));
    } catch {
      setRecordingsByCode((prev) => ({ ...prev, [meetingCode]: [] }));
    }
  };

  const handleDownloadRecording = async (meetingCode, rec) => {
    try {
      const blob = await meetingService.downloadRecordingBlob(meetingCode, rec._id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${rec.title || 'recording'}.webm`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {}
  };

  const handleDeleteRecording = async (meetingCode, recId) => {
    try {
      await meetingService.deleteRecording(meetingCode, recId);
      setRecordingsByCode((prev) => ({
        ...prev,
        [meetingCode]: (prev[meetingCode] || []).filter((r) => r._id !== recId)
      }));
    } catch {}
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 pb-20 space-y-8">
      {/* Hero Launch & Join Section */}
      <div className="bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-3xl p-6 sm:p-8 shadow-sm grid grid-cols-1 lg:grid-cols-2 gap-8 items-center">
        <div className="space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-red-50 dark:bg-red-950/40 text-[#FF0033] text-xs font-semibold">
            <Video className="w-4 h-4" />
            <span>VidTube Meet — Real-Time WebRTC</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
            Secure 1:1 &amp; Group Video Meetings
          </h1>
          <p className="text-sm text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
            Host live creator collaborations, subscriber Q&amp;As, or private team calls with
            role-based host moderation, screen sharing, real-time chat, and WebRTC DTLS-SRTP
            transport security.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button
              variant="accent"
              size="lg"
              onClick={() => setIsCreateOpen(true)}
              className="gap-2 rounded-full"
            >
              <Plus className="w-5 h-5" />
              <span>New Meeting</span>
            </Button>

            <form onSubmit={handleJoinSubmit} className="flex flex-1 min-w-[240px] gap-2">
              <div className="flex-1 flex items-center gap-2 px-3.5 py-2.5 rounded-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700">
                <Link2 className="w-4 h-4 text-neutral-500 flex-shrink-0" />
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="Enter room code or invite link"
                  className="w-full bg-transparent text-xs sm:text-sm text-[#0f0f0f] dark:text-[#f1f1f1] focus:outline-none"
                />
              </div>
              <Button variant="secondary" type="submit" className="rounded-full px-5">
                Join
              </Button>
            </form>
          </div>

          {joinError && (
            <p className="text-xs text-red-500 font-medium">{joinError}</p>
          )}
        </div>

        {/* Security & Architecture Notice Card */}
        <div className="p-5 rounded-2xl bg-neutral-50 dark:bg-neutral-900/70 border border-neutral-200 dark:border-neutral-800 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm text-[#0f0f0f] dark:text-[#f1f1f1]">
            <ShieldCheck className="w-5 h-5 text-emerald-500" />
            <span>Built-In Security &amp; Scalability Transparency</span>
          </div>
          <ul className="space-y-2 text-[#606060] dark:text-[#aaaaaa]">
            <li>
              • <strong>Authenticated Access:</strong> Every Socket.IO signaling &amp; REST meeting
              action verifies VidTube JWT credentials and room membership.
            </li>
            <li>
              • <strong>Transport &amp; Frame Security:</strong> WebRTC enforces mandatory DTLS-SRTP
              media transport encryption, plus optional browser Insertable Streams AES-GCM E2EE.
            </li>
            <li>
              • <strong>Media Topology:</strong> Runs peer-to-peer WebRTC mesh for 1:1 and small
              groups (up to 6 recommended) with configurable TURN relay and SFU upgrade path.
            </li>
            <li>
              • <strong>Consented Recording:</strong> Host recording requires explicit participant
              consent and stores files privately behind host-only authorization.
            </li>
          </ul>
        </div>
      </div>

      {/* Meetings List */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
            Your Active, Scheduled &amp; Recent Meetings
          </h2>
          <Button variant="ghost" size="sm" onClick={loadMeetings}>
            Refresh
          </Button>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-36 rounded-2xl bg-neutral-100 dark:bg-neutral-800/50 animate-pulse"
              />
            ))}
          </div>
        ) : meetings.length === 0 ? (
          <div className="text-center py-12 bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-2xl text-sm text-neutral-500">
            No meetings created or joined yet. Click <strong>New Meeting</strong> to start one.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {meetings.map((m) => {
              const isHost = (m.host?._id || m.host)?.toString() === user?._id?.toString();
              const statusColor =
                m.status === 'active'
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : m.status === 'scheduled'
                  ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400';

              return (
                <div
                  key={m._id}
                  className="bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-bold text-base text-[#0f0f0f] dark:text-[#f1f1f1] truncate">
                          {m.title}
                        </h3>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase ${statusColor}`}>
                          {m.status}
                        </span>
                        {m.privacy !== 'authenticated' && (
                          <Lock className="w-3.5 h-3.5 text-amber-500" title="Private/Invite-only" />
                        )}
                      </div>
                      <p className="text-xs font-mono text-neutral-500 mt-1">
                        Code: {m.meetingCode} • Host: {m.host?.name || 'You'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#606060] dark:text-[#aaaaaa]">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5" />
                      {m.callType === 'one_to_one' ? '1:1 Call' : `Group (max ${m.maxParticipants})`}
                      {m.status === 'active' && ` • ${m.activeParticipantsCount || 0} inside`}
                    </span>
                    {m.scheduledAt && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" />
                        {new Date(m.scheduledAt).toLocaleString()}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {m.status !== 'ended' && (
                      <Button
                        variant="accent"
                        size="sm"
                        onClick={() =>
                          navigate(
                            `/meet/${m.meetingCode}${m.inviteToken ? `?invite=${m.inviteToken}` : ''}`
                          )
                        }
                        className="gap-1.5"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>{m.status === 'active' ? 'Enter Room' : 'Open Lobby'}</span>
                      </Button>
                    )}

                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleCopyInvite(m)}
                      className="gap-1.5"
                    >
                      {copiedCode === m.meetingCode ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedCode === m.meetingCode ? 'Copied' : 'Copy Link'}</span>
                    </Button>

                    {isHost && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleToggleRecordings(m.meetingCode)}
                        className="gap-1.5 text-xs"
                      >
                        <Radio className="w-3.5 h-3.5 text-[#FF0033]" />
                        <span>Recordings</span>
                      </Button>
                    )}
                  </div>

                  {/* Host Private Recordings Drawer */}
                  {expandedRecCode === m.meetingCode && (
                    <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
                      {(recordingsByCode[m.meetingCode] || []).length === 0 ? (
                        <p className="text-neutral-500">No saved recordings for this meeting.</p>
                      ) : (
                        recordingsByCode[m.meetingCode].map((rec) => (
                          <div
                            key={rec._id}
                            className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold truncate">{rec.title}</div>
                              <div className="text-[11px] text-neutral-500">
                                {Math.round((rec.sizeBytes || 0) / 1024)} KB • Expires{' '}
                                {new Date(rec.retentionUntil).toLocaleDateString()}
                              </div>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDownloadRecording(m.meetingCode, rec)}
                                title="Download private recording"
                                className="p-1.5 rounded-full hover:bg-neutral-200 dark:hover:bg-neutral-700"
                              >
                                <Download className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteRecording(m.meetingCode, rec._id)}
                                title="Delete recording permanently"
                                className="p-1.5 rounded-full hover:bg-red-100 dark:hover:bg-red-950/60 text-red-500"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <CreateMeetingModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreated={(data) => {
          const m = data?.meeting;
          if (m) {
            setMeetings((prev) => [m, ...prev]);
            if (m.status === 'active') {
              navigate(`/meet/${m.meetingCode}${m.inviteToken ? `?invite=${m.inviteToken}` : ''}`);
            }
          }
        }}
      />
    </div>
  );
};

export default MeetingHomePage;
