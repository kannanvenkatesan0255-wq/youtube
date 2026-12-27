/**
 * Meeting Recording Metadata Model
 * Tracks consent-backed private host recordings with strict access & retention controls
 */
const mongoose = require('mongoose');

const meetingRecordingSchema = new mongoose.Schema(
  {
    meeting: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true
    },
    host: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    authorizedUsers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
      }
    ],
    title: {
      type: String,
      required: true,
      trim: true
    },
    storedFileName: {
      type: String,
      required: true
    },
    mimeType: {
      type: String,
      default: 'video/webm'
    },
    sizeBytes: {
      type: Number,
      default: 0
    },
    durationSeconds: {
      type: Number,
      default: 0
    },
    consentCount: {
      type: Number,
      default: 0
    },
    retentionUntil: {
      type: Date,
      required: true
    },
    deletedAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

meetingRecordingSchema.index({ meeting: 1, createdAt: -1 });
meetingRecordingSchema.index({ host: 1, deletedAt: 1 });

const MeetingRecording =
  mongoose.models.MeetingRecording || mongoose.model('MeetingRecording', meetingRecordingSchema);

module.exports = { MeetingRecording };
