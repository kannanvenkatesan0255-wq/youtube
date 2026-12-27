/**
 * Meeting Chat & Attachment Model
 */
const mongoose = require('mongoose');

const meetingMessageSchema = new mongoose.Schema(
  {
    meeting: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    senderName: { type: String, required: true, trim: true },
    senderUsername: { type: String, default: '', trim: true },
    senderAvatar: { type: String, default: '' },
    type: {
      type: String,
      enum: ['text', 'reaction', 'file', 'system'],
      default: 'text'
    },
    content: {
      type: String,
      default: '',
      trim: true,
      maxlength: 2000
    },
    attachment: {
      originalName: { type: String, default: '' },
      storedName: { type: String, default: '' },
      mimeType: { type: String, default: '' },
      sizeBytes: { type: Number, default: 0 }
    }
  },
  {
    timestamps: true
  }
);

meetingMessageSchema.index({ meeting: 1, createdAt: 1 });

const MeetingMessage =
  mongoose.models.MeetingMessage || mongoose.model('MeetingMessage', meetingMessageSchema);

module.exports = { MeetingMessage };
