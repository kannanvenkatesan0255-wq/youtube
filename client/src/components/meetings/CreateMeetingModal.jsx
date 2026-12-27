/**
 * Create / Schedule VidTube Meeting Modal
 */
import React, { useState } from 'react';
import { X, Video, Users, Lock, Shield, Calendar } from 'lucide-react';
import Button from '../common/Button';
import meetingService from '../../services/meetingService';

export const CreateMeetingModal = ({ isOpen, onClose, onCreated }) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [callType, setCallType] = useState('group');
  const [privacy, setPrivacy] = useState('authenticated');
  const [maxParticipants, setMaxParticipants] = useState(12);
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(false);
  const [allowParticipantScreenShare, setAllowParticipantScreenShare] = useState(true);
  const [allowParticipantChat, setAllowParticipantChat] = useState(true);
  const [scheduledAt, setScheduledAt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (title.trim().length < 2) {
      setErrorMsg('Please enter a meeting title (at least 2 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await meetingService.createMeeting({
        title: title.trim(),
        description: description.trim(),
        callType,
        privacy,
        maxParticipants: callType === 'one_to_one' ? 2 : Number(maxParticipants),
        waitingRoomEnabled,
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        permissions: {
          allowParticipantScreenShare,
          allowParticipantChat
        }
      });
      onCreated?.(res.data);
      onClose();
    } catch (err) {
      setErrorMsg(err.message || 'Unable to create meeting.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-3xl p-6 text-[#0f0f0f] dark:text-[#f1f1f1] shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-neutral-200 dark:border-neutral-800">
          <div className="flex items-center gap-2.5">
            <Video className="w-5 h-5 text-[#FF0033]" />
            <h2 className="text-lg font-bold">New VidTube Meeting</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-600 dark:text-red-400">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1">
              Meeting Title
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Creator sync, Q&A session, or 1:1 call"
              maxLength={120}
              className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 focus:outline-none focus:border-blue-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                <Users className="w-3.5 h-3.5 inline mr-1" /> Call Type
              </label>
              <select
                value={callType}
                onChange={(e) => setCallType(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              >
                <option value="group">Group Call</option>
                <option value="one_to_one">1:1 Call (Max 2)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                <Lock className="w-3.5 h-3.5 inline mr-1" /> Privacy
              </label>
              <select
                value={privacy}
                onChange={(e) => setPrivacy(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              >
                <option value="authenticated">Any signed-in user with code</option>
                <option value="private">Private (Invite link or lobby approval)</option>
                <option value="invite_only">Strict Invite-Only</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {callType === 'group' && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                  Max Participants
                </label>
                <input
                  type="number"
                  min={2}
                  max={25}
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                />
              </div>
            )}

            <div className={callType === 'one_to_one' ? 'sm:col-span-2' : ''}>
              <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                <Calendar className="w-3.5 h-3.5 inline mr-1" /> Schedule (Optional)
              </label>
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-xs"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-neutral-100 dark:bg-neutral-800/70 space-y-2.5 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-neutral-600 dark:text-neutral-300">
              <Shield className="w-3.5 h-3.5 text-blue-500" />
              <span>Security &amp; Participant Controls</span>
            </div>

            <label className="flex items-center justify-between cursor-pointer">
              <span>Enable waiting room (host admits participants)</span>
              <input
                type="checkbox"
                checked={waitingRoomEnabled}
                onChange={(e) => setWaitingRoomEnabled(e.target.checked)}
                className="accent-[#FF0033]"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer">
              <span>Allow participants to share screen</span>
              <input
                type="checkbox"
                checked={allowParticipantScreenShare}
                onChange={(e) => setAllowParticipantScreenShare(e.target.checked)}
                className="accent-[#FF0033]"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer">
              <span>Allow participants to use in-call chat</span>
              <input
                type="checkbox"
                checked={allowParticipantChat}
                onChange={(e) => setAllowParticipantChat(e.target.checked)}
                className="accent-[#FF0033]"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <Button variant="secondary" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="accent" type="submit" isLoading={submitting}>
              {scheduledAt ? 'Schedule Meeting' : 'Start Meeting Now'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CreateMeetingModal;
