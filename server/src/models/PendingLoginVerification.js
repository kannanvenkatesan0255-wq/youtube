/**
 * Pending Login Verification Model
 * Holds cryptographically hashed OTP challenges before full JWT authentication is granted
 */
const mongoose = require('mongoose');

const pendingLoginVerificationSchema = new mongoose.Schema(
  {
    challengeId: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    authMethod: {
      type: String,
      enum: ['password', 'google'],
      required: true
    },
    selectedChannel: {
      type: String,
      enum: ['email', 'sms', null],
      default: null
    },
    otpHash: {
      type: String,
      default: null,
      select: false
    },
    otpExpiresAt: {
      type: Date,
      default: null
    },
    lastSentAt: {
      type: Date,
      default: null
    },
    sendCount: {
      type: Number,
      default: 0
    },
    attempts: {
      type: Number,
      default: 0
    },
    maxAttempts: {
      type: Number,
      default: 5
    },
    status: {
      type: String,
      enum: ['pending', 'consumed', 'locked', 'expired'],
      default: 'pending',
      index: true
    },
    usedAt: {
      type: Date,
      default: null
    },
    riskSignals: {
      type: [String],
      default: []
    },
    deviceSnapshot: {
      ipAddress: { type: String, default: 'unknown' },
      browserName: { type: String, default: 'Unknown Browser' },
      browserVersion: { type: String, default: '' },
      os: { type: String, default: 'Unknown OS' },
      deviceType: { type: String, enum: ['Desktop', 'Mobile', 'Tablet'], default: 'Desktop' },
      deviceModel: { type: String, default: '' },
      fingerprintHash: { type: String, default: '' },
      location: {
        city: { type: String, default: 'Unknown' },
        state: { type: String, default: 'Unknown' },
        country: { type: String, default: 'Unknown' },
        latitude: { type: Number, default: null },
        longitude: { type: Number, default: null },
        isApproximate: { type: Boolean, default: true },
        source: { type: String, default: 'unavailable' }
      }
    },
    expiresAt: {
      type: Date,
      required: true
    }
  },
  {
    timestamps: true
  }
);

pendingLoginVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
pendingLoginVerificationSchema.index({ user: 1, status: 1 });

const PendingLoginVerification =
  mongoose.models.PendingLoginVerification ||
  mongoose.model('PendingLoginVerification', pendingLoginVerificationSchema);

module.exports = { PendingLoginVerification };
