/**
 * Environment Configuration
 * VidTube Platform Architecture - Phase 3
 */
const dotenv = require('dotenv');
const path = require('path');

// Load environment variables from .env file
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const config = {
  port: parseInt(process.env.PORT, 10) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  mongodbUri: process.env.MONGODB_URI || 'mongodb://localhost:27017/vidtube',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',

  // Authentication & Tokens
  jwtSecret: process.env.JWT_SECRET || 'vidtube_dev_access_secret_key_change_in_production_2026',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '15m',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'vidtube_dev_refresh_secret_key_change_in_production_2026',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',

  // Cloudinary Media Storage
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
    isConfigured: Boolean(
      process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
    )
  },

  // Upload Limits (configurable via environment)
  uploads: {
    maxVideoSizeMB: parseInt(process.env.MAX_VIDEO_SIZE_MB, 10) || 100, // 100 MB default
    maxShortSizeMB: parseInt(process.env.MAX_SHORT_SIZE_MB, 10) || 50, // 50 MB default for Shorts
    maxShortDurationSeconds: parseInt(process.env.MAX_SHORT_DURATION_SECONDS, 10) || 60, // 60s default
    maxThumbnailSizeMB: parseInt(process.env.MAX_THUMBNAIL_SIZE_MB, 10) || 5, // 5 MB default
    allowedVideoMimeTypes: [
      'video/mp4',
      'video/webm',
      'video/ogg',
      'video/quicktime',
      'video/x-msvideo',
      'video/x-matroska'
    ],
    allowedThumbnailMimeTypes: [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/jpg'
    ]
  },

  // SMTP Email Configuration (Password recovery)
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || 'VidTube Security <noreply@vidtube.com>',
    isConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
  },

  // Multilingual Translation Provider Configuration
  translation: {
    provider: (process.env.TRANSLATION_PROVIDER || 'google').toLowerCase(),
    apiKey: process.env.TRANSLATION_API_KEY || process.env.GOOGLE_TRANSLATE_API_KEY || '',
    libreTranslateUrl: process.env.LIBRETRANSLATE_URL || '',
    libreTranslateApiKey: process.env.LIBRETRANSLATE_API_KEY || '',
    myMemoryEmail: process.env.MYMEMORY_EMAIL || '',
    timeoutMs: parseInt(process.env.TRANSLATION_TIMEOUT_MS, 10) || 6000,
    defaultLanguage: (process.env.DEFAULT_PREFERRED_LANGUAGE || 'en').toLowerCase(),
    cacheTtlDays: parseInt(process.env.TRANSLATION_CACHE_TTL_DAYS, 10) || 30
  },

  // CAPTCHA Verification Configuration (Cloudflare Turnstile or Google reCAPTCHA)
  captcha: {
    provider: (process.env.CAPTCHA_PROVIDER || 'turnstile').toLowerCase(),
    siteKey: process.env.CAPTCHA_SITE_KEY || process.env.VITE_CAPTCHA_SITE_KEY || '',
    secretKey: process.env.CAPTCHA_SECRET_KEY || '',
    suspiciousThreshold: parseInt(process.env.CAPTCHA_SUSPICIOUS_THRESHOLD, 10) || 3,
    isConfigured: Boolean(process.env.CAPTCHA_SECRET_KEY)
  },

  // Commenting, Edit Limits & Link Safety Configuration
  comments: {
    editLimitMinutes: parseInt(process.env.COMMENT_EDIT_LIMIT_MINUTES, 10) || 15,
    deleteLimitMinutes: parseInt(process.env.COMMENT_DELETE_LIMIT_MINUTES, 10) || 15,
    duplicateWindowSeconds: parseInt(process.env.COMMENT_DUPLICATE_WINDOW_SECONDS, 10) || 300,
    safeBrowsingApiKey: process.env.GOOGLE_SAFE_BROWSING_API_KEY || ''
  },

  // Razorpay Billing Configuration
  razorpay: {
    keyId: (process.env.RAZORPAY_KEY_ID || '').trim(),
    keySecret: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
    webhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
    get isConfigured() {
      return Boolean(this.keyId && this.keySecret);
    },
    get isTestMode() {
      return this.keyId.startsWith('rzp_test_');
    }
  },

  // Subscription Lifecycle, Invoices & Support Configuration
  subscriptions: {
    supportEmail: (process.env.SUPPORT_EMAIL || process.env.SMTP_FROM || 'support@vidtube.local').trim(),
    platformName: (process.env.PLATFORM_NAME || 'VidTube').trim(),
    expirySweepIntervalMs: Math.max(30000, parseInt(process.env.SUBSCRIPTION_SWEEP_INTERVAL_MS, 10) || 60000),
    emailRetryIntervalMs: Math.max(30000, parseInt(process.env.EMAIL_RETRY_INTERVAL_MS, 10) || 60000),
    reminderDaysBeforeExpiry: Math.max(1, parseInt(process.env.RENEWAL_REMINDER_DAYS, 10) || 3)
  },

  // Subscription-Based Video Download Configuration
  downloads: {
    tokenSecret:
      (process.env.DOWNLOAD_TOKEN_SECRET || '').trim() ||
      (process.env.JWT_ACCESS_SECRET || '').trim() ||
      'vidtube-download-hmac-dev-secret-change-me',
    urlTtlSeconds: Math.max(60, parseInt(process.env.DOWNLOAD_URL_TTL_SECONDS, 10) || 300),
    sessionTtlMinutes: Math.max(5, parseInt(process.env.DOWNLOAD_SESSION_TTL_MINUTES, 10) || 30),
    duplicateWindowHours: Math.max(1, parseInt(process.env.DOWNLOAD_DUPLICATE_WINDOW_HOURS, 10) || 24),
    platformTimezone: (process.env.PLATFORM_TIMEZONE || 'UTC').trim()
  },

  // Google OAuth 2.0 / Identity Services Configuration
  google: {
    clientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
    get isConfigured() {
      return Boolean(this.clientId);
    }
  }
};

module.exports = { config };
