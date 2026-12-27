/**
 * Device, Noise Suppression & Encryption Settings Modal
 */
import React, { useState } from 'react';
import { X, Mic, Video, ShieldCheck, KeyRound } from 'lucide-react';
import Button from '../common/Button';

export const DeviceSettings = ({
  isOpen,
  onClose,
  devices = { cameras: [], microphones: [] },
  selectedDevices = { cameraId: '', microphoneId: '' },
  noiseSuppressionEnabled = true,
  onToggleNoiseSuppression,
  onSwitchCamera,
  onSwitchMicrophone,
  e2eePassphrase = '',
  onApplyE2eePassphrase,
  isE2eeBrowserSupported = false,
  e2eeActive = false,
  hasTurnConfigured = false,
  mediaArchitecture = 'p2p_mesh'
}) => {
  const [passphraseDraft, setPassphraseDraft] = useState(e2eePassphrase || '');

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#1f1f1f] border border-neutral-700 rounded-2xl p-6 text-white shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-2 border-b border-neutral-800">
          <h3 className="text-base font-bold">Audio, Video &amp; Security Settings</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Camera Select */}
        <div className="space-y-1.5">
          <label className="flex items-center gap-1.5 text-xs font-semibold text-neutral-300">
            <Video className="w-4 h-4 text-neutral-400" />
            <span>Camera</span>
          </label>
          <select
            value={selectedDevices.cameraId}
            onChange={(e) => onSwitchCamera?.(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 text-xs text-white focus:outline-none focus:border-blue-500"
          >
            <option value="">System Default Camera</option>
            {devices.cameras.map((cam, i) => (
              <option key={cam.deviceId || i} value={cam.deviceId}>
                {cam.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
        </div>

        {/* Microphone Select */}
        <div className="space-y-1.5">
          <label className="flex items-center gap-1.5 text-xs font-semibold text-neutral-300">
            <Mic className="w-4 h-4 text-neutral-400" />
            <span>Microphone</span>
          </label>
          <select
            value={selectedDevices.microphoneId}
            onChange={(e) => onSwitchMicrophone?.(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 text-xs text-white focus:outline-none focus:border-blue-500"
          >
            <option value="">System Default Microphone</option>
            {devices.microphones.map((mic, i) => (
              <option key={mic.deviceId || i} value={mic.deviceId}>
                {mic.label || `Microphone ${i + 1}`}
              </option>
            ))}
          </select>
        </div>

        {/* Browser Noise Suppression / Echo Cancellation */}
        <label className="flex items-center justify-between p-3 rounded-xl bg-neutral-900 border border-neutral-800 text-xs cursor-pointer">
          <div>
            <div className="font-semibold">Noise suppression &amp; echo cancellation</div>
            <div className="text-[11px] text-neutral-400">
              Uses browser WebRTC audio processing constraints
            </div>
          </div>
          <input
            type="checkbox"
            checked={noiseSuppressionEnabled}
            onChange={(e) => onToggleNoiseSuppression?.(e.target.checked)}
            className="accent-[#FF0033]"
          />
        </label>

        {/* Transport Security & Optional Insertable Streams E2EE */}
        <div className="p-3.5 rounded-xl bg-neutral-900 border border-neutral-800 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-emerald-300">
            <ShieldCheck className="w-4 h-4" />
            <span>Transport Security: WebRTC DTLS-SRTP Active</span>
          </div>
          <p className="text-[11px] text-neutral-400 leading-relaxed">
            Architecture: <span className="text-neutral-200">{mediaArchitecture === 'sfu_livekit' ? 'SFU' : 'P2P Mesh'}</span> •{' '}
            TURN Relay: <span className="text-neutral-200">{hasTurnConfigured ? 'Configured' : 'STUN only (configure TURN for strict NAT)'}</span>
          </p>

          {isE2eeBrowserSupported ? (
            <div className="space-y-2 pt-1 border-t border-neutral-800">
              <div className="flex items-center gap-1.5 font-semibold text-neutral-200">
                <KeyRound className="w-3.5 h-3.5 text-blue-400" />
                <span>Optional Frame E2EE Passphrase {e2eeActive ? '(Active)' : ''}</span>
              </div>
              <p className="text-[11px] text-neutral-400">
                All participants must enter the exact same shared passphrase to decrypt Insertable Streams AES-GCM media frames.
              </p>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={passphraseDraft}
                  onChange={(e) => setPassphraseDraft(e.target.value)}
                  placeholder="Shared room E2EE passphrase"
                  className="flex-1 px-3 py-2 rounded-lg bg-neutral-800 border border-neutral-700 text-xs text-white"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onApplyE2eePassphrase?.(passphraseDraft)}
                >
                  Apply
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-neutral-400">
              Browser Insertable Streams frame E2EE is not supported on this browser; standard DTLS-SRTP transport encryption protects media packets in transit.
            </p>
          )}
        </div>

        <div className="flex justify-end">
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
};

export default DeviceSettings;
