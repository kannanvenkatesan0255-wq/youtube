/**
 * Download Session Model
 * Tracks authorized download lifecycle, token hashes, idempotency, bytes transferred, and quota rollback state
 */
const mongoose = require('mongoose');
const { DOWNLOAD_STATUS, MEMBERSHIP_TIERS } = require('../constants/appConstants');

const downloadSessionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    video: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Video',
      required: true,
      index: true
    },
    membershipTier: {
      type: String,
      enum: Object.values(MEMBERSHIP_TIERS),
      required: true
    },
    idempotencyKey: {
      type: String,
      default: null
    },
    tokenHash: {
      type: String,
      required: true,
      index: true
    },
    status: {
      type: String,
      enum: Object.values(DOWNLOAD_STATUS),
      default: DOWNLOAD_STATUS.AUTHORIZED,
      index: true
    },
    quality: {
      type: String,
      default: '720p'
    },
    format: {
      type: String,
      default: 'mp4'
    },
    fileName: {
      type: String,
      default: 'video.mp4'
    },
    fileSizeBytes: {
      type: Number,
      default: 0
    },
    downloadedBytes: {
      type: Number,
      default: 0
    },
    quotaCharged: {
      type: Boolean,
      default: false
    },
    quotaRolledBack: {
      type: Boolean,
      default: false
    },
    isDuplicateExempt: {
      type: Boolean,
      default: false
    },
    dailyPeriodKey: {
      type: String,
      required: true
    },
    monthlyPeriodKey: {
      type: String,
      required: true
    },
    deviceId: {
      type: String,
      default: ''
    },
    deviceName: {
      type: String,
      default: 'Web Browser'
    },
    deviceType: {
      type: String,
      default: 'desktop'
    },
    browser: {
      type: String,
      default: 'Unknown'
    },
    os: {
      type: String,
      default: 'Unknown'
    },
    ipAddress: {
      type: String,
      default: ''
    },
    userAgent: {
      type: String,
      default: ''
    },
    retryCount: {
      type: Number,
      default: 0
    },
    failureReason: {
      type: String,
      default: ''
    },
    authorizedAt: {
      type: Date,
      default: Date.now
    },
    startedAt: {
      type: Date,
      default: null
    },
    completedAt: {
      type: Date,
      default: null
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true
    }
  },
  {
    timestamps: true
  }
);

downloadSessionSchema.index({ user: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
downloadSessionSchema.index({ user: 1, status: 1, createdAt: -1 });
downloadSessionSchema.index({ user: 1, video: 1, quality: 1, completedAt: -1 });

const DownloadSession = mongoose.model('DownloadSession', downloadSessionSchema);

module.exports = { DownloadSession };
