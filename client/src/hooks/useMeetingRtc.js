/**
 * useMeetingRtc Hook
 * Manages local media devices, screen sharing, WebRTC RTCPeerConnection mesh + SFU-ready adapter,
 * deterministic glare handling, ICE restart recovery, active speaker detection, adaptive bitrate,
 * optional Insertable Streams E2EE, and clean lifecycle teardown.
 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import socketService from '../services/socketService';
import {
  isInsertableStreamsSupported,
  deriveAesGcmKey,
  applySenderE2eeTransform,
  applyReceiverE2eeTransform
} from '../utils/e2eeMedia';

export const useMeetingRtc = ({
  meetingCode,
  userId,
  iceServers = [],
  initialStream = null,
  initialMicMuted = false,
  initialCameraOff = false,
  canScreenShare = true,
  e2eePassphrase = '',
  enabled = true
}) => {
  const [localStream, setLocalStream] = useState(initialStream);
  const [screenStream, setScreenStream] = useState(null);
  const [remoteStreams, setRemoteStreams] = useState({}); // userId -> MediaStream
  const [peerStates, setPeerStates] = useState({}); // userId -> { connectionState, quality }
  const [micMuted, setMicMuted] = useState(initialMicMuted);
  const [cameraOff, setCameraOff] = useState(initialCameraOff);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [connectionQuality, setConnectionQuality] = useState('good'); // good | fair | poor
  const [overallConnectionState, setOverallConnectionState] = useState('connecting'); // connecting | connected | reconnecting | disconnected
  const [mediaPermissionError, setMediaPermissionError] = useState('');
  const [facingMode, setFacingMode] = useState('user');
  const [devices, setDevices] = useState({ cameras: [], microphones: [], speakers: [] });
  const [selectedDevices, setSelectedDevices] = useState({ cameraId: '', microphoneId: '' });
  const [noiseSuppressionEnabled, setNoiseSuppressionEnabled] = useState(true);
  const [e2eeActive, setE2eeActive] = useState(false);

  const peersRef = useRef({}); // peerUserId -> { pc, makingOffer, ignoreOffer, iceQueue, polite }
  const localStreamRef = useRef(initialStream);
  const screenStreamRef = useRef(null);
  const e2eeKeyRef = useRef(null);
  const speakingStateRef = useRef(false);
  const audioCtxRef = useRef(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Derive optional Insertable Streams AES-GCM key when passphrase set
  useEffect(() => {
    let active = true;
    if (!e2eePassphrase || !isInsertableStreamsSupported()) {
      e2eeKeyRef.current = null;
      setE2eeActive(false);
      return undefined;
    }
    deriveAesGcmKey(e2eePassphrase, meetingCode)
      .then((key) => {
        if (!active) return;
        e2eeKeyRef.current = key;
        setE2eeActive(Boolean(key));
      })
      .catch(() => {
        if (active) {
          e2eeKeyRef.current = null;
          setE2eeActive(false);
        }
      });
    return () => {
      active = false;
    };
  }, [e2eePassphrase, meetingCode]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      if (!isMountedRef.current) return;
      setDevices({
        cameras: list.filter((d) => d.kind === 'videoinput'),
        microphones: list.filter((d) => d.kind === 'audioinput'),
        speakers: list.filter((d) => d.kind === 'audiooutput')
      });
    } catch {}
  }, []);

  /**
   * Acquire camera/mic safely with graceful audio-only / listen-only fallback
   */
  const acquireLocalMedia = useCallback(
    async ({
      camId = selectedDevices.cameraId,
      micId = selectedDevices.microphoneId,
      facing = facingMode,
      noiseSuppression = noiseSuppressionEnabled
    } = {}) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMediaPermissionError('Your browser does not support camera/microphone access (requires HTTPS or localhost).');
        return null;
      }

      const audioConstraint = {
        ...(micId ? { deviceId: { exact: micId } } : {}),
        echoCancellation: true,
        noiseSuppression: Boolean(noiseSuppression),
        autoGainControl: true
      };
      const videoConstraint = camId
        ? { deviceId: { exact: camId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraint,
          video: videoConstraint
        });
        setMediaPermissionError('');
        await refreshDevices();
        return stream;
      } catch (err) {
        // Fallback to audio-only if camera blocked or absent
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraint,
            video: false
          });
          setCameraOff(true);
          setMediaPermissionError('Camera unavailable or denied. Connected with audio only.');
          await refreshDevices();
          return audioOnly;
        } catch {
          setCameraOff(true);
          setMicMuted(true);
          setMediaPermissionError(
            'Microphone and camera access were denied or unavailable. Joined in listen-only mode.'
          );
          return null;
        }
      }
    },
    [selectedDevices.cameraId, selectedDevices.microphoneId, facingMode, noiseSuppressionEnabled, refreshDevices]
  );

  // Sync initial stream or initialize stream when entering active room
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;

    const init = async () => {
      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach((t) => {
          t.enabled = !micMuted;
        });
        localStreamRef.current.getVideoTracks().forEach((t) => {
          t.enabled = !cameraOff;
        });
        await refreshDevices();
        return;
      }

      const acquired = await acquireLocalMedia();
      if (!active) {
        acquired?.getTracks().forEach((t) => t.stop());
        return;
      }
      if (acquired) {
        acquired.getAudioTracks().forEach((t) => {
          t.enabled = !micMuted;
        });
        acquired.getVideoTracks().forEach((t) => {
          t.enabled = !cameraOff;
        });
        localStreamRef.current = acquired;
        setLocalStream(acquired);
      }
    };

    init();

    const handleDeviceChange = () => refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);
    return () => {
      active = false;
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
    };
  }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  // Active Speaker Audio-Level Detection (throttled ~300ms)
  useEffect(() => {
    const stream = localStream;
    if (!enabled || !stream || micMuted || stream.getAudioTracks().length === 0) {
      if (speakingStateRef.current) {
        speakingStateRef.current = false;
        setIsSpeaking(false);
        socketService.emitWithAck('meeting:media_state', {
          meetingCode,
          isSpeaking: false
        });
      }
      return undefined;
    }

    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return undefined;

    let ctx;
    let intervalId;
    try {
      ctx = new AudioContextCtor();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      intervalId = setInterval(() => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const avg = sum / data.length;
        const speakingNow = avg > 16;

        if (speakingNow !== speakingStateRef.current) {
          speakingStateRef.current = speakingNow;
          setIsSpeaking(speakingNow);
          socketService.emitWithAck('meeting:media_state', {
            meetingCode,
            isSpeaking: speakingNow
          });
        }
      }, 320);
    } catch {}

    return () => {
      if (intervalId) clearInterval(intervalId);
      if (ctx && ctx.state !== 'closed') {
        ctx.close().catch(() => {});
      }
    };
  }, [localStream, micMuted, meetingCode, enabled]);

  /**
   * Close & remove a specific RTCPeerConnection cleanly
   */
  const closePeerConnection = useCallback((peerId) => {
    const entry = peersRef.current[peerId];
    if (entry?.pc) {
      try {
        entry.pc.onicecandidate = null;
        entry.pc.ontrack = null;
        entry.pc.onnegotiationneeded = null;
        entry.pc.oniceconnectionstatechange = null;
        entry.pc.close();
      } catch {}
    }
    delete peersRef.current[peerId];
    setRemoteStreams((prev) => {
      if (!prev[peerId]) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
    setPeerStates((prev) => {
      if (!prev[peerId]) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  /**
   * Get or create an RTCPeerConnection with deterministic glare handling + trickle ICE + E2EE hook
   */
  const getOrCreatePeer = useCallback(
    (peerId) => {
      if (peersRef.current[peerId]?.pc && peersRef.current[peerId].pc.signalingState !== 'closed') {
        return peersRef.current[peerId];
      }

      const rtcConfig = {
        iceServers: iceServers.length > 0 ? iceServers : [{ urls: 'stun:stun.l.google.com:19302' }],
        ...(e2eeKeyRef.current && isInsertableStreamsSupported() ? { encodedInsertableStreams: true } : {})
      };

      const pc = new RTCPeerConnection(rtcConfig);
      const polite = String(userId) < String(peerId);
      const entry = {
        pc,
        polite,
        makingOffer: false,
        ignoreOffer: false,
        iceQueue: []
      };
      peersRef.current[peerId] = entry;

      // Attach current active outgoing media tracks (preferring screen video track if screen sharing!)
      const activeStream = localStreamRef.current;
      const activeScreenTrack = screenStreamRef.current?.getVideoTracks?.()[0] || null;
      const activeCamTrack = activeStream?.getVideoTracks?.()[0] || null;
      const activeAudioTrack = activeStream?.getAudioTracks?.()[0] || null;

      if (activeAudioTrack) {
        const sender = pc.addTrack(activeAudioTrack, activeStream);
        if (e2eeKeyRef.current) applySenderE2eeTransform(sender, e2eeKeyRef.current);
      }
      if (activeScreenTrack) {
        const sender = pc.addTrack(activeScreenTrack, screenStreamRef.current);
        if (e2eeKeyRef.current) applySenderE2eeTransform(sender, e2eeKeyRef.current);
      } else if (activeCamTrack) {
        const sender = pc.addTrack(activeCamTrack, activeStream);
        if (e2eeKeyRef.current) applySenderE2eeTransform(sender, e2eeKeyRef.current);
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socketService.emitWithAck('meeting:ice_candidate', {
            meetingCode,
            targetUserId: peerId,
            candidate: event.candidate
          });
        }
      };

      pc.ontrack = (event) => {
        if (e2eeKeyRef.current && event.receiver) {
          applyReceiverE2eeTransform(event.receiver, e2eeKeyRef.current);
        }
        const incomingStream = event.streams?.[0] || new MediaStream([event.track]);
        setRemoteStreams((prev) => ({
          ...prev,
          [peerId]: incomingStream
        }));
      };

      pc.onnegotiationneeded = async () => {
        try {
          entry.makingOffer = true;
          await pc.setLocalDescription();
          socketService.emitWithAck('meeting:signal_offer', {
            meetingCode,
            targetUserId: peerId,
            sdp: pc.localDescription
          });
        } catch (err) {
          console.debug('[WebRTC] negotiationneeded notice:', err?.message);
        } finally {
          entry.makingOffer = false;
        }
      };

      pc.oniceconnectionstatechange = async () => {
        const state = pc.iceConnectionState;
        setPeerStates((prev) => ({
          ...prev,
          [peerId]: { ...(prev[peerId] || {}), connectionState: state }
        }));

        if (state === 'failed') {
          try {
            if (typeof pc.restartIce === 'function') pc.restartIce();
            entry.makingOffer = true;
            const offer = await pc.createOffer({ iceRestart: true });
            await pc.setLocalDescription(offer);
            socketService.emitWithAck('meeting:signal_offer', {
              meetingCode,
              targetUserId: peerId,
              sdp: pc.localDescription
            });
          } catch {} finally {
            entry.makingOffer = false;
          }
        }
      };

      return entry;
    },
    [iceServers, meetingCode, userId]
  );

  /**
   * Wire Socket.IO WebRTC signaling listeners
   */
  useEffect(() => {
    if (!enabled || !meetingCode || !userId) return undefined;
    let active = true;

    const joinSignaling = async () => {
      setOverallConnectionState('connecting');
      const res = await socketService.emitWithAck('meeting:join_room', {
        meetingCode,
        micMuted,
        cameraOff,
        screenSharing: isScreenSharing,
        handRaised
      });

      if (!active) return;
      if (res?.ok) {
        setOverallConnectionState('connected');
        const others = (res.participants || []).filter(
          (p) => (p.user?._id || p.user).toString() !== String(userId)
        );
        for (const p of others) {
          const peerId = (p.user?._id || p.user).toString();
          const entry = getOrCreatePeer(peerId);
          // Deterministic offer initiation: higher userId initiates initial offer
          if (String(userId) > peerId) {
            try {
              entry.makingOffer = true;
              const offer = await entry.pc.createOffer();
              await entry.pc.setLocalDescription(offer);
              socketService.emitWithAck('meeting:signal_offer', {
                meetingCode,
                targetUserId: peerId,
                sdp: entry.pc.localDescription
              });
            } catch {} finally {
              entry.makingOffer = false;
            }
          }
        }
      } else {
        setOverallConnectionState('disconnected');
      }
    };

    joinSignaling();

    const unsubReconnect = socketService.onEvent('connect', () => {
      joinSignaling();
    });
    const unsubDisconnect = socketService.onEvent('disconnect', () => {
      setOverallConnectionState('reconnecting');
    });

    const unsubPeerJoined = socketService.onEvent('meeting:peer_joined', async (data) => {
      if (data?.meetingCode !== meetingCode) return;
      const peerId = (data.participant?.user?._id || data.participant?.user || '').toString();
      if (!peerId || peerId === String(userId)) return;

      const entry = getOrCreatePeer(peerId);
      if (String(userId) > peerId) {
        try {
          entry.makingOffer = true;
          const offer = await entry.pc.createOffer();
          await entry.pc.setLocalDescription(offer);
          socketService.emitWithAck('meeting:signal_offer', {
            meetingCode,
            targetUserId: peerId,
            sdp: entry.pc.localDescription
          });
        } catch {} finally {
          entry.makingOffer = false;
        }
      }
    });

    const unsubOffer = socketService.onEvent('meeting:signal_offer', async (data) => {
      if (data?.meetingCode !== meetingCode || !data?.fromUserId || !data?.sdp) return;
      const peerId = data.fromUserId;
      const entry = getOrCreatePeer(peerId);
      const { pc, polite } = entry;

      try {
        const offerCollision =
          data.sdp.type === 'offer' && (entry.makingOffer || pc.signalingState !== 'stable');
        entry.ignoreOffer = !polite && offerCollision;
        if (entry.ignoreOffer) return;

        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        while (entry.iceQueue.length > 0) {
          const cand = entry.iceQueue.shift();
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        if (data.sdp.type === 'offer') {
          await pc.setLocalDescription(await pc.createAnswer());
          socketService.emitWithAck('meeting:signal_answer', {
            meetingCode,
            targetUserId: peerId,
            sdp: pc.localDescription
          });
        }
      } catch (err) {
        console.debug('[WebRTC] handle offer error:', err?.message);
      }
    });

    const unsubAnswer = socketService.onEvent('meeting:signal_answer', async (data) => {
      if (data?.meetingCode !== meetingCode || !data?.fromUserId || !data?.sdp) return;
      const entry = peersRef.current[data.fromUserId];
      if (!entry) return;
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        while (entry.iceQueue.length > 0) {
          const cand = entry.iceQueue.shift();
          await entry.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
      } catch (err) {
        console.debug('[WebRTC] handle answer error:', err?.message);
      }
    });

    const unsubIce = socketService.onEvent('meeting:ice_candidate', async (data) => {
      if (data?.meetingCode !== meetingCode || !data?.fromUserId || !data?.candidate) return;
      const entry = peersRef.current[data.fromUserId];
      if (!entry) return;
      try {
        if (!entry.pc.remoteDescription) {
          entry.iceQueue.push(data.candidate);
        } else {
          await entry.pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        }
      } catch {}
    });

    const unsubPeerLeft = socketService.onEvent('meeting:peer_left', (data) => {
      if (data?.meetingCode !== meetingCode || !data?.userId) return;
      closePeerConnection(data.userId);
    });

    const unsubForceMute = socketService.onEvent('meeting:force_muted', (data) => {
      if (data?.meetingCode !== meetingCode) return;
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      setMicMuted(true);
    });

    const heartbeatTimer = setInterval(() => {
      socketService.emitWithAck('meeting:heartbeat', { meetingCode });
    }, 20000);

    // Network quality telemetry & audio-prioritized adaptive bitrate
    const statsTimer = setInterval(async () => {
      const entries = Object.entries(peersRef.current);
      if (entries.length === 0) return;

      let worst = 'good';
      for (const [peerId, entry] of entries) {
        try {
          const stats = await entry.pc.getStats();
          let rttMs = 0;
          let lossRate = 0;
          stats.forEach((report) => {
            if (report.type === 'candidate-pair' && report.state === 'succeeded') {
              rttMs = Math.max(rttMs, (report.currentRoundTripTime || 0) * 1000);
            }
            if (report.type === 'outbound-rtp' && report.kind === 'video') {
              // Adaptive video bitrate capping while preserving audio bandwidth
              const targetBitrate = worst === 'poor' ? 180000 : worst === 'fair' ? 550000 : 1400000;
              const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'video');
              if (sender && typeof sender.getParameters === 'function') {
                const params = sender.getParameters();
                if (params.encodings && params.encodings[0]) {
                  if (params.encodings[0].maxBitrate !== targetBitrate) {
                    params.encodings[0].maxBitrate = targetBitrate;
                    sender.setParameters(params).catch(() => {});
                  }
                }
              }
            }
            if (report.type === 'remote-inbound-rtp' && report.packetsLost > 0 && report.packetsReceived > 0) {
              lossRate = Math.max(lossRate, report.packetsLost / (report.packetsLost + report.packetsReceived));
            }
          });

          const peerQ = rttMs > 380 || lossRate > 0.08 ? 'poor' : rttMs > 180 || lossRate > 0.025 ? 'fair' : 'good';
          if (peerQ === 'poor') worst = 'poor';
          else if (peerQ === 'fair' && worst === 'good') worst = 'fair';

          setPeerStates((prev) => ({
            ...prev,
            [peerId]: { ...(prev[peerId] || {}), quality: peerQ }
          }));
        } catch {}
      }

      setConnectionQuality(worst);
      socketService.emitWithAck('meeting:media_state', {
        meetingCode,
        connectionQuality: worst
      });
    }, 4000);

    return () => {
      active = false;
      clearInterval(heartbeatTimer);
      clearInterval(statsTimer);
      unsubReconnect();
      unsubDisconnect();
      unsubPeerJoined();
      unsubOffer();
      unsubAnswer();
      unsubIce();
      unsubPeerLeft();
      unsubForceMute();
      socketService.emitWithAck('meeting:leave_room', { meetingCode });
      Object.keys(peersRef.current).forEach((pid) => closePeerConnection(pid));
    };
  }, [enabled, meetingCode, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Toggle Mic / Cam / Hand / Switch Device / Switch Facing / Screen Share
   */
  const toggleMic = useCallback(() => {
    setMicMuted((prev) => {
      const next = !prev;
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
      socketService.emitWithAck('meeting:media_state', {
        meetingCode,
        micMuted: next
      });
      return next;
    });
  }, [meetingCode]);

  const toggleCamera = useCallback(async () => {
    const nextOff = !cameraOff;
    if (!nextOff && (!localStreamRef.current || localStreamRef.current.getVideoTracks().length === 0)) {
      const fresh = await acquireLocalMedia();
      if (fresh?.getVideoTracks()[0]) {
        const videoTrack = fresh.getVideoTracks()[0];
        if (!localStreamRef.current) {
          localStreamRef.current = fresh;
          setLocalStream(fresh);
        } else {
          localStreamRef.current.addTrack(videoTrack);
          setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
          Object.values(peersRef.current).forEach(({ pc }) => {
            const vSender = pc.getSenders().find((s) => s.track?.kind === 'video');
            if (vSender) vSender.replaceTrack(videoTrack).catch(() => {});
            else pc.addTrack(videoTrack, localStreamRef.current);
          });
        }
      }
    }
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !nextOff;
    });
    setCameraOff(nextOff);
    socketService.emitWithAck('meeting:media_state', {
      meetingCode,
      cameraOff: nextOff
    });
  }, [cameraOff, acquireLocalMedia, meetingCode]);

  const toggleHandRaise = useCallback(() => {
    setHandRaised((prev) => {
      const next = !prev;
      socketService.emitWithAck('meeting:media_state', {
        meetingCode,
        handRaised: next
      });
      return next;
    });
  }, [meetingCode]);

  const replaceMediaTrackAcrossPeers = useCallback((kind, newTrack) => {
    Object.values(peersRef.current).forEach(({ pc }) => {
      const sender = pc.getSenders().find((s) => s.track?.kind === kind);
      if (sender && newTrack) {
        sender.replaceTrack(newTrack).catch(() => {});
      } else if (!sender && newTrack && localStreamRef.current) {
        const added = pc.addTrack(newTrack, localStreamRef.current);
        if (e2eeKeyRef.current) applySenderE2eeTransform(added, e2eeKeyRef.current);
      }
    });
  }, []);

  const switchCameraDevice = useCallback(
    async (deviceId) => {
      setSelectedDevices((prev) => ({ ...prev, cameraId: deviceId }));
      if (!navigator.mediaDevices?.getUserMedia) return;
      try {
        const fresh = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        const newVideoTrack = fresh.getVideoTracks()[0];
        if (!newVideoTrack) return;
        newVideoTrack.enabled = !cameraOff;

        localStreamRef.current?.getVideoTracks().forEach((oldTrack) => {
          localStreamRef.current.removeTrack(oldTrack);
          oldTrack.stop();
        });
        if (!localStreamRef.current) {
          localStreamRef.current = new MediaStream([newVideoTrack]);
        } else {
          localStreamRef.current.addTrack(newVideoTrack);
        }
        setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
        if (!isScreenSharing) {
          replaceMediaTrackAcrossPeers('video', newVideoTrack);
        }
      } catch {
        setMediaPermissionError('Unable to switch to selected camera device.');
      }
    },
    [cameraOff, isScreenSharing, replaceMediaTrackAcrossPeers]
  );

  const switchMicrophoneDevice = useCallback(
    async (deviceId, overrideNoiseSuppression = noiseSuppressionEnabled) => {
      setSelectedDevices((prev) => ({ ...prev, microphoneId: deviceId }));
      if (!navigator.mediaDevices?.getUserMedia) return;
      try {
        const fresh = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
            echoCancellation: true,
            noiseSuppression: Boolean(overrideNoiseSuppression),
            autoGainControl: true
          }
        });
        const newAudioTrack = fresh.getAudioTracks()[0];
        if (!newAudioTrack) return;
        newAudioTrack.enabled = !micMuted;

        localStreamRef.current?.getAudioTracks().forEach((oldTrack) => {
          localStreamRef.current.removeTrack(oldTrack);
          oldTrack.stop();
        });
        if (!localStreamRef.current) {
          localStreamRef.current = new MediaStream([newAudioTrack]);
        } else {
          localStreamRef.current.addTrack(newAudioTrack);
        }
        setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
        replaceMediaTrackAcrossPeers('audio', newAudioTrack);
      } catch {
        setMediaPermissionError('Unable to switch to selected microphone.');
      }
    },
    [micMuted, noiseSuppressionEnabled, replaceMediaTrackAcrossPeers]
  );

  const flipMobileCamera = useCallback(async () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextFacing);
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const fresh = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacing }, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      const newTrack = fresh.getVideoTracks()[0];
      if (!newTrack) return;
      newTrack.enabled = !cameraOff;

      localStreamRef.current?.getVideoTracks().forEach((old) => {
        localStreamRef.current.removeTrack(old);
        old.stop();
      });
      if (!localStreamRef.current) {
        localStreamRef.current = new MediaStream([newTrack]);
      } else {
        localStreamRef.current.addTrack(newTrack);
      }
      setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
      if (!isScreenSharing) replaceMediaTrackAcrossPeers('video', newTrack);
    } catch {
      setMediaPermissionError('Front/rear camera switching is not supported on this device.');
    }
  }, [facingMode, cameraOff, isScreenSharing, replaceMediaTrackAcrossPeers]);

  const stopScreenShare = useCallback(() => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setScreenStream(null);
    }
    setIsScreenSharing(false);
    const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;
    if (camTrack) {
      replaceMediaTrackAcrossPeers('video', camTrack);
    }
    socketService.emitWithAck('meeting:media_state', {
      meetingCode,
      screenSharing: false
    });
  }, [meetingCode, replaceMediaTrackAcrossPeers]);

  const startScreenShare = useCallback(async () => {
    if (!canScreenShare) {
      setMediaPermissionError('Screen sharing has been disabled for participants by the host.');
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setMediaPermissionError('Screen sharing is not supported in this browser.');
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always' },
        audio: false
      });
      const screenTrack = display.getVideoTracks()[0];
      if (!screenTrack) return;

      screenStreamRef.current = display;
      setScreenStream(display);
      setIsScreenSharing(true);
      setMediaPermissionError('');

      replaceMediaTrackAcrossPeers('video', screenTrack);
      const res = await socketService.emitWithAck('meeting:media_state', {
        meetingCode,
        screenSharing: true
      });
      if (res && res.ok === false) {
        // Host blocked mid-request
        display.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
        setScreenStream(null);
        setIsScreenSharing(false);
        const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;
        if (camTrack) replaceMediaTrackAcrossPeers('video', camTrack);
        setMediaPermissionError(res.error || 'Screen sharing unauthorized.');
        return;
      }

      // Restore camera stream automatically when user stops via browser floating bar
      screenTrack.onended = () => {
        stopScreenShare();
      };
    } catch {
      setMediaPermissionError('Screen sharing permission was cancelled or denied.');
    }
  }, [canScreenShare, meetingCode, replaceMediaTrackAcrossPeers, stopScreenShare]);

  // If host disables screen sharing dynamically, auto-stop active share
  useEffect(() => {
    if (!canScreenShare && isScreenSharing) {
      stopScreenShare();
    }
  }, [canScreenShare, isScreenSharing, stopScreenShare]);

  const cleanupAllMedia = useCallback(() => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    Object.keys(peersRef.current).forEach((pid) => closePeerConnection(pid));
  }, [closePeerConnection]);

  useEffect(() => cleanupAllMedia, [cleanupAllMedia]);

  const isE2eeSupported = isInsertableStreamsSupported();

  return useMemo(
    () => ({
      localStream,
      screenStream,
      remoteStreams,
      peerStates,
      micMuted,
      cameraOff,
      isScreenSharing,
      handRaised,
      isSpeaking,
      connectionQuality,
      overallConnectionState,
      mediaPermissionError,
      setMediaPermissionError,
      devices,
      selectedDevices,
      facingMode,
      noiseSuppressionEnabled,
      setNoiseSuppressionEnabled,
      e2eeActive,
      isE2eeBrowserSupported: isE2eeSupported,
      toggleMic,
      toggleCamera,
      toggleHandRaise,
      startScreenShare,
      stopScreenShare,
      switchCameraDevice,
      switchMicrophoneDevice,
      flipMobileCamera,
      cleanupAllMedia
    }),
    [
      localStream,
      screenStream,
      remoteStreams,
      peerStates,
      micMuted,
      cameraOff,
      isScreenSharing,
      handRaised,
      isSpeaking,
      connectionQuality,
      overallConnectionState,
      mediaPermissionError,
      devices,
      selectedDevices,
      facingMode,
      noiseSuppressionEnabled,
      e2eeActive,
      isE2eeSupported,
      toggleMic,
      toggleCamera,
      toggleHandRaise,
      startScreenShare,
      stopScreenShare,
      switchCameraDevice,
      switchMicrophoneDevice,
      flipMobileCamera,
      cleanupAllMedia
    ]
  );
};

export default useMeetingRtc;
