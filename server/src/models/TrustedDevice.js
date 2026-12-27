/**
 * Trusted Device Model
 * Stores hashed long-lived cryptographic device trust tokens with expiry & revocation controls
 */
const mongoose = require('mongoose');

const trustedDeviceSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      select: false
    },
    deviceName: {
      type: String,
      default: 'Unknown Device',
      trim: true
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
    fingerprintHash: {
      type: String,
      required: true,
      index: true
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
    trustedAt: {
      type: Date,
      default: Date.now
    },
    lastActiveAt: {
      type: Date,
      default: Date.now
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true
    },
    isRevoked: {
      type: Boolean,
      default: false,
      index: true
    },
    revokedAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

trustedDeviceSchema.index({ user: 1, isRevoked: 1, expiresAt: 1 });
trustedDeviceSchema.index({ user: 1, fingerprintHash: 1 });

const TrustedDevice =
  mongoose.models.TrustedDevice || mongoose.model('TrustedDevice', trustedDeviceSchema);

module.exports = { TrustedDevice };
