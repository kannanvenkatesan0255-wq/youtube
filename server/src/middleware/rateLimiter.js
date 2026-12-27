/**
 * Rate Limiting Security Middleware
 * VidTube Platform Architecture - Phase 2 & Advanced Comment Protection
 * Uses shared MongoDB AbuseTracker store for multi-instance consistency
 */
const rateLimit = require('express-rate-limit');
const AbuseTracker = require('../models/AbuseTracker');
const ModerationRecord = require('../models/ModerationRecord');
const { ApiError } = require('../utils/apiError');

/**
 * Shared MongoDB-backed user/IP rate limiter factory
 * Sets standard Retry-After header and returns HTTP 429 on limit exceed.
 */
const createMongoRateLimiter = ({
  actionName,
  windowMs,
  max,
  message
}) => {
  return async (req, res, next) => {
    try {
      const userKey = req.user?._id ? `user:${req.user._id}` : `ip:${req.ip || 'unknown'}`;
      const bucket = Math.floor(Date.now() / windowMs);
      const trackerKey = `rl:${actionName}:${userKey}:${bucket}`;
      const expiresAt = new Date((bucket + 1) * windowMs + 5000);

      const record = await AbuseTracker.findOneAndUpdate(
        { key: trackerKey },
        {
          $setOnInsert: {
            key: trackerKey,
            category: 'rate_limit',
            windowStart: new Date(bucket * windowMs)
          },
          $inc: { count: 1 },
          $set: { expiresAt }
        },
        { upsert: true, new: true }
      );

      const remaining = Math.max(0, max - record.count);
      const resetAtMs = (bucket + 1) * windowMs;
      const retryAfterSec = Math.max(1, Math.ceil((resetAtMs - Date.now()) / 1000));

      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(remaining));

      if (record.count > max) {
        res.setHeader('Retry-After', String(retryAfterSec));

        // Log first breach in window into ModerationRecord
        if (record.count === max + 1) {
          ModerationRecord.create({
            targetType: 'User',
            targetId: req.user?._id || null,
            user: req.user?._id || null,
            actionType: `rate_limit_${actionName}`,
            reason: `Rate limit exceeded (${max} requests per ${Math.round(windowMs / 1000)}s)`,
            source: 'automated',
            metadata: { actionName, count: record.count, max, retryAfterSec, ip: req.ip }
          }).catch(() => {});
        }

        return next(
          new ApiError(
            429,
            `${message} Please wait ${retryAfterSec} seconds before retrying.`
          )
        );
      }

      next();
    } catch {
      // Fail open only if rate-limit store unexpectedly errors so legitimate traffic isn't dropped
      next();
    }
  };
};

// Comment-specific configurable distributed limiters
const commentCreateLimiter = createMongoRateLimiter({
  actionName: 'comment_create',
  windowMs: 60 * 1000, // 1 minute
  max: parseInt(process.env.RATE_LIMIT_COMMENT_CREATE_MAX, 10) || 10,
  message: 'You are commenting too quickly.'
});

const commentReplyLimiter = createMongoRateLimiter({
  actionName: 'comment_reply',
  windowMs: 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_COMMENT_REPLY_MAX, 10) || 12,
  message: 'You are replying too quickly.'
});

const commentEditLimiter = createMongoRateLimiter({
  actionName: 'comment_edit',
  windowMs: 5 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_COMMENT_EDIT_MAX, 10) || 15,
  message: 'Too many comment edits in a short time.'
});

const commentReportLimiter = createMongoRateLimiter({
  actionName: 'comment_report',
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_REPORT_MAX, 10) || 10,
  message: 'Too many report submissions.'
});

const commentTranslateLimiter = createMongoRateLimiter({
  actionName: 'comment_translate',
  windowMs: 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_TRANSLATE_MAX, 10) || 40,
  message: 'Translation rate limit exceeded.'
});

const mentionSearchLimiter = createMongoRateLimiter({
  actionName: 'mention_search',
  windowMs: 60 * 1000,
  max: 60,
  message: 'Too many mention lookup requests.'
});

/**
 * Standard Auth Endpoint Limiter
 */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 requests per window
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, next) => {
    next(new ApiError(429, 'Too many authentication requests from this IP. Please try again later.'));
  }
});

/**
 * Strict Login Limiter to prevent brute-force attacks
 */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 attempts per 15 minutes
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, next) => {
    next(new ApiError(429, 'Too many failed login attempts. Please wait 15 minutes before trying again.'));
  }
});

/**
 * Strict Registration Limiter to prevent mass bot registrations
 */
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // 10 accounts per hour per IP
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, next) => {
    next(new ApiError(429, 'Too many accounts created from this IP. Please try again after an hour.'));
  }
});

/**
 * Password Reset Limiter to prevent enumeration/abuse
 */
const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 requests per hour
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, next) => {
    next(new ApiError(429, 'Too many password reset requests. Please wait an hour before attempting again.'));
  }
});

const downloadAuthLimiter = createMongoRateLimiter({
  actionName: 'download_authorize',
  windowMs: 60 * 1000, // 1 minute
  max: parseInt(process.env.RATE_LIMIT_DOWNLOAD_AUTH_MAX, 10) || 15,
  message: 'Too many download requests in a short period.'
});

const paymentOrderLimiter = createMongoRateLimiter({
  actionName: 'payment_order',
  windowMs: 60 * 1000, // 1 minute
  max: parseInt(process.env.RATE_LIMIT_PAYMENT_ORDER_MAX, 10) || 10,
  message: 'Too many payment requests in a short period.'
});

const meetingCreateLimiter = createMongoRateLimiter({
  actionName: 'meeting_create',
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MEETING_CREATE_MAX, 10) || 30,
  message: 'Too many meetings created in a short period.'
});

const meetingJoinLimiter = createMongoRateLimiter({
  actionName: 'meeting_join',
  windowMs: 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MEETING_JOIN_MAX, 10) || 30,
  message: 'Too many meeting join attempts.'
});

module.exports = {
  authLimiter,
  loginLimiter,
  registerLimiter,
  passwordResetLimiter,
  createMongoRateLimiter,
  commentCreateLimiter,
  commentReplyLimiter,
  commentEditLimiter,
  commentReportLimiter,
  commentTranslateLimiter,
  mentionSearchLimiter,
  downloadAuthLimiter,
  paymentOrderLimiter,
  meetingCreateLimiter,
  meetingJoinLimiter
};
