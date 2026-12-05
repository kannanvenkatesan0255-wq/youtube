/**
 * Security & Abuse Rate-Limit / Challenge State Model
 * Shared MongoDB store for rate limits, suspicious posting counters, and CAPTCHA state
 * Supports multi-instance deployments without relying on single-process memory
 */
const mongoose = require('mongoose');

const abuseTrackerSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    category: {
      type: String,
      enum: ['rate_limit', 'suspicious_comment'],
      required: true,
      index: true
    },
    count: {
      type: Number,
      default: 0
    },
    suspiciousScore: {
      type: Number,
      default: 0
    },
    captchaRequired: {
      type: Boolean,
      default: false
    },
    lastCaptchaVerifiedAt: {
      type: Date,
      default: null
    },
    windowStart: {
      type: Date,
      default: Date.now
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 }
    }
  },
  {
    timestamps: true
  }
);

const AbuseTracker =
  mongoose.models.AbuseTracker ||
  mongoose.model('AbuseTracker', abuseTrackerSchema);

module.exports = AbuseTracker;
