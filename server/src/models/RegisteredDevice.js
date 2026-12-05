/**
 * Registered Device Model
 * Tracks registered user download devices and allows revoking active download permissions
 */
const mongoose = require('mongoose');

const registeredDeviceSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    deviceKey: {
      type: String,
      required: true,
      trim: true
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
    lastIpAddress: {
      type: String,
      default: ''
    },
    isActive: {
      type: Boolean,
      default: true
    },
    revokedAt: {
      type: Date,
      default: null
    },
    lastActiveAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

registeredDeviceSchema.index({ user: 1, deviceKey: 1 }, { unique: true });
registeredDeviceSchema.index({ user: 1, isActive: 1 });

const RegisteredDevice = mongoose.model('RegisteredDevice', registeredDeviceSchema);

module.exports = { RegisteredDevice };
