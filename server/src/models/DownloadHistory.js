/**
 * Download History Model
 * Complete persistent audit log of download attempts, snapshots, and outcomes
 * Note: Removing an entry from user Downloads sets hiddenByUser=true while preserving admin audit records.
 */
const mongoose = require('mongoose');
const { DOWNLOAD_STATUS, MEMBERSHIP_TIERS } = require('../constants/appConstants');

const downloadHistorySchema = new mongoose.Schema(
  {
    session: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DownloadSession',
      required: true,
      unique: true
    },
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
    videoTitleSnapshot: {
      type: String,
      default: 'Untitled Video'
    },
    videoThumbnailSnapshot: {
      type: String,
      default: ''
    },
    channelNameSnapshot: {
      type: String,
      default: ''
    },
    membershipTier: {
      type: String,
      enum: Object.values(MEMBERSHIP_TIERS),
      required: true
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
    fileSizeBytes: {
      type: Number,
      default: 0
    },
    downloadedBytes: {
      type: Number,
      default: 0
    },
    quotaConsumed: {
      type: Boolean,
      default: true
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
    failureReason: {
      type: String,
      default: ''
    },
    hiddenByUser: {
      type: Boolean,
      default: false
    },
    downloadedAt: {
      type: Date,
      default: Date.now,
      index: true
    },
    completedAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

downloadHistorySchema.index({ user: 1, hiddenByUser: 1, downloadedAt: -1 });
downloadHistorySchema.index({ status: 1, downloadedAt: -1 });

const DownloadHistory = mongoose.model('DownloadHistory', downloadHistorySchema);

module.exports = { DownloadHistory };
