/**
 * Platform Setting Model
 * VidTube Platform Architecture - Phase 9 Content Moderation & Platform Security
 */
const mongoose = require('mongoose');

const platformSettingSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'platform_config',
      index: true
    },
    maxVideoUploadSizeMb: {
      type: Number,
      default: 500,
      min: 10,
      max: 5000
    },
    maxShortDurationSeconds: {
      type: Number,
      default: 60,
      min: 5,
      max: 120
    },
    allowedVideoFormats: {
      type: [String],
      default: ['mp4', 'webm', 'mov', 'mkv']
    },
    allowedImageFormats: {
      type: [String],
      default: ['jpg', 'jpeg', 'png', 'webp', 'gif']
    },
    registrationEnabled: {
      type: Boolean,
      default: true
    },
    maintenanceMode: {
      type: Boolean,
      default: false
    },
    reportingEnabled: {
      type: Boolean,
      default: true
    },
    requireEmailVerification: {
      type: Boolean,
      default: false
    },
    commentEditLimitMinutes: {
      type: Number,
      default: 15,
      min: 1,
      max: 1440
    },
    commentDeleteLimitMinutes: {
      type: Number,
      default: 15,
      min: 1,
      max: 43200
    },
    profanityWordList: {
      type: [String],
      default: []
    },
    blockedDomains: {
      type: [String],
      default: []
    },
    spamAutoBlockThreshold: {
      type: Number,
      default: 70,
      min: 20,
      max: 100
    },
    captchaSuspiciousThreshold: {
      type: Number,
      default: 3,
      min: 1,
      max: 20
    },
    platformTimezone: {
      type: String,
      default: 'UTC'
    },
    duplicateDownloadWindowHours: {
      type: Number,
      default: 24,
      min: 0,
      max: 720
    },
    downloadSessionExpiryMinutes: {
      type: Number,
      default: 30,
      min: 5,
      max: 240
    },
    downloadUrlTtlSeconds: {
      type: Number,
      default: 300,
      min: 60,
      max: 3600
    },
    concurrentDownloadEnforcement: {
      type: Boolean,
      default: true
    },
    deviceLimitEnforcement: {
      type: Boolean,
      default: true
    },
    downloadsGloballyEnabled: {
      type: Boolean,
      default: true
    },
    requirePlanConfirmationBeforePurchase: {
      type: Boolean,
      default: true
    },
    adSystemEnabled: {
      type: Boolean,
      default: false
    },
    invoiceBusinessDetails: {
      companyName: { type: String, default: 'VidTube' },
      supportEmail: { type: String, default: '' },
      supportPhone: { type: String, default: '' },
      businessAddress: { type: String, default: '' },
      taxLabel: { type: String, default: '' },
      taxId: { type: String, default: '' },
      taxRatePercent: { type: Number, default: 0, min: 0, max: 50 },
      invoicePrefix: { type: String, default: 'VT-INV' }
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true }
  }
);

const PlatformSetting = mongoose.models.PlatformSetting || mongoose.model('PlatformSetting', platformSettingSchema);
module.exports = PlatformSetting;
