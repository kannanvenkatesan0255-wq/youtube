/**
 * User Session Model
 * Tracks active multi-device JWT sessions so individual or remote sessions can be revoked immediately
 */
const mongoose = require('mongoose');

const userSessionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    sessionId: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    refreshTokenHash: {
      type: String,
      default: '',
      select: false
    },
    authMethod: {
      type: String,
      enum: ['password', 'google'],
      default: 'password'
    },
    deviceName: {
      type: String,
      default: 'Unknown Device'
    },
    browserName: {
      type: String,
      default: 'Unknown Browser'
    },
    browserVersion: {
      type: String,
      default: ''
    },
    os: {
      type: String,
      default: 'Unknown OS'
    },
    deviceType: {
      type: String,
      enum: ['Desktop', 'Mobile', 'Tablet'],
      default: 'Desktop'
    },
    deviceModel: {
      type: String,
      default: ''
    },
    fingerprintHash: {
      type: String,
      default: ''
    },
    ipAddress: {
      type: String,
      default: ''
    },
    location: {
      city: { type: String, default: 'Unknown' },
      state: { type: String, default: 'Unknown' },
      country: { type: String, default: 'Unknown' },
      isApproximate: { type: Boolean, default: true }
    },
    lastActiveAt: {
      type: Date,
      default: Date.now
    },
    expiresAt: {
      type: Date,
      required: true
    },
    isRevoked: {
      type: Boolean,
      default: false,
      index: true
    },
    revokedAt: {
      type: Date,
      default: null
    },
    revokedReason: {
      type: String,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

userSessionSchema.index({ user: 1, isRevoked: 1, expiresAt: 1 });
userSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const UserSession =
  mongoose.models.UserSession || mongoose.model('UserSession', userSessionSchema);

module.exports = { UserSession };
