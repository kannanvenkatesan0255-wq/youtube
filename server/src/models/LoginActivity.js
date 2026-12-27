/**
 * Login Activity Model
 * Records every VidTube authentication attempt (success, failure, OTP challenge, risk signals)
 */
const mongoose = require('mongoose');

const loginActivitySchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    identifierAttempted: {
      type: String,
      default: '',
      trim: true,
      maxlength: 160
    },
    ipAddress: {
      type: String,
      default: 'unknown',
      trim: true,
      index: true
    },
    browserName: {
      type: String,
      default: 'Unknown Browser',
      trim: true
    },
    browserVersion: {
      type: String,
      default: '',
      trim: true
    },
    os: {
      type: String,
      default: 'Unknown OS',
      trim: true
    },
    deviceType: {
      type: String,
      enum: ['Desktop', 'Mobile', 'Tablet'],
      default: 'Desktop'
    },
    deviceModel: {
      type: String,
      default: '',
      trim: true
    },
    deviceFingerprintHash: {
      type: String,
      default: '',
      index: true
    },
    location: {
      city: { type: String, default: 'Unknown' },
      state: { type: String, default: 'Unknown' },
      country: { type: String, default: 'Unknown' },
      latitude: { type: Number, default: null },
      longitude: { type: Number, default: null },
      isApproximate: { type: Boolean, default: true },
      source: { type: String, default: 'unavailable' }
    },
    status: {
      type: String,
      enum: ['success', 'failed', 'otp_required', 'otp_verified', 'otp_failed', 'blocked'],
      required: true,
      index: true
    },
    authMethod: {
      type: String,
      enum: ['password', 'google'],
      required: true
    },
    otpStatus: {
      type: String,
      enum: ['not_required', 'pending', 'verified', 'failed', 'expired'],
      default: 'not_required'
    },
    deviceTrustStatus: {
      type: String,
      enum: ['trusted', 'untrusted', 'newly_trusted', 'revoked', 'expired'],
      default: 'untrusted'
    },
    riskSignals: {
      type: [String],
      default: []
    },
    failureReason: {
      type: String,
      default: ''
    },
    sessionId: {
      type: String,
      default: null
    },
    loginAt: {
      type: Date,
      default: Date.now,
      index: true
    }
  },
  {
    timestamps: true
  }
);

loginActivitySchema.index({ user: 1, loginAt: -1 });
loginActivitySchema.index({ user: 1, status: 1, loginAt: -1 });

const LoginActivity =
  mongoose.models.LoginActivity || mongoose.model('LoginActivity', loginActivitySchema);

module.exports = { LoginActivity };
