/**
 * Meeting Participant Model
 * Tracks authenticated users inside a meeting, their server-enforced roles,
 * waiting room status, live media state, and recording consent.
 */
const mongoose = require('mongoose');

const meetingParticipantSchema = new mongoose.Schema(
  {
    meeting: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    role: {
      type: String,
      enum: ['host', 'co_host', 'participant'],
      default: 'participant'
    },
    status: {
      type: String,
      enum: ['waiting', 'joined', 'left', 'kicked', 'rejected'],
      default: 'joined',
      index: true
    },
    socketId: {
      type: String,
      default: ''
    },
    micMuted: { type: Boolean, default: false },
    cameraOff: { type: Boolean, default: false },
    screenSharing: { type: Boolean, default: false },
    handRaised: { type: Boolean, default: false },
    isSpeaking: { type: Boolean, default: false },
    connectionQuality: {
      type: String,
      enum: ['good', 'fair', 'poor'],
      default: 'good'
    },
    hostMutedMic: { type: Boolean, default: false },
    recordingConsent: {
      type: String,
      enum: ['pending', 'accepted', 'declined'],
      default: 'pending'
    },
    joinedAt: {
      type: Date,
      default: Date.now
    },
    leftAt: {
      type: Date,
      default: null
    },
    lastHeartbeatAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

meetingParticipantSchema.index({ meeting: 1, user: 1 }, { unique: true });
meetingParticipantSchema.index({ meeting: 1, status: 1 });

const MeetingParticipant =
  mongoose.models.MeetingParticipant ||
  mongoose.model('MeetingParticipant', meetingParticipantSchema);

module.exports = { MeetingParticipant };
