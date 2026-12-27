/**
 * Consented Meeting Recording Indicator & Participant Consent Modal
 * Prevents secret recording by requiring explicit consent and surfacing visible REC banners.
 */
import React from 'react';
import { Radio, AlertCircle } from 'lucide-react';
import Button from '../common/Button';

export const RecordingIndicator = ({
  isRecording = false,
  isRecordingActiveLocally = false,
  consentStatus = 'pending',
  isHost = false,
  onAcceptConsent,
  onDeclineAndLeave
}) => {
  return (
    <>
      {/* Visible Recording Status Banner */}
      {isRecording && (
        <div className="flex items-center justify-center gap-2 px-4 py-1.5 bg-red-950/90 border-b border-red-800 text-red-100 text-xs font-medium">
          <Radio className="w-3.5 h-3.5 text-[#FF0033] animate-pulse" />
          <span>
            {isRecordingActiveLocally
              ? 'Recording in progress — saved privately for host only.'
              : 'This meeting is being recorded with participant consent.'}
          </span>
        </div>
      )}

      {/* Mandatory Participant Consent Dialog */}
      {isRecording && !isHost && consentStatus === 'pending' && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#1f1f1f] border border-neutral-700 rounded-2xl p-6 text-white shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-red-950/70 text-[#FF0033]">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold">Meeting Recording Consent</h3>
                <p className="text-xs text-neutral-300 mt-1 leading-relaxed">
                  The meeting host has started recording this call. Recordings are stored privately and
                  are accessible only to the host or explicitly authorized participants. Do you
                  consent to stay in the recorded meeting?
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <Button variant="secondary" size="sm" onClick={onDeclineAndLeave}>
                Decline &amp; Leave
              </Button>
              <Button variant="accent" size="sm" onClick={onAcceptConsent}>
                Consent &amp; Stay
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default RecordingIndicator;
