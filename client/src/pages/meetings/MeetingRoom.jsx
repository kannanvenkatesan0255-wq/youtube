/**
 * Meeting Room Component
 * Full interactive Google Meet-style real-time video call experience inside VidTube.
 */
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuth } from '../../hooks/useAuth';
import useMeetingRtc from '../../hooks/useMeetingRtc';
import meetingService from '../../services/meetingService';
import socketService from '../../services/socketService';
import ConnectionStatus from '../../components/meetings/ConnectionStatus';
import RecordingIndicator from '../../components/meetings/RecordingIndicator';
import ParticipantGrid from '../../components/meetings/ParticipantGrid';
import MeetingControls from '../../components/meetings/MeetingControls';
import ParticipantPanel from '../../components/meetings/ParticipantPanel';
import MeetingChat from '../../components/meetings/MeetingChat';
import DeviceSettings from '../../components/meetings/DeviceSettings';

export const MeetingRoom = ({
  initialMeeting,
  initialParticipant,
  initialParticipants = [],
  initialWaitingList = [],
  iceConfig = {},
  initialStream = null,
  initialMicMuted = false,
  initialCameraOff = false,
  onExited
}) => {
  const { user } = useAuth();
  const selfUserId = (user?._id || '').toString();

  const [meeting, setMeeting] = useState(initialMeeting);
  const [participants, setParticipants] = useState(initialParticipants);
  const [waitingList, setWaitingList] = useState(initialWaitingList);
  const [messages, setMessages] = useState([]);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [activeSidePanel, setActiveSidePanel] = useState(null); // 'participants' | 'chat' | null
  const [pinnedUserId, setPinnedUserId] = useState(null);
  const [floatingReactions, setFloatingReactions] = useState([]);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [e2eePassphrase, setE2eePassphrase] = useState('');
  const [recordingConsent, setRecordingConsent] = useState(
    initialParticipant?.recordingConsent || 'pending'
  );
  const [roomNotice, setRoomNotice] = useState('');
  const [isLocalRecording, setIsLocalRecording] = useState(false);

  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const recordingStartRef = useRef(null);

  const myParticipantRecord = useMemo(
    () =>
      participants.find((p) => (p.user?._id || p.user).toString() === selfUserId) ||
      initialParticipant,
    [participants, initialParticipant, selfUserId]
  );

  const myRole = myParticipantRecord?.role || 'participant';
  const isHost = myRole === 'host';
  const canScreenShare =
    myRole !== 'participant' || Boolean(meeting?.permissions?.allowParticipantScreenShare);
  const canChat = myRole !== 'participant' || Boolean(meeting?.permissions?.allowParticipantChat);

  const rtc = useMeetingRtc({
    meetingCode: meeting.meetingCode,
    userId: selfUserId,
    iceServers: iceConfig.iceServers || [],
    initialStream,
    initialMicMuted,
    initialCameraOff,
    canScreenShare,
    e2eePassphrase,
    enabled: true
  });

  // Load initial chat history
  useEffect(() => {
    meetingService
      .getMessages(meeting.meetingCode)
      .then((res) => setMessages(res.data?.messages || []))
      .catch(() => {});
  }, [meeting.meetingCode]);

  // Real-time Socket.IO room event listeners
  const cleanupAllMediaRef = useRef(rtc.cleanupAllMedia);
  cleanupAllMediaRef.current = rtc.cleanupAllMedia;
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;

  useEffect(() => {
    const code = meeting.meetingCode;

    const unsubSync = socketService.onEvent('meeting:participants_sync', (data) => {
      if (data?.meetingCode !== code) return;
      if (Array.isArray(data.participants)) setParticipants(data.participants);
      if (Array.isArray(data.waiting)) setWaitingList(data.waiting);
      setMeeting((prev) => ({
        ...prev,
        ...(typeof data.isLocked === 'boolean' ? { isLocked: data.isLocked } : {}),
        ...(data.permissions ? { permissions: data.permissions } : {})
      }));
    });

    const unsubPeerJoined = socketService.onEvent('meeting:peer_joined', (data) => {
      if (data?.meetingCode !== code) return;
      if (Array.isArray(data.participants)) setParticipants(data.participants);
    });

    const unsubPeerLeft = socketService.onEvent('meeting:peer_left', (data) => {
      if (data?.meetingCode !== code) return;
      if (Array.isArray(data.participants)) {
        setParticipants(data.participants);
      } else if (data?.userId) {
        setParticipants((prev) =>
          prev.filter((p) => (p.user?._id || p.user).toString() !== data.userId)
        );
      }
    });

    const unsubState = socketService.onEvent('meeting:participant_state', (data) => {
      if (data?.meetingCode !== code || !data.userId) return;
      setParticipants((prev) =>
        prev.map((p) => {
          const uid = (p.user?._id || p.user).toString();
          if (uid !== data.userId) return p;
          return {
            ...p,
            ...(typeof data.micMuted === 'boolean' ? { micMuted: data.micMuted } : {}),
            ...(typeof data.cameraOff === 'boolean' ? { cameraOff: data.cameraOff } : {}),
            ...(typeof data.screenSharing === 'boolean' ? { screenSharing: data.screenSharing } : {}),
            ...(typeof data.handRaised === 'boolean' ? { handRaised: data.handRaised } : {}),
            ...(typeof data.isSpeaking === 'boolean' ? { isSpeaking: data.isSpeaking } : {}),
            ...(data.connectionQuality ? { connectionQuality: data.connectionQuality } : {})
          };
        })
      );
    });

    const unsubWaiting = socketService.onEvent('meeting:waiting_update', (data) => {
      if (data?.meetingCode !== code) return;
      setWaitingList(data.waiting || []);
    });

    const unsubPerms = socketService.onEvent('meeting:permissions_updated', (data) => {
      if (data?.meetingCode !== code) return;
      setMeeting((prev) => ({
        ...prev,
        isLocked: Boolean(data.isLocked),
        waitingRoomEnabled: Boolean(data.waitingRoomEnabled),
        permissions: data.permissions || prev.permissions
      }));
      if (Array.isArray(data.participants)) setParticipants(data.participants);
    });

    const unsubChat = socketService.onEvent('meeting:chat_message', (data) => {
      if (data?.meetingCode !== code || !data.message) return;
      setMessages((prev) => {
        if (prev.some((m) => m._id === data.message._id)) return prev;
        return [...prev, data.message];
      });
      setActiveSidePanel((panel) => {
        if (panel !== 'chat') setUnreadChatCount((c) => c + 1);
        return panel;
      });
    });

    const unsubReaction = socketService.onEvent('meeting:reaction', (data) => {
      if (data?.meetingCode !== code) return;
      const rid = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setFloatingReactions((prev) => [...prev.slice(-8), { ...data, id: rid }]);
      setTimeout(() => {
        setFloatingReactions((prev) => prev.filter((r) => r.id !== rid));
      }, 2800);
    });

    const unsubRecState = socketService.onEvent('meeting:recording_state', (data) => {
      if (data?.meetingCode !== code) return;
      setMeeting((prev) => ({ ...prev, recordingState: data.recordingState }));
      if (data.recordingState?.isRecording && !isHost) {
        setRecordingConsent('pending');
      }
    });

    const unsubForceMute = socketService.onEvent('meeting:force_muted', (data) => {
      if (data?.meetingCode !== code) return;
      setRoomNotice('You were muted by a meeting moderator.');
      setTimeout(() => setRoomNotice(''), 4000);
    });

    const unsubRemoved = socketService.onEvent('meeting:removed', (data) => {
      if (data?.meetingCode !== code) return;
      cleanupAllMediaRef.current?.();
      onExitedRef.current?.(data.reason || 'You were removed from the meeting by the host.');
    });

    const unsubEnded = socketService.onEvent('meeting:ended', (data) => {
      if (data?.meetingCode !== code) return;
      cleanupAllMediaRef.current?.();
      onExitedRef.current?.(data.reason || 'The host ended this meeting for all participants.');
    });

    return () => {
      unsubSync();
      unsubPeerJoined();
      unsubPeerLeft();
      unsubState();
      unsubWaiting();
      unsubPerms();
      unsubChat();
      unsubReaction();
      unsubRecState();
      unsubForceMute();
      unsubRemoved();
      unsubEnded();
    };
  }, [meeting.meetingCode, isHost]);

  // Clear unread chat count when opening chat panel
  useEffect(() => {
    if (activeSidePanel === 'chat') {
      setUnreadChatCount(0);
    }
  }, [activeSidePanel]);

  // Sync self media state locally into participant array immediately for responsive UI
  const mergedParticipants = useMemo(() => {
    return participants.map((p) => {
      const uid = (p.user?._id || p.user).toString();
      if (uid === selfUserId) {
        return {
          ...p,
          micMuted: rtc.micMuted,
          cameraOff: rtc.cameraOff,
          screenSharing: rtc.isScreenSharing,
          handRaised: rtc.handRaised,
          isSpeaking: rtc.isSpeaking,
          connectionQuality: rtc.connectionQuality
        };
      }
      const peerState = rtc.peerStates[uid];
      return peerState?.quality ? { ...p, connectionQuality: peerState.quality } : p;
    });
  }, [participants, selfUserId, rtc]);

  const handleLeave = useCallback(async () => {
    try {
      await meetingService.leaveMeeting(meeting.meetingCode);
    } catch {} finally {
      rtc.cleanupAllMedia();
      onExited?.('');
    }
  }, [meeting.meetingCode, rtc, onExited]);

  const handleEndAll = useCallback(async () => {
    if (!isHost) return;
    try {
      await meetingService.endMeeting(meeting.meetingCode);
    } catch (err) {
      setRoomNotice(err.message || 'Unable to end meeting.');
    }
  }, [isHost, meeting.meetingCode]);

  const handleModeration = async (action, targetUserId = null) => {
    try {
      await meetingService.moderateParticipant(meeting.meetingCode, { action, targetUserId });
    } catch (err) {
      setRoomNotice(err.message || 'Moderation action failed.');
      setTimeout(() => setRoomNotice(''), 3500);
    }
  };

  const handleUpdatePermissions = async (patch) => {
    try {
      await meetingService.updatePermissions(meeting.meetingCode, patch);
    } catch (err) {
      setRoomNotice(err.message || 'Permission update failed.');
      setTimeout(() => setRoomNotice(''), 3500);
    }
  };

  const handleSendMessage = async ({ content = '', file = null }) => {
    try {
      if (file) {
        await meetingService.sendMessage(meeting.meetingCode, { content, file });
        return true;
      }
      const res = await socketService.emitWithAck('meeting:chat_send', {
        meetingCode: meeting.meetingCode,
        content
      });
      if (res?.ok === false) {
        setRoomNotice(res.error || 'Message failed');
        return false;
      }
      return true;
    } catch (err) {
      setRoomNotice(err.message || 'Message failed');
      return false;
    }
  };

  const handleToggleRecording = async () => {
    if (!isHost) return;
    if (isLocalRecording || meeting.recordingState?.isRecording) {
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
        await meetingService.moderateParticipant(meeting.meetingCode, { action: 'stop_recording' });
      } catch {}
      setIsLocalRecording(false);
      return;
    }

    if (typeof MediaRecorder === 'undefined') {
      setRoomNotice('Browser MediaRecorder is not supported in this browser.');
      return;
    }

    try {
      await meetingService.moderateParticipant(meeting.meetingCode, { action: 'start_recording' });
      const recStream = rtc.screenStream || rtc.localStream;
      if (!recStream || recStream.getTracks().length === 0) {
        setRoomNotice('Recording consented banner started; no local media tracks available to capture.');
        return;
      }

      recordedChunksRef.current = [];
      recordingStartRef.current = Date.now();
      const recorder = new MediaRecorder(recStream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordedChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
        if (blob.size > 0) {
          const secs = Math.max(1, Math.round((Date.now() - (recordingStartRef.current || Date.now())) / 1000));
          try {
            await meetingService.uploadRecording(meeting.meetingCode, blob, {
              title: `${meeting.title} Recording`,
              durationSeconds: secs
            });
            setRoomNotice('Recording saved privately to Host Meetings dashboard.');
          } catch (err) {
            setRoomNotice(err.message || 'Unable to archive recording.');
          }
        }
      };

      recorder.start(1000);
      setIsLocalRecording(true);
    } catch (err) {
      setRoomNotice(err.message || 'Unable to start consented recording.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0f0f0f] flex flex-col overflow-hidden">
      <ConnectionStatus
        meeting={meeting}
        participantCount={mergedParticipants.length}
        connectionState={rtc.overallConnectionState}
        connectionQuality={rtc.connectionQuality}
        e2eeActive={rtc.e2eeActive}
        mediaArchitecture={iceConfig.mediaArchitecture}
      />

      <RecordingIndicator
        isRecording={Boolean(meeting.recordingState?.isRecording)}
        isRecordingActiveLocally={isLocalRecording}
        consentStatus={recordingConsent}
        isHost={isHost}
        onAcceptConsent={async () => {
          await meetingService.submitRecordingConsent(meeting.meetingCode, 'accepted');
          setRecordingConsent('accepted');
        }}
        onDeclineAndLeave={async () => {
          await meetingService.submitRecordingConsent(meeting.meetingCode, 'declined').catch(() => {});
          await handleLeave();
        }}
      />

      {(roomNotice || rtc.mediaPermissionError) && (
        <div className="px-4 py-2 bg-amber-950/70 border-b border-amber-800 text-amber-200 text-xs flex items-center justify-between">
          <span>{roomNotice || rtc.mediaPermissionError}</span>
          <button
            type="button"
            onClick={() => {
              setRoomNotice('');
              rtc.setMediaPermissionError('');
            }}
            className="underline ml-3"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content Area: Grid + Optional Right Panel */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        <ParticipantGrid
          participants={mergedParticipants}
          selfUserId={selfUserId}
          localStream={rtc.localStream}
          screenStream={rtc.screenStream}
          remoteStreams={rtc.remoteStreams}
          pinnedUserId={pinnedUserId}
          onTogglePin={(uid) => setPinnedUserId((prev) => (prev === uid ? null : uid))}
        />

        {/* Floating Emoji Reactions */}
        <div className="pointer-events-none absolute bottom-6 left-6 flex flex-col gap-2 z-30">
          {floatingReactions.map((r) => (
            <div
              key={r.id}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/75 border border-white/15 text-white text-sm shadow-xl animate-bounce"
            >
              <span>{r.emoji}</span>
              <span className="text-xs text-neutral-300">{r.userName}</span>
            </div>
          ))}
        </div>

        {activeSidePanel === 'participants' && (
          <ParticipantPanel
            meeting={meeting}
            participants={mergedParticipants}
            waitingList={waitingList}
            selfUserId={selfUserId}
            myRole={myRole}
            onModerate={handleModeration}
            onUpdatePermissions={handleUpdatePermissions}
            onClose={() => setActiveSidePanel(null)}
          />
        )}

        {activeSidePanel === 'chat' && (
          <MeetingChat
            meetingCode={meeting.meetingCode}
            messages={messages}
            canChat={canChat}
            selfUserId={selfUserId}
            onSendMessage={handleSendMessage}
            onClose={() => setActiveSidePanel(null)}
          />
        )}
      </div>

      <MeetingControls
        micMuted={rtc.micMuted}
        cameraOff={rtc.cameraOff}
        isScreenSharing={rtc.isScreenSharing}
        canScreenShare={canScreenShare}
        handRaised={rtc.handRaised}
        isRecording={Boolean(meeting.recordingState?.isRecording)}
        isHost={isHost}
        unreadChatCount={unreadChatCount}
        waitingCount={waitingList.length}
        activeSidePanel={activeSidePanel}
        onToggleMic={rtc.toggleMic}
        onToggleCamera={rtc.toggleCamera}
        onFlipCamera={rtc.flipMobileCamera}
        onToggleScreenShare={rtc.isScreenSharing ? rtc.stopScreenShare : rtc.startScreenShare}
        onToggleHand={rtc.toggleHandRaise}
        onSendReaction={(emoji) =>
          socketService.emitWithAck('meeting:reaction', { meetingCode: meeting.meetingCode, emoji })
        }
        onToggleSidePanel={setActiveSidePanel}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onToggleRecording={handleToggleRecording}
        onLeaveMeeting={handleLeave}
        onEndMeetingForAll={handleEndAll}
      />

      <DeviceSettings
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        devices={rtc.devices}
        selectedDevices={rtc.selectedDevices}
        noiseSuppressionEnabled={rtc.noiseSuppressionEnabled}
        onToggleNoiseSuppression={(val) => {
          rtc.setNoiseSuppressionEnabled(val);
          rtc.switchMicrophoneDevice(rtc.selectedDevices.microphoneId, val);
        }}
        onSwitchCamera={rtc.switchCameraDevice}
        onSwitchMicrophone={(id) => rtc.switchMicrophoneDevice(id)}
        e2eePassphrase={e2eePassphrase}
        onApplyE2eePassphrase={setE2eePassphrase}
        isE2eeBrowserSupported={rtc.isE2eeBrowserSupported}
        e2eeActive={rtc.e2eeActive}
        hasTurnConfigured={Boolean(iceConfig.hasTurnConfigured)}
        mediaArchitecture={iceConfig.mediaArchitecture}
      />
    </div>
  );
};

export default MeetingRoom;
