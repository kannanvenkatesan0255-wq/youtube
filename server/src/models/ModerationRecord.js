/**
 * Moderation Record Model
 * Stores automated safety decisions (profanity, spam, links, rate limits, CAPTCHA)
 * and manual moderator actions with retention metadata
 */
const mongoose = require('mongoose');

const moderationRecordSchema = new mongoose.Schema(
  {
    targetType: {
      type: String,
      enum: ['Comment', 'User', 'Video', 'Short', 'Report'],
      required: true,
      index: true
    },
    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      required: false,
      index: true
    },
    comment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Comment',
      default: null,
      index: true
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    actionType: {
      type: String,
      required: true,
      index: true
    },
    previousStatus: {
      type: String,
      default: ''
    },
    newStatus: {
      type: String,
      default: ''
    },
    reason: {
      type: String,
      default: ''
    },
    source: {
      type: String,
      enum: ['automated', 'manual'],
      required: true,
      index: true
    },
    moderator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    internalNotes: {
      type: String,
      default: ''
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    expiresAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: { createdAt: true, updatedAt: false }
  }
);

moderationRecordSchema.index({ comment: 1, createdAt: -1 });
moderationRecordSchema.index({ source: 1, actionType: 1, createdAt: -1 });

const ModerationRecord =
  mongoose.models.ModerationRecord ||
  mongoose.model('ModerationRecord', moderationRecordSchema);

module.exports = ModerationRecord;
