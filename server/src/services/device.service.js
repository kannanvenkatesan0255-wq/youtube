/**
 * Registered Device Service
 * Tracks user download devices, parses user-agent metadata, enforces plan device limits,
 * and revokes active download sessions when a device is removed.
 */
const crypto = require('crypto');
const { RegisteredDevice } = require('../models/RegisteredDevice');
const { DownloadSession } = require('../models/DownloadSession');
const { DOWNLOAD_STATUS } = require('../constants/appConstants');
const { ApiError } = require('../utils/apiError');

/**
 * Derive coarse browser/OS/deviceType strings cleanly from User-Agent
 */
const parseUserAgent = (ua = '') => {
  const s = String(ua || '');
  let browser = 'Browser';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/Chrome\//i.test(s) && !/Chromium/i.test(s)) browser = 'Chrome';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s) && !/Chrome/i.test(s)) browser = 'Safari';
  else if (/axios|node|curl/i.test(s)) browser = 'API Client';

  let os = 'Unknown OS';
  if (/Windows NT/i.test(s)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iOS/i.test(s)) os = 'iOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  let deviceType = 'desktop';
  if (/Mobile|Android|iPhone/i.test(s)) deviceType = 'mobile';
  else if (/iPad|Tablet/i.test(s)) deviceType = 'tablet';

  return { browser, os, deviceType };
};

/**
 * Derive deterministic device identifier when client does not send X-Device-Id
 */
const resolveDeviceKey = ({ explicitDeviceId, userAgent, ipAddress }) => {
  if (explicitDeviceId && String(explicitDeviceId).trim()) {
    return String(explicitDeviceId).trim().slice(0, 128);
  }
  const fingerprint = `${userAgent || 'unknown'}|${ipAddress || 'local'}`;
  return `auto-${crypto.createHash('sha256').update(fingerprint).digest('hex').slice(0, 24)}`;
};

/**
 * Register or verify device against plan maxDevices when enforcement is active
 */
const registerOrVerifyDevice = async ({
  userId,
  plan,
  enforceLimit = true,
  explicitDeviceId,
  deviceName,
  userAgent,
  ipAddress
}) => {
  const deviceKey = resolveDeviceKey({ explicitDeviceId, userAgent, ipAddress });
  const parsed = parseUserAgent(userAgent);
  const label = (deviceName && String(deviceName).trim()) || `${parsed.browser} on ${parsed.os}`;

  const existing = await RegisteredDevice.findOne({ user: userId, deviceKey });
  if (existing && existing.isActive) {
    existing.lastActiveAt = new Date();
    existing.lastIpAddress = ipAddress || existing.lastIpAddress;
    if (deviceName && deviceName.trim()) {
      existing.deviceName = deviceName.trim().slice(0, 80);
    }
    await existing.save();
    return { allowed: true, device: existing.toObject() };
  }

  // Count currently active devices
  const activeCount = await RegisteredDevice.countDocuments({ user: userId, isActive: true });
  if (enforceLimit && activeCount >= plan.maxDevices) {
    return {
      allowed: false,
      activeCount,
      maxDevices: plan.maxDevices,
      deviceKey
    };
  }

  const device = await RegisteredDevice.findOneAndUpdate(
    { user: userId, deviceKey },
    {
      $set: {
        deviceName: label,
        deviceType: parsed.deviceType,
        browser: parsed.browser,
        os: parsed.os,
        lastIpAddress: ipAddress || '',
        isActive: true,
        revokedAt: null,
        lastActiveAt: new Date()
      }
    },
    { upsert: true, new: true }
  );

  return { allowed: true, device: device.toObject() };
};

/**
 * List user's registered devices
 */
const listUserDevices = async (userId) => {
  return RegisteredDevice.find({ user: userId })
    .sort({ isActive: -1, lastActiveAt: -1 })
    .lean();
};

/**
 * Remove / revoke a registered device and invalidate any pending/authorized sessions bound to it
 */
const removeUserDevice = async ({ userId, deviceId }) => {
  const device = await RegisteredDevice.findOne({ _id: deviceId, user: userId });
  if (!device) {
    throw new ApiError(404, 'Registered device not found.');
  }

  device.isActive = false;
  device.revokedAt = new Date();
  await device.save();

  await DownloadSession.updateMany(
    {
      user: userId,
      deviceId: device.deviceKey,
      status: { $in: [DOWNLOAD_STATUS.PENDING, DOWNLOAD_STATUS.AUTHORIZED] }
    },
    {
      $set: {
        status: DOWNLOAD_STATUS.CANCELLED,
        failureReason: 'Device permission revoked by user.'
      }
    }
  );

  return device.toObject();
};

module.exports = {
  parseUserAgent,
  resolveDeviceKey,
  registerOrVerifyDevice,
  listUserDevices,
  removeUserDevice
};
