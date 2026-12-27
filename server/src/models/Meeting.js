/**
 * Meeting Room Model
 * Represents 1:1 and group real-time WebRTC meetings with unpredictable codes,
 * invite tokens, role permissions, lock/waiting-room controls, and lifecycle timestamps.
 */
const mongoose = require('mongoose');

const meetingSchema = new mongoose.Schema(
  {
    meetingCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      index: true
    },
    inviteToken: {
      type: String,
      required: true,
      unique: true,
      select: false
    },
    title: {
      type: String,
      required: [true, 'Meeting title is required'],
      trim: true,
      maxlength: [120, 'Meeting title cannot exceed 120 characters']
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: [1000, 'Description cannot exceed 1000 characters']
    },
    host: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    coHosts: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
      }
    ],
    callType: {
      type: String,
      enum: ['one_to_one', 'group'],
      default: 'group'
    },
    privacy: {
      type: String,
      enum: ['authenticated', 'private', 'invite_only'],
      default: 'authenticated',
      index: true
    },
    invitedUsers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
      }
    ],
    maxParticipants: {
      type: Number,
      default: 12,
      min: 2,
      max: 50
    },
    status: {
      type: String,
      enum: ['scheduled', 'active', 'ended'],
      default: 'active',
      index: true
    },
    scheduledAt: {
      type: Date,
      default: null
    },
    startedAt: {
      type: Date,
      default: Date.now
    },
    endedAt: {
      type: Date,
      default: null
    },
    endedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    endReason: {
      type: String,
      default: ''
    },
    isLocked: {
      type: Boolean,
      default: false
    },
    waitingRoomEnabled: {
      type: Boolean,
      default: false
    },
    permissions: {
      allowParticipantScreenShare: { type: Boolean, default: true },
      allowParticipantChat: { type: Boolean, default: true },
      allowCoHostModeration: { type: Boolean, default: true },
      allowCoHostManageRoles: { type: Boolean, default: false }
    },
    recordingState: {
      isRecording: { type: Boolean, default: false },
      startedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      startedAt: { type: Date, default: null },
      consentRequired: { type: Boolean, default: true }
    },
    lastActivityAt: {
      type: Date,
      default: Date.now,
      index: true
    }
  },
  {
    timestamps: true
  }
);

meetingSchema.index({ host: 1, status: 1, createdAt: -1 });
meetingSchema.index({ status: 1, lastActivityAt: 1 });

const Meeting = mongoose.models.Meeting || mongoose.model('Meeting', meetingSchema);

module.exports = { Meeting };
