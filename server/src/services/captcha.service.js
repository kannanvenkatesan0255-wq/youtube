/**
 * CAPTCHA Challenge & Verification Service
 * Supports Cloudflare Turnstile and Google reCAPTCHA with shared MongoDB state
 * Never fakes CAPTCHA verification when backend secret keys are absent.
 */
const AbuseTracker = require('../models/AbuseTracker');
const ModerationRecord = require('../models/ModerationRecord');
const PlatformSetting = require('../models/PlatformSetting');
const { config } = require('../config/env');
const { ApiError } = require('../utils/apiError');

const CAPTCHA_STATE_TTL_MS = 60 * 60 * 1000; // 1 hour

const getTrackerKey = (userId, ip) => {
  if (userId) return `suspicious:user:${userId.toString()}`;
  return `suspicious:ip:${ip || 'unknown'}`;
};

/**
 * Get current threshold for requiring CAPTCHA
 */
const getThreshold = async () => {
  const settings = await PlatformSetting.findOne({ key: 'platform_config' }).lean().catch(() => null);
  return settings?.captchaSuspiciousThreshold || config.captcha.suspiciousThreshold || 3;
};

/**
 * Check if CAPTCHA challenge is required for a user or IP
 */
const getCaptchaStatus = async (userId, ip) => {
  const key = getTrackerKey(userId, ip);
  const doc = await AbuseTracker.findOne({ key, expiresAt: { $gt: new Date() } }).lean();
  const threshold = await getThreshold();

  const required = Boolean(doc && (doc.captchaRequired || doc.suspiciousScore >= threshold));
  return {
    required,
    suspiciousScore: doc?.suspiciousScore || 0,
    threshold,
    provider: config.captcha.provider,
    siteKey: config.captcha.siteKey || '',
    configured: config.captcha.isConfigured
  };
};

/**
 * Record a suspicious commenting attempt (spam block, flood, profanity block, rapid duplicates)
 * Triggers CAPTCHA requirement once threshold is reached.
 */
const recordSuspiciousAttempt = async ({ userId, ip, reason = 'Suspicious activity' }) => {
  const key = getTrackerKey(userId, ip);
  const threshold = await getThreshold();
  const expiresAt = new Date(Date.now() + CAPTCHA_STATE_TTL_MS);

  const updated = await AbuseTracker.findOneAndUpdate(
    { key },
    {
      $setOnInsert: { key, category: 'suspicious_comment', windowStart: new Date() },
      $inc: { suspiciousScore: 1, count: 1 },
      $set: { expiresAt }
    },
    { upsert: true, new: true }
  );

  if (updated.suspiciousScore >= threshold && !updated.captchaRequired) {
    updated.captchaRequired = true;
    await updated.save();

    await ModerationRecord.create({
      targetType: 'User',
      targetId: userId || null,
      user: userId || null,
      actionType: 'captcha_challenge_triggered',
      reason,
      source: 'automated',
      metadata: { suspiciousScore: updated.suspiciousScore, threshold, ip }
    }).catch(() => {});
  }

  return {
    captchaRequired: updated.captchaRequired,
    suspiciousScore: updated.suspiciousScore,
    threshold
  };
};

/**
 * Verify CAPTCHA response token against real Turnstile or reCAPTCHA API.
 * Strictly rejects unconfigured keys rather than faking a pass.
 */
const verifyCaptchaToken = async ({ token, ip = '', userId = null }) => {
  if (!token || typeof token !== 'string' || !token.trim()) {
    throw new ApiError(
      400,
      'CAPTCHA verification token is required.',
      [],
      'CAPTCHA_REQUIRED'
    );
  }

  if (!config.captcha.isConfigured || !config.captcha.secretKey) {
    throw new ApiError(
      503,
      'CAPTCHA server verification is unavailable because CAPTCHA_SECRET_KEY is not configured.',
      [],
      'CAPTCHA_NOT_CONFIGURED'
    );
  }

  const provider = config.captcha.provider;
  const verifyUrl =
    provider === 'recaptcha'
      ? 'https://www.google.com/recaptcha/api/siteverify'
      : 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

  const body = new URLSearchParams();
  body.append('secret', config.captcha.secretKey);
  body.append('response', token.trim());
  if (ip) body.append('remoteip', ip);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  let data;
  try {
    const res = await fetch(verifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: controller.signal
    });
    data = await res.json();
  } catch (err) {
    throw new ApiError(503, `CAPTCHA verification service error: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }

  if (!data || !data.success) {
    const codes = data?.['error-codes'] || [];
    const expired = codes.includes('timeout-or-duplicate');

    await ModerationRecord.create({
      targetType: 'User',
      targetId: userId || null,
      user: userId || null,
      actionType: 'captcha_failed',
      reason: expired ? 'CAPTCHA token expired or already used.' : 'CAPTCHA verification failed.',
      source: 'automated',
      metadata: { provider, errorCodes: codes }
    }).catch(() => {});

    throw new ApiError(
      400,
      expired ? 'CAPTCHA challenge has expired. Please complete it again.' : 'CAPTCHA verification failed. Please retry.',
      codes
    );
  }

  // Reset challenge state after verified pass
  const key = getTrackerKey(userId, ip);
  await AbuseTracker.findOneAndUpdate(
    { key },
    {
      $set: {
        captchaRequired: false,
        suspiciousScore: 0,
        lastCaptchaVerifiedAt: new Date(),
        expiresAt: new Date(Date.now() + CAPTCHA_STATE_TTL_MS)
      }
    }
  ).catch(() => {});

  return { verified: true, provider };
};

module.exports = {
  getCaptchaStatus,
  recordSuspiciousAttempt,
  verifyCaptchaToken
};
