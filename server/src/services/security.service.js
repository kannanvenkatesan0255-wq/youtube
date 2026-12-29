/**
 * Account Security, Risk Detection, OTP Verification, Trusted Devices & Session Service
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { config } = require('../config/env');
const { ApiError } = require('../utils/apiError');
const { generateAccessToken, generateRefreshToken } = require('../utils/token');
const { extractClientIp, resolveApproximateLocation, isPrivateOrLocalIp } = require('./geo.service');
const { sendLoginOtpEmail } = require('./email.service');
const { sendOtpSms, maskPhoneNumber, getSmsProviderStatus } = require('./sms.service');
const { LoginActivity } = require('../models/LoginActivity');
const { TrustedDevice } = require('../models/TrustedDevice');
const { PendingLoginVerification } = require('../models/PendingLoginVerification');
const { UserSession } = require('../models/UserSession');

const TRUST_COOKIE_NAME = 'vidtube_device_trust';

const hashValue = (secret, raw) =>
  crypto.createHmac('sha256', secret).update(String(raw)).digest('hex');

const maskEmail = (email = '') => {
  const [local, domain] = String(email || '').split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
};

/**
 * Parse browser, version, OS, device type & device model cleanly from User-Agent
 */
const parseUserAgent = (uaRaw = '') => {
  const ua = String(uaRaw || '');

  let browserName = 'Unknown Browser';
  let browserVersion = '';

  const extractVer = (regex) => {
    const m = ua.match(regex);
    return m && m[1] ? m[1].split('.').slice(0, 2).join('.') : '';
  };

  if (/EdgA?\/|Edge\//i.test(ua)) {
    browserName = 'Edge';
    browserVersion = extractVer(/(?:EdgA?|Edge)\/([\d.]+)/i);
  } else if (/OPR\/|Opera/i.test(ua)) {
    browserName = 'Opera';
    browserVersion = extractVer(/(?:OPR|Opera)\/([\d.]+)/i);
  } else if (/SamsungBrowser\//i.test(ua)) {
    browserName = 'Samsung Internet';
    browserVersion = extractVer(/SamsungBrowser\/([\d.]+)/i);
  } else if (/Brave\//i.test(ua)) {
    browserName = 'Brave';
    browserVersion = extractVer(/Brave\/([\d.]+)/i);
  } else if (/Firefox\/|FxiOS\//i.test(ua)) {
    browserName = 'Firefox';
    browserVersion = extractVer(/(?:Firefox|FxiOS)\/([\d.]+)/i);
  } else if (/CriOS\//i.test(ua)) {
    browserName = 'Chrome';
    browserVersion = extractVer(/CriOS\/([\d.]+)/i);
  } else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) {
    browserName = 'Chrome';
    browserVersion = extractVer(/Chrome\/([\d.]+)/i);
  } else if (/Safari\//i.test(ua) && !/Chrome|Chromium/i.test(ua)) {
    browserName = 'Safari';
    browserVersion = extractVer(/Version\/([\d.]+)/i) || extractVer(/Safari\/([\d.]+)/i);
  } else if (/axios|node-fetch|node\/|curl/i.test(ua)) {
    browserName = 'API Client';
    browserVersion = extractVer(/(?:axios|curl)\/([\d.]+)/i);
  }

  let os = 'Unknown OS';
  if (/Windows NT 10\.0/i.test(ua)) os = 'Windows';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let deviceType = 'Desktop';
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    deviceType = 'Tablet';
  } else if (/Mobile|iPhone|iPod|Android/i.test(ua)) {
    deviceType = 'Mobile';
  }

  let deviceModel = '';
  if (/iPhone/i.test(ua)) deviceModel = 'iPhone';
  else if (/iPad/i.test(ua)) deviceModel = 'iPad';
  else if (/Pixel\s+[\w\s-]+/i.test(ua)) {
    deviceModel = (ua.match(/(Pixel\s+[\w]+)/i) || [])[1] || 'Pixel';
  } else if (/SM-[A-Z0-9]+/i.test(ua)) {
    deviceModel = (ua.match(/(SM-[A-Z0-9]+)/i) || [])[1] || '';
  } else if (/Macintosh/i.test(ua)) {
    deviceModel = 'Mac';
  } else if (/Windows/i.test(ua)) {
    deviceModel = 'Windows PC';
  }

  return {
    browserName,
    browserVersion,
    os,
    deviceType,
    deviceModel,
    deviceName: deviceModel ? `${browserName} on ${deviceModel}` : `${browserName} on ${os}`
  };
};

/**
 * Derive normalized device context and fingerprint hash from incoming Express request
 */
const buildDeviceContext = async (req) => {
  const ipAddress = extractClientIp(req);
  const ua = req?.headers?.['user-agent'] || '';
  const parsed = parseUserAgent(ua);
  // Client hint header is strictly combined with UA metadata — never bypasses checks on its own
  const clientDeviceHint = String(req?.headers?.['x-device-id'] || '')
    .trim()
    .slice(0, 128);

  const fingerprintSeed = [
    parsed.browserName,
    parsed.os,
    parsed.deviceType,
    parsed.deviceModel,
    clientDeviceHint
  ].join('|');

  const fingerprintHash = crypto
    .createHash('sha256')
    .update(fingerprintSeed)
    .digest('hex');

  const location = await resolveApproximateLocation(ipAddress);

  return {
    ipAddress,
    userAgent: ua,
    ...parsed,
    fingerprintHash,
    location
  };
};

const isMeaningfulLocation = (loc) => {
  if (!loc) return false;
  const city = String(loc.city || '').toLowerCase();
  return city !== '' && city !== 'unknown';
};

/**
 * Evaluate whether this login attempt requires additional OTP verification.
 * Evaluates both password and Google Sign-In uniformly.
 */
const evaluateLoginRisk = async ({ user, deviceContext, req }) => {
  const trustCookieRaw = req?.cookies?.[TRUST_COOKIE_NAME] || '';
  const now = new Date();
  const riskSignals = [];
  let deviceTrustStatus = 'untrusted';
  let matchedTrustedDevice = null;

  if (trustCookieRaw) {
    const tokenHash = hashValue(config.security.deviceTrustSecret, trustCookieRaw);
    const cookieDevice = await TrustedDevice.findOne({
      user: user._id,
      tokenHash
    }).select('+tokenHash');

    if (!cookieDevice) {
      riskSignals.push('unrecognized_trust_token');
    } else if (cookieDevice.isRevoked) {
      riskSignals.push('revoked_device_trust');
      deviceTrustStatus = 'revoked';
    } else if (cookieDevice.expiresAt <= now) {
      riskSignals.push('expired_device_trust');
      deviceTrustStatus = 'expired';
    } else {
      // Cryptographic trust token is active; still verify browser/OS/device + city/state continuity
      const browserMismatch = cookieDevice.browserName !== deviceContext.browserName;
      const osMismatch = cookieDevice.os !== deviceContext.os;
      const deviceTypeMismatch = cookieDevice.deviceType !== deviceContext.deviceType;
      const fpMismatch = cookieDevice.fingerprintHash !== deviceContext.fingerprintHash;

      const prevCity = cookieDevice.location?.city;
      const prevState = cookieDevice.location?.state;
      const curCity = deviceContext.location?.city;
      const curState = deviceContext.location?.state;

      const cityChanged =
        isMeaningfulLocation(cookieDevice.location) &&
        isMeaningfulLocation(deviceContext.location) &&
        prevCity !== curCity;
      const stateChanged =
        prevState &&
        curState &&
        prevState !== 'Unknown' &&
        curState !== 'Unknown' &&
        prevState !== curState;

      if (browserMismatch) riskSignals.push('new_browser');
      if (osMismatch || deviceTypeMismatch) riskSignals.push('new_device');
      if (fpMismatch) riskSignals.push('unrecognized_device_fingerprint');
      if (cityChanged) riskSignals.push('different_city');
      if (stateChanged) riskSignals.push('different_state');

      if (riskSignals.length === 0) {
        matchedTrustedDevice = cookieDevice;
        deviceTrustStatus = 'trusted';
        cookieDevice.lastActiveAt = now;
        cookieDevice.ipAddress = deviceContext.ipAddress;
        await cookieDevice.save();
        return {
          requiresOtp: false,
          riskSignals: [],
          deviceTrustStatus: 'trusted',
          matchedTrustedDevice
        };
      }
    }
  }

  // Fallback inspection against active trusted devices & known login history
  const [activeTrustedDevices, anyTrustedDevices, priorSuccessLogins] = await Promise.all([
    TrustedDevice.find({ user: user._id, isRevoked: false, expiresAt: { $gt: now } }).lean(),
    TrustedDevice.find({ user: user._id }).lean(),
    LoginActivity.find({
      user: user._id,
      status: { $in: ['success', 'otp_verified'] }
    })
      .sort({ loginAt: -1 })
      .limit(25)
      .lean()
  ]);

  // If user has never logged in before & has zero trusted devices (e.g., seeded DB account),
  // establish initial baseline cleanly unless prior trust was explicitly revoked/expired.
  if (
    priorSuccessLogins.length === 0 &&
    anyTrustedDevices.length === 0 &&
    riskSignals.length === 0
  ) {
    return {
      requiresOtp: false,
      riskSignals: [],
      deviceTrustStatus: 'newly_trusted',
      establishBaseline: true,
      matchedTrustedDevice: null
    };
  }

  // User previously had trusted devices, and all were revoked/expired -> strictly require OTP
  if (anyTrustedDevices.length > 0 && activeTrustedDevices.length === 0) {
    const hasRevoked = anyTrustedDevices.some((d) => d.isRevoked);
    const hasExpired = anyTrustedDevices.some((d) => d.expiresAt <= now);
    if (hasRevoked && !riskSignals.includes('revoked_device_trust')) {
      riskSignals.push('revoked_device_trust');
      deviceTrustStatus = 'revoked';
    } else if (hasExpired && !riskSignals.includes('expired_device_trust')) {
      riskSignals.push('expired_device_trust');
      deviceTrustStatus = 'expired';
    } else {
      riskSignals.push('no_active_trusted_device');
    }
  }

  const knownBrowsers = new Set([
    ...activeTrustedDevices.map((d) => d.browserName),
    ...priorSuccessLogins.map((l) => l.browserName)
  ]);
  const knownDeviceSignatures = new Set([
    ...activeTrustedDevices.map((d) => `${d.deviceType}|${d.os}`),
    ...priorSuccessLogins.map((l) => `${l.deviceType}|${l.os}`)
  ]);
  const knownFingerprints = new Set(activeTrustedDevices.map((d) => d.fingerprintHash));
  const knownIps = new Set([
    ...activeTrustedDevices.map((d) => d.ipAddress),
    ...priorSuccessLogins.map((l) => l.ipAddress)
  ]);
  const knownCities = new Set(
    [
      ...activeTrustedDevices.map((d) => d.location?.city),
      ...priorSuccessLogins.map((l) => l.location?.city)
    ].filter((c) => c && c !== 'Unknown')
  );
  const knownStates = new Set(
    [
      ...activeTrustedDevices.map((d) => d.location?.state),
      ...priorSuccessLogins.map((l) => l.location?.state)
    ].filter((s) => s && s !== 'Unknown')
  );

  if (!knownBrowsers.has(deviceContext.browserName) && !riskSignals.includes('new_browser')) {
    riskSignals.push('new_browser');
  }

  const curDevSig = `${deviceContext.deviceType}|${deviceContext.os}`;
  if (!knownDeviceSignatures.has(curDevSig) && !riskSignals.includes('new_device')) {
    riskSignals.push('new_device');
  }

  if (
    activeTrustedDevices.length > 0 &&
    !knownFingerprints.has(deviceContext.fingerprintHash) &&
    !riskSignals.includes('unrecognized_device_fingerprint')
  ) {
    riskSignals.push('unrecognized_device_fingerprint');
  }

  if (
    knownCities.size > 0 &&
    isMeaningfulLocation(deviceContext.location) &&
    !knownCities.has(deviceContext.location.city) &&
    !riskSignals.includes('different_city')
  ) {
    riskSignals.push('different_city');
  }

  if (
    knownStates.size > 0 &&
    deviceContext.location?.state &&
    deviceContext.location.state !== 'Unknown' &&
    !knownStates.has(deviceContext.location.state) &&
    !riskSignals.includes('different_state')
  ) {
    riskSignals.push('different_state');
  }

  if (deviceContext.ipAddress && !knownIps.has(deviceContext.ipAddress)) {
    riskSignals.push('new_public_ip');
  }

  // Exact same active trusted device fingerprint + same known IP + no mismatches -> trusted
  if (
    riskSignals.length === 0 &&
    activeTrustedDevices.some((d) => d.fingerprintHash === deviceContext.fingerprintHash)
  ) {
    return {
      requiresOtp: false,
      riskSignals: [],
      deviceTrustStatus: 'trusted',
      matchedTrustedDevice: activeTrustedDevices.find(
        (d) => d.fingerprintHash === deviceContext.fingerprintHash
      )
    };
  }

  // Any risk signal or missing trust forces OTP verification
  if (riskSignals.length === 0) {
    riskSignals.push('unrecognized_device_fingerprint');
  }

  return {
    requiresOtp: true,
    riskSignals,
    deviceTrustStatus,
    matchedTrustedDevice: null
  };
};

/**
 * Record a LoginActivity document safely
 */
const recordLoginActivity = async ({
  userId = null,
  identifierAttempted = '',
  deviceContext,
  status,
  authMethod,
  otpStatus = 'not_required',
  deviceTrustStatus = 'untrusted',
  riskSignals = [],
  failureReason = '',
  sessionId = null
}) => {
  return LoginActivity.create({
    user: userId || null,
    identifierAttempted: String(identifierAttempted || '').slice(0, 160),
    ipAddress: deviceContext?.ipAddress || 'unknown',
    browserName: deviceContext?.browserName || 'Unknown Browser',
    browserVersion: deviceContext?.browserVersion || '',
    os: deviceContext?.os || 'Unknown OS',
    deviceType: deviceContext?.deviceType || 'Desktop',
    deviceModel: deviceContext?.deviceModel || '',
    deviceFingerprintHash: deviceContext?.fingerprintHash || '',
    location: {
      city: deviceContext?.location?.city || 'Unknown',
      state: deviceContext?.location?.state || 'Unknown',
      country: deviceContext?.location?.country || 'Unknown',
      latitude: deviceContext?.location?.latitude ?? null,
      longitude: deviceContext?.location?.longitude ?? null,
      isApproximate: true,
      source: deviceContext?.location?.source || 'unavailable'
    },
    status,
    authMethod,
    otpStatus,
    deviceTrustStatus,
    riskSignals,
    failureReason,
    sessionId,
    loginAt: new Date()
  });
};

/**
 * Create TrustedDevice record & set HttpOnly trust cookie
 */
const issueTrustedDevice = async ({ res, userId, deviceContext }) => {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashValue(config.security.deviceTrustSecret, rawToken);
  const ttlMs = config.security.trustedDeviceTtlDays * 24 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs);

  const trustedDevice = await TrustedDevice.create({
    user: userId,
    tokenHash,
    deviceName: deviceContext.deviceName || `${deviceContext.browserName} on ${deviceContext.os}`,
    browserName: deviceContext.browserName,
    browserVersion: deviceContext.browserVersion,
    os: deviceContext.os,
    deviceType: deviceContext.deviceType,
    deviceModel: deviceContext.deviceModel || '',
    fingerprintHash: deviceContext.fingerprintHash,
    ipAddress: deviceContext.ipAddress,
    location: {
      city: deviceContext.location?.city || 'Unknown',
      state: deviceContext.location?.state || 'Unknown',
      country: deviceContext.location?.country || 'Unknown',
      isApproximate: true
    },
    trustedAt: new Date(),
    lastActiveAt: new Date(),
    expiresAt
  });

  if (res && typeof res.cookie === 'function') {
    res.cookie(TRUST_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: config.isProduction ? 'none' : 'lax',
      path: '/api/auth',
      maxAge: ttlMs
    });
  }

  return trustedDevice;
};

/**
 * Create a trackable UserSession and mint sid-scoped access & refresh JWTs
 */
const createUserSessionAndTokens = async ({
  user,
  authMethod = 'password',
  deviceContext
}) => {
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const accessToken = generateAccessToken(user, sessionId);
  const refreshToken = generateRefreshToken(user, sessionId);
  const refreshTokenHash = hashValue(config.jwtRefreshSecret, refreshToken);

  const session = await UserSession.create({
    user: user._id,
    sessionId,
    refreshTokenHash,
    authMethod,
    deviceName: deviceContext?.deviceName || 'Unknown Device',
    browserName: deviceContext?.browserName || 'Unknown Browser',
    browserVersion: deviceContext?.browserVersion || '',
    os: deviceContext?.os || 'Unknown OS',
    deviceType: deviceContext?.deviceType || 'Desktop',
    deviceModel: deviceContext?.deviceModel || '',
    fingerprintHash: deviceContext?.fingerprintHash || '',
    ipAddress: deviceContext?.ipAddress || 'unknown',
    location: {
      city: deviceContext?.location?.city || 'Unknown',
      state: deviceContext?.location?.state || 'Unknown',
      country: deviceContext?.location?.country || 'Unknown',
      isApproximate: true
    },
    lastActiveAt: new Date(),
    expiresAt
  });

  user.refreshToken = refreshToken;
  await user.save({ validateBeforeSave: false });

  return { session, sessionId, accessToken, refreshToken };
};

/**
 * Available masked OTP contact methods for a user
 */
const getAvailableOtpMethods = (user) => {
  const smsStatus = getSmsProviderStatus();
  const methods = [];

  if (user?.email) {
    methods.push({
      channel: 'email',
      label: 'Email',
      destination: maskEmail(user.email),
      available: true,
      deliveryConfigured: true
    });
  }

  if (user?.phoneNumber && user?.isPhoneVerified) {
    methods.push({
      channel: 'sms',
      label: 'Mobile SMS',
      destination: maskPhoneNumber(user.phoneNumber),
      available: smsStatus.isConfigured,
      deliveryConfigured: smsStatus.isConfigured,
      configurationNote: smsStatus.isConfigured
        ? null
        : 'SMS delivery requires administrator Twilio configuration'
    });
  }

  return methods;
};

/**
 * Initialize a pending OTP challenge and automatically dispatch OTP on preferred/available method
 */
const createOtpChallenge = async ({
  user,
  authMethod,
  deviceContext,
  riskSignals = [],
  preferredChannel = null,
  autoSend = true
}) => {
  const challengeId = crypto.randomUUID();
  const challengeExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

  const challenge = await PendingLoginVerification.create({
    challengeId,
    user: user._id,
    authMethod,
    maxAttempts: config.security.otpMaxAttempts,
    riskSignals,
    deviceSnapshot: {
      ipAddress: deviceContext.ipAddress,
      browserName: deviceContext.browserName,
      browserVersion: deviceContext.browserVersion,
      os: deviceContext.os,
      deviceType: deviceContext.deviceType,
      deviceModel: deviceContext.deviceModel || '',
      fingerprintHash: deviceContext.fingerprintHash,
      location: deviceContext.location
    },
    expiresAt: challengeExpiresAt
  });

  const pendingToken = jwt.sign(
    {
      tokenType: 'pending_otp',
      challengeId,
      id: user._id
    },
    config.jwtSecret,
    { expiresIn: '15m' }
  );

  const availableMethods = getAvailableOtpMethods(user);
  let chosenChannel = preferredChannel || user.preferredOtpChannel || 'email';
  const chosenMeta = availableMethods.find((m) => m.channel === chosenChannel && m.available);
  if (!chosenMeta) {
    chosenChannel = availableMethods.find((m) => m.available)?.channel || 'email';
  }

  let dispatchInfo = null;
  if (autoSend) {
    dispatchInfo = await dispatchOtpForChallenge({
      challenge,
      user,
      channel: chosenChannel
    });
  }

  return {
    requiresOtp: true,
    pendingToken,
    challengeId,
    authMethod,
    riskSignals,
    availableMethods,
    selectedChannel: chosenChannel,
    maskedDestination: dispatchInfo?.maskedDestination || maskEmail(user.email),
    otpExpiresInSeconds: config.security.otpExpiryMinutes * 60,
    resendCooldownSeconds: config.security.otpResendCooldownSeconds,
    approximateLocation: {
      city: deviceContext.location?.city || 'Unknown',
      state: deviceContext.location?.state || 'Unknown',
      country: deviceContext.location?.country || 'Unknown',
      isApproximate: true
    }
  };
};

const verifyPendingToken = (pendingToken) => {
  if (!pendingToken || typeof pendingToken !== 'string') {
    throw new ApiError(401, 'Verification session token is required.');
  }
  let decoded;
  try {
    decoded = jwt.verify(pendingToken, config.jwtSecret);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new ApiError(401, 'Verification session has expired. Please sign in again.');
    }
    throw new ApiError(401, 'Invalid verification session token.');
  }
  if (decoded.tokenType !== 'pending_otp' || !decoded.challengeId || !decoded.id) {
    throw new ApiError(401, 'Invalid pending OTP challenge token.');
  }
  return decoded;
};

/**
 * Generate CSPRNG OTP, enforce resend cooldown & rate caps, store HMAC hash, and deliver
 */
const dispatchOtpForChallenge = async ({ challenge, user, channel = 'email', isResend = false }) => {
  const now = new Date();

  if (challenge.status !== 'pending' || challenge.expiresAt <= now) {
    throw new ApiError(400, 'Verification session is no longer active. Please sign in again.');
  }

  if ((isResend || challenge.selectedChannel === channel) && challenge.lastSentAt) {
    const elapsedSec = (now.getTime() - new Date(challenge.lastSentAt).getTime()) / 1000;
    if (elapsedSec < config.security.otpResendCooldownSeconds) {
      const waitSec = Math.ceil(config.security.otpResendCooldownSeconds - elapsedSec);
      const err = new ApiError(429, `Please wait ${waitSec} seconds before requesting another OTP.`);
      err.retryAfterSeconds = waitSec;
      throw err;
    }
  }

  if (challenge.sendCount >= config.security.otpMaxRequestsPerWindow) {
    throw new ApiError(429, 'Maximum OTP requests exceeded for this login session. Please sign in again.');
  }

  // Validate selected contact method belongs to this user
  let destination = '';
  let maskedDestination = '';
  if (channel === 'sms') {
    if (!user.phoneNumber || !user.isPhoneVerified) {
      throw new ApiError(400, 'Verified mobile number is not configured for this account.');
    }
    destination = user.phoneNumber;
    maskedDestination = maskPhoneNumber(user.phoneNumber);
  } else {
    channel = 'email';
    destination = user.email;
    maskedDestination = maskEmail(user.email);
  }

  // CSPRNG 6-digit OTP
  const otp = String(crypto.randomInt(100000, 1000000));
  const otpHash = hashValue(config.security.otpSecret, `${challenge.challengeId}:${otp}`);
  const otpExpiresAt = new Date(now.getTime() + config.security.otpExpiryMinutes * 60 * 1000);

  const contextInfo = {
    ipAddress: challenge.deviceSnapshot?.ipAddress || 'Unknown',
    deviceLabel: `${challenge.deviceSnapshot?.browserName || 'Browser'} on ${challenge.deviceSnapshot?.os || 'Unknown OS'}`,
    locationLabel: [
      challenge.deviceSnapshot?.location?.city,
      challenge.deviceSnapshot?.location?.state,
      challenge.deviceSnapshot?.location?.country
    ]
      .filter((v) => v && v !== 'Unknown')
      .join(', ') || 'Approximate location unavailable',
    reasonLabel: (challenge.riskSignals || []).join(', ') || 'New device or location'
  };

  if (channel === 'sms') {
    await sendOtpSms({
      to: destination,
      otp,
      expiresInMinutes: config.security.otpExpiryMinutes,
      context: contextInfo
    });
  } else {
    await sendLoginOtpEmail({
      to: destination,
      name: user.name,
      otp,
      expiresInMinutes: config.security.otpExpiryMinutes,
      context: contextInfo
    });
  }

  // Persist OTP metadata only after delivery succeeds so failed SMTP attempts don't trigger a false resend cooldown
  challenge.selectedChannel = channel;
  challenge.otpHash = otpHash;
  challenge.otpExpiresAt = otpExpiresAt;
  challenge.lastSentAt = now;
  challenge.sendCount += 1;
  challenge.attempts = 0; // Fresh code resets wrong-attempt count for the new OTP
  await challenge.save();

  return {
    channel,
    maskedDestination,
    expiresInSeconds: config.security.otpExpiryMinutes * 60,
    resendCooldownSeconds: config.security.otpResendCooldownSeconds
  };
};

/**
 * Verify submitted OTP cleanly with timing-safe comparison, brute-force lock, and replay protection
 */
const verifyOtpForChallenge = async ({ pendingToken, otp, userLoader }) => {
  const decoded = verifyPendingToken(pendingToken);
  const cleanOtp = String(otp || '').trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new ApiError(400, 'Please enter a valid 6-digit verification code.');
  }

  const challenge = await PendingLoginVerification.findOne({
    challengeId: decoded.challengeId,
    user: decoded.id
  }).select('+otpHash');

  if (!challenge) {
    throw new ApiError(401, 'Verification challenge not found or expired.');
  }

  const user = await userLoader(decoded.id);
  if (!user || user.accountStatus !== 'active') {
    throw new ApiError(403, 'Account is unavailable or suspended.');
  }

  const snapshotContext = {
    ipAddress: challenge.deviceSnapshot?.ipAddress || 'unknown',
    browserName: challenge.deviceSnapshot?.browserName || 'Unknown Browser',
    browserVersion: challenge.deviceSnapshot?.browserVersion || '',
    os: challenge.deviceSnapshot?.os || 'Unknown OS',
    deviceType: challenge.deviceSnapshot?.deviceType || 'Desktop',
    deviceModel: challenge.deviceSnapshot?.deviceModel || '',
    fingerprintHash: challenge.deviceSnapshot?.fingerprintHash || '',
    location: challenge.deviceSnapshot?.location || {}
  };

  if (challenge.status === 'consumed') {
    await recordLoginActivity({
      userId: user._id,
      identifierAttempted: user.email,
      deviceContext: snapshotContext,
      status: 'otp_failed',
      authMethod: challenge.authMethod,
      otpStatus: 'failed',
      deviceTrustStatus: 'untrusted',
      riskSignals: challenge.riskSignals,
      failureReason: 'OTP replay attempted'
    });
    throw new ApiError(400, 'This verification code has already been used. Please sign in again.');
  }

  if (challenge.status === 'locked') {
    throw new ApiError(429, 'Too many failed verification attempts. Please sign in again.');
  }

  const now = new Date();
  if (challenge.expiresAt <= now || !challenge.otpHash || !challenge.otpExpiresAt || challenge.otpExpiresAt <= now) {
    challenge.status = 'expired';
    await challenge.save();
    await recordLoginActivity({
      userId: user._id,
      identifierAttempted: user.email,
      deviceContext: snapshotContext,
      status: 'otp_failed',
      authMethod: challenge.authMethod,
      otpStatus: 'expired',
      deviceTrustStatus: 'untrusted',
      riskSignals: challenge.riskSignals,
      failureReason: 'OTP expired'
    });
    throw new ApiError(400, 'Verification code has expired. Please request a new code or sign in again.');
  }

  const candidateHash = hashValue(config.security.otpSecret, `${challenge.challengeId}:${cleanOtp}`);
  const expectedBuf = Buffer.from(challenge.otpHash, 'hex');
  const candidateBuf = Buffer.from(candidateHash, 'hex');
  const isMatch =
    expectedBuf.length === candidateBuf.length &&
    crypto.timingSafeEqual(expectedBuf, candidateBuf);

  if (!isMatch) {
    challenge.attempts += 1;
    if (challenge.attempts >= challenge.maxAttempts) {
      challenge.status = 'locked';
    }
    await challenge.save();

    await recordLoginActivity({
      userId: user._id,
      identifierAttempted: user.email,
      deviceContext: snapshotContext,
      status: 'otp_failed',
      authMethod: challenge.authMethod,
      otpStatus: 'failed',
      deviceTrustStatus: 'untrusted',
      riskSignals: challenge.riskSignals,
      failureReason:
        challenge.status === 'locked' ? 'Maximum OTP attempts exceeded' : 'Invalid OTP code'
    });

    if (challenge.status === 'locked') {
      throw new ApiError(429, 'Too many invalid verification attempts. Please sign in again.');
    }
    const remaining = Math.max(0, challenge.maxAttempts - challenge.attempts);
    throw new ApiError(400, `Invalid verification code. ${remaining} attempt(s) remaining.`);
  }

  // Atomic single-use consumption prevents concurrent replay attacks
  const consumed = await PendingLoginVerification.findOneAndUpdate(
    {
      _id: challenge._id,
      status: 'pending',
      otpHash: challenge.otpHash
    },
    {
      $set: {
        status: 'consumed',
        usedAt: new Date()
      }
    },
    { new: true }
  );

  if (!consumed) {
    throw new ApiError(400, 'This verification code has already been used.');
  }

  return {
    user,
    challenge: consumed,
    snapshotContext
  };
};

module.exports = {
  TRUST_COOKIE_NAME,
  hashValue,
  maskEmail,
  parseUserAgent,
  buildDeviceContext,
  evaluateLoginRisk,
  recordLoginActivity,
  issueTrustedDevice,
  createUserSessionAndTokens,
  getAvailableOtpMethods,
  createOtpChallenge,
  verifyPendingToken,
  dispatchOtpForChallenge,
  verifyOtpForChallenge
};
