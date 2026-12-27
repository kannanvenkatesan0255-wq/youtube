/**
 * Pre-Join Camera & Microphone Preview Component
 * Lets participants verify audio/video permissions, pick devices, and mute before entering.
 */
import React, { useRef, useEffect } from 'react';
import { Mic, MicOff, Video, VideoOff, AlertCircle } from 'lucide-react';
import Avatar from '../common/Avatar';

export const JoinPreview = ({
  user,
  stream = null,
  micMuted = false,
  cameraOff = false,
  permissionError = '',
  devices = { cameras: [], microphones: [] },
  selectedDevices = { cameraId: '', microphoneId: '' },
  onToggleMic,
  onToggleCamera,
  onChangeCamera,
  onChangeMicrophone
}) => {
  const videoRef = useRef(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream && !cameraOff) {
      el.srcObject = stream;
      el.play?.().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [stream, cameraOff]);

  const hasLiveVideo = Boolean(
    stream && stream.getVideoTracks().some((t) => t.readyState === 'live') && !cameraOff
  );

  return (
    <div className="space-y-4">
      <div className="relative aspect-video w-full rounded-2xl overflow-hidden bg-[#141414] border border-neutral-800 shadow-xl">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-cover scale-x-[-1] ${hasLiveVideo ? 'block' : 'hidden'}`}
        />
        {!hasLiveVideo && (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-white">
            <Avatar src={user?.avatar} name={user?.name || 'User'} size="xl" />
            <span className="text-xs text-neutral-400">
              {cameraOff ? 'Camera is off' : 'Waiting for camera preview...'}
            </span>
          </div>
        )}

        <div className="absolute bottom-3 inset-x-0 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onToggleMic}
            aria-label={micMuted ? 'Unmute mic' : 'Mute mic'}
            className={`p-3 rounded-full text-white shadow-lg transition ${
              micMuted ? 'bg-[#FF0033]' : 'bg-black/70 hover:bg-black/90'
            }`}
          >
            {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={onToggleCamera}
            aria-label={cameraOff ? 'Turn camera on' : 'Turn camera off'}
            className={`p-3 rounded-full text-white shadow-lg transition ${
              cameraOff ? 'bg-[#FF0033]' : 'bg-black/70 hover:bg-black/90'
            }`}
          >
            {cameraOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {permissionError && (
        <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-800 text-amber-200 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span>{permissionError}</span>
        </div>
      )}

      {/* Quick Device Pickers */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <select
          aria-label="Camera device"
          value={selectedDevices.cameraId}
          onChange={(e) => onChangeCamera?.(e.target.value)}
          className="px-3 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-[#0f0f0f] dark:text-[#f1f1f1]"
        >
          <option value="">Default Camera</option>
          {devices.cameras.map((d, i) => (
            <option key={d.deviceId || i} value={d.deviceId}>
              {d.label || `Camera ${i + 1}`}
            </option>
          ))}
        </select>

        <select
          aria-label="Microphone device"
          value={selectedDevices.microphoneId}
          onChange={(e) => onChangeMicrophone?.(e.target.value)}
          className="px-3 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-[#0f0f0f] dark:text-[#f1f1f1]"
        >
          <option value="">Default Microphone</option>
          {devices.microphones.map((d, i) => (
            <option key={d.deviceId || i} value={d.deviceId}>
              {d.label || `Microphone ${i + 1}`}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};

export default JoinPreview;
