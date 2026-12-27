/**
 * Join Meeting Pre-Call Lobby & Waiting Room Page (/meet/:meetingCode & /meetings/join/:meetingCode)
 * Previews camera/microphone devices, validates meeting authorization & invite links,
 * supports host waiting room admission, and launches the live MeetingRoom seamlessly.
 */
import React, { useState, useEffect, useRef } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import {
  Video,
  Users,
  Lock,
  AlertCircle,
  Loader2,
  ArrowLeft,
  Clock
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import meetingService from '../../services/meetingService';
import socketService from '../../services/socketService';
import JoinPreview from '../../components/meetings/JoinPreview';
import MeetingRoom from './MeetingRoom';
import Button from '../../components/common/Button';

export const JoinMeetingPage = () => {
  const { meetingCode } = useParams();
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get('invite') || '';
  const navigate = useNavigate();
  const { user } = useAuth();

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [exitBanner, setExitBanner] = useState('');
  const [meetingInfo, setMeetingInfo] = useState(null);
  const [iceConfig, setIceConfig] = useState({});
  const [joining, setJoining] = useState(false);

  // Local media preview before joining
  const [previewStream, setPreviewStream] = useState(null);
  const [micMuted, setMicMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [permissionError, setPermissionError] = useState('');
  const [devices, setDevices] = useState({ cameras: [], microphones: [] });
  const [selectedDevices, setSelectedDevices] = useState({ cameraId: '', microphoneId: '' });
  const previewStreamRef = useRef(null);

  // Joined / Waiting room state
  const [roomSession, setRoomSession] = useState(null);
  const [isWaitingAdmission, setIsWaitingAdmission] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg('');

    meetingService
      .getMeetingDetails(meetingCode, inviteToken)
      .then((res) => {
        if (!active) return;
        setMeetingInfo(res.data);
        setIceConfig(res.data?.iceConfig || {});
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err.message || 'Unable to load meeting details.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [meetingCode, inviteToken]);

  // Setup pre-join camera/mic preview
  useEffect(() => {
    if (roomSession || !meetingInfo || meetingInfo?.meeting?.status === 'ended') {
      return undefined;
    }
    let active = true;

    const initPreview = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setPermissionError('Media devices unavailable (HTTPS or localhost required).');
        return;
      }
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: { width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        if (!active) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        previewStreamRef.current = s;
        setPreviewStream(s);
        const list = await navigator.mediaDevices.enumerateDevices();
        setDevices({
          cameras: list.filter((d) => d.kind === 'videoinput'),
          microphones: list.filter((d) => d.kind === 'audioinput')
        });
      } catch {
        if (!active) return;
        setCameraOff(true);
        setPermissionError('Camera/microphone permission was denied or unavailable. You can still join.');
      }
    };

    initPreview();
    return () => {
      active = false;
    };
  }, [meetingInfo, roomSession]);

  // Cleanup preview stream ONLY if leaving without entering MeetingRoom
  useEffect(() => {
    return () => {
      if (!roomSession && previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [roomSession]);

  const handleSwitchPreviewDevice = async (kind, deviceId) => {
    if (!navigator.mediaDevices?.getUserMedia) return;
    setSelectedDevices((prev) => ({
      ...prev,
      ...(kind === 'video' ? { cameraId: deviceId } : { microphoneId: deviceId })
    }));
    try {
      const next = await navigator.mediaDevices.getUserMedia({
        ...(kind === 'video'
          ? { video: deviceId ? { deviceId: { exact: deviceId } } : true }
          : { audio: deviceId ? { deviceId: { exact: deviceId } } : true })
      });
      const newTrack = next.getTracks()[0];
      if (!newTrack) return;
      if (!previewStreamRef.current) {
        previewStreamRef.current = next;
      } else {
        previewStreamRef.current.getTracks()
          .filter((t) => t.kind === newTrack.kind)
          .forEach((old) => {
            previewStreamRef.current.removeTrack(old);
            old.stop();
          });
        previewStreamRef.current.addTrack(newTrack);
      }
      setPreviewStream(new MediaStream(previewStreamRef.current.getTracks()));
    } catch {}
  };

  const enterMeetingRoom = async () => {
    setJoining(true);
    setErrorMsg('');
    try {
      const res = await meetingService.joinMeeting(meetingCode, inviteToken);
      const data = res.data;
      if (data.participant?.status === 'waiting') {
        setIsWaitingAdmission(true);
      } else {
        setIsWaitingAdmission(false);
        setRoomSession(data);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to join meeting.');
    } finally {
      setJoining(false);
    }
  };

  // Listen for waiting room admission/rejection notifications in real time
  useEffect(() => {
    if (!isWaitingAdmission) return undefined;
    const unsubAdmit = socketService.onEvent('meeting:admitted', (data) => {
      if (data?.meetingCode === meetingCode.toLowerCase()) {
        enterMeetingRoom();
      }
    });
    const unsubReject = socketService.onEvent('meeting:rejected', (data) => {
      if (data?.meetingCode === meetingCode.toLowerCase()) {
        setIsWaitingAdmission(false);
        setErrorMsg('Your request to join this meeting was declined by the host.');
      }
    });
    return () => {
      unsubAdmit();
      unsubReject();
    };
  }, [isWaitingAdmission, meetingCode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Active Live Meeting Room
  if (roomSession) {
    return (
      <MeetingRoom
        initialMeeting={roomSession.meeting}
        initialParticipant={roomSession.participant}
        initialParticipants={roomSession.participants || []}
        initialWaitingList={roomSession.waitingList || []}
        iceConfig={roomSession.iceConfig || iceConfig}
        initialStream={previewStream}
        initialMicMuted={micMuted}
        initialCameraOff={cameraOff}
        onExited={(reason) => {
          setRoomSession(null);
          previewStreamRef.current = null;
          setPreviewStream(null);
          if (reason) setExitBanner(reason);
          else navigate('/meetings');
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 text-[#FF0033] animate-spin" />
        <p className="text-sm text-neutral-500">Checking meeting access &amp; ICE servers...</p>
      </div>
    );
  }

  if (exitBanner || errorMsg || meetingInfo?.meeting?.status === 'ended') {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto text-[#FF0033]">
          <AlertCircle className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          {exitBanner ? 'Meeting Ended' : 'Cannot Enter Meeting'}
        </h2>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa]">
          {exitBanner || errorMsg || 'This meeting has already ended.'}
        </p>
        <Link
          to="/meetings"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#FF0033] text-white text-xs font-semibold hover:bg-[#d9002c] transition"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to VidTube Meetings</span>
        </Link>
      </div>
    );
  }

  const meeting = meetingInfo?.meeting;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 pb-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Camera/Mic Preview Column */}
        <div className="lg:col-span-7">
          <JoinPreview
            user={user}
            stream={previewStream}
            micMuted={micMuted}
            cameraOff={cameraOff}
            permissionError={permissionError}
            devices={devices}
            selectedDevices={selectedDevices}
            onToggleMic={() => {
              const next = !micMuted;
              previewStreamRef.current?.getAudioTracks().forEach((t) => {
                t.enabled = !next;
              });
              setMicMuted(next);
            }}
            onToggleCamera={() => {
              const next = !cameraOff;
              previewStreamRef.current?.getVideoTracks().forEach((t) => {
                t.enabled = !next;
              });
              setCameraOff(next);
            }}
            onChangeCamera={(id) => handleSwitchPreviewDevice('video', id)}
            onChangeMicrophone={(id) => handleSwitchPreviewDevice('audio', id)}
          />
        </div>

        {/* Ready to Join Card */}
        <div className="lg:col-span-5 bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-3xl p-6 sm:p-8 shadow-sm space-y-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs text-[#FF0033] font-semibold">
              <Video className="w-4 h-4" />
              <span>Ready to join?</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
              {meeting?.title}
            </h1>
            <p className="text-xs font-mono text-neutral-500">
              Room: {meeting?.meetingCode} • Host: {meeting?.host?.name}
            </p>
          </div>

          <div className="flex flex-wrap gap-2 text-xs text-[#606060] dark:text-[#aaaaaa]">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800">
              <Users className="w-3.5 h-3.5" />
              {meetingInfo?.activeParticipantsCount || 0} / {meeting?.maxParticipants} active
            </span>
            {meeting?.isLocked && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                <Lock className="w-3.5 h-3.5" /> Room Locked
              </span>
            )}
          </div>

          {isWaitingAdmission ? (
            <div className="p-4 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200 space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <Clock className="w-4 h-4 animate-spin" />
                <span>Waiting for the host to admit you...</span>
              </div>
              <p>Keep this page open. You will enter automatically once admitted.</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3 pt-2">
              <Button
                variant="accent"
                size="lg"
                onClick={enterMeetingRoom}
                isLoading={joining}
                className="w-full justify-center rounded-full"
              >
                {meetingInfo?.myStatus === 'joined' ? 'Rejoin Meeting' : 'Join Now'}
              </Button>
              <Link
                to="/meetings"
                className="text-center text-xs text-neutral-500 hover:text-[#0f0f0f] dark:hover:text-white"
              >
                Back to Meetings Hub
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default JoinMeetingPage;
