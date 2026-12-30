/**
 * Environment Configuration
 * VidTube Platform Architecture - Phase 3
 */
const dotenv = require('dotenv');
const path = require('path');

// Load environment variables from .env file
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const stripSurroundingQuotes = (val = '') =>
  String(val || '')
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim();

const normalizeOrigin = (url = '') => stripSurroundingQuotes(url).replace(/\/+$/, '');

const parseOriginsList = (raw = '') =>
  stripSurroundingQuotes(raw)
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);

const DEV_JWT_ACCESS_FALLBACK = 'vidtube_dev_access_secret_key_change_in_production_2026';
const DEV_JWT_REFRESH_FALLBACK = 'vidtube_dev_refresh_secret_key_change_in_production_2026';

const primaryClientUrl = normalizeOrigin(process.env.CLIENT_URL || 'http://localhost:5173');
const configuredAllowedOrigins = Array.from(
  new Set([
    ...parseOriginsList(process.env.CLIENT_URL || ''),
    ...parseOriginsList(process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGINS || '')
  ])
);

const rawMongoUri = stripSurroundingQuotes(process.env.MONGODB_URI || '');
const rawJwtSecret = stripSurroundingQuotes(process.env.JWT_SECRET || '');
const rawJwtRefreshSecret = stripSurroundingQuotes(process.env.JWT_REFRESH_SECRET || '');

const config = {
  port: parseInt(process.env.PORT, 10) || 5000,
  nodeEnv: stripSurroundingQuotes(process.env.NODE_ENV || 'development'),
  isProduction: stripSurroundingQuotes(process.env.NODE_ENV || '') === 'production',
  mongodbUri: rawMongoUri || 'mongodb://localhost:27017/vidtube',
  clientUrl: primaryClientUrl || 'http://localhost:5173',
  allowedOrigins: configuredAllowedOrigins,

  // Authentication & Tokens
  jwtSecret: rawJwtSecret || DEV_JWT_ACCESS_FALLBACK,
  jwtExpiresIn: stripSurroundingQuotes(process.env.JWT_EXPIRES_IN || '15m'),
  jwtRefreshSecret: rawJwtRefreshSecret || DEV_JWT_REFRESH_FALLBACK,
  jwtRefreshExpiresIn: stripSurroundingQuotes(process.env.JWT_REFRESH_EXPIRES_IN || '7d'),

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

  // SMTP Email Configuration (Password recovery, login security OTP, transactional email)
  smtp: {
    host: stripSurroundingQuotes(process.env.SMTP_HOST || ''),
    port: parseInt(stripSurroundingQuotes(process.env.SMTP_PORT || ''), 10) || 587,
    user: stripSurroundingQuotes(process.env.SMTP_USER || ''),
    pass: stripSurroundingQuotes(process.env.SMTP_PASS || ''),
    from:
      stripSurroundingQuotes(process.env.SMTP_FROM || '') ||
      (stripSurroundingQuotes(process.env.SMTP_USER || '')
        ? `VidTube Security <${stripSurroundingQuotes(process.env.SMTP_USER || '')}>`
        : 'VidTube Security <noreply@vidtube.com>'),
    get isConfigured() {
      return Boolean(this.host && this.user && this.pass);
    }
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
      (process.env.JWT_SECRET || '').trim() ||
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
  },

  // Smart Login Theme & Account Security Configuration
  security: {
    trustProxy: (() => {
      const raw = (process.env.TRUST_PROXY || '').trim();
      if (!raw) return 'loopback';
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      const num = Number(raw);
      return Number.isNaN(num) ? raw : num;
    })(),
    otpSecret:
      (process.env.OTP_HMAC_SECRET || '').trim() ||
      (process.env.JWT_SECRET || '').trim() ||
      'vidtube_dev_otp_hmac_secret_2026',
    otpExpiryMinutes: Math.max(1, parseInt(process.env.OTP_EXPIRY_MINUTES, 10) || 5),
    otpMaxAttempts: Math.max(1, parseInt(process.env.OTP_MAX_ATTEMPTS, 10) || 5),
    otpResendCooldownSeconds: Math.max(10, parseInt(process.env.OTP_RESEND_COOLDOWN_SECONDS, 10) || 60),
    otpMaxRequestsPerWindow: Math.max(2, parseInt(process.env.OTP_MAX_REQUESTS_PER_WINDOW, 10) || 6),
    otpWindowMinutes: Math.max(1, parseInt(process.env.OTP_RATE_WINDOW_MINUTES, 10) || 15),
    trustedDeviceTtlDays: Math.max(1, parseInt(process.env.TRUSTED_DEVICE_TTL_DAYS, 10) || 30),
    deviceTrustSecret:
      (process.env.DEVICE_TRUST_SECRET || '').trim() ||
      (process.env.JWT_REFRESH_SECRET || '').trim() ||
      'vidtube_dev_device_trust_secret_2026',
    geoProviderUrl: (process.env.GEO_IP_PROVIDER_URL || 'https://ipwho.is').trim(),
    geoTimeoutMs: Math.max(500, parseInt(process.env.GEO_IP_TIMEOUT_MS, 10) || 2500),
    enableExternalGeoLookup: process.env.DISABLE_EXTERNAL_GEO !== 'true'
  },

  // Optional SMS OTP Delivery Provider Configuration
  sms: {
    provider: (process.env.SMS_PROVIDER || 'none').toLowerCase(),
    twilioAccountSid: (process.env.TWILIO_ACCOUNT_SID || '').trim(),
    twilioAuthToken: (process.env.TWILIO_AUTH_TOKEN || '').trim(),
    twilioFromNumber: (process.env.TWILIO_FROM_NUMBER || '').trim(),
    get isConfigured() {
      return (
        this.provider === 'twilio' &&
        Boolean(this.twilioAccountSid && this.twilioAuthToken && this.twilioFromNumber)
      );
    }
  },

  // Video Playback, Progress & Completion Rules
  playback: {
    completionThresholdPercent: Math.min(
      100,
      Math.max(50, parseInt(process.env.WATCH_COMPLETION_PERCENT, 10) || 90)
    ),
    minValidWatchSeconds: Math.max(1, parseInt(process.env.MIN_VALID_WATCH_SECONDS, 10) || 3)
  },

  // Real-Time WebRTC Meetings, STUN/TURN & SFU Configuration
  meetings: {
    defaultMaxParticipants: Math.max(2, parseInt(process.env.MEETING_DEFAULT_MAX_PARTICIPANTS, 10) || 12),
    recommendedMeshLimit: Math.max(2, parseInt(process.env.MEETING_RECOMMENDED_MESH_LIMIT, 10) || 6),
    hardMaxMeshParticipants: Math.max(2, parseInt(process.env.MEETING_HARD_MAX_PARTICIPANTS, 10) || 25),
    inactivityCleanupMinutes: Math.max(5, parseInt(process.env.MEETING_CLEANUP_MINUTES, 10) || 30),
    cleanupIntervalMs: Math.max(30000, parseInt(process.env.MEETING_CLEANUP_INTERVAL_MS, 10) || 60000),
    stunUrls: (process.env.WEBRTC_STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    turnUrls: (process.env.WEBRTC_TURN_URL || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    turnUsername: (process.env.WEBRTC_TURN_USERNAME || '').trim(),
    turnCredential: (process.env.WEBRTC_TURN_CREDENTIAL || '').trim(),
    turnSharedSecret: (process.env.WEBRTC_TURN_SHARED_SECRET || '').trim(),
    turnCredentialTtlSeconds: Math.max(60, parseInt(process.env.WEBRTC_TURN_TTL_SECONDS, 10) || 3600),
    maxAttachmentSizeMB: Math.max(1, parseInt(process.env.MEETING_MAX_ATTACHMENT_MB, 10) || 10),
    maxRecordingSizeMB: Math.max(10, parseInt(process.env.MEETING_MAX_RECORDING_MB, 10) || 250),
    recordingRetentionDays: Math.max(1, parseInt(process.env.MEETING_RECORDING_RETENTION_DAYS, 10) || 30),
    sfuProvider: (process.env.SFU_PROVIDER || 'none').toLowerCase(),
    livekitUrl: (process.env.LIVEKIT_URL || '').trim(),
    livekitApiKey: (process.env.LIVEKIT_API_KEY || '').trim(),
    livekitApiSecret: (process.env.LIVEKIT_API_SECRET || '').trim(),
    get hasTurnConfigured() {
      return (
        this.turnUrls.length > 0 &&
        Boolean((this.turnUsername && this.turnCredential) || this.turnSharedSecret)
      );
    },
    get hasSfuConfigured() {
      return (
        this.sfuProvider === 'livekit' &&
        Boolean(this.livekitUrl && this.livekitApiKey && this.livekitApiSecret)
      );
    }
  }
};

/**
 * Safely extract MongoDB host & DB name without ever exposing credentials
 */
const getSafeMongoTarget = (uri = config.mongodbUri) => {
  try {
    const parsed = new URL(uri);
    const dbName = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.slice(1) : 'default';
    return `${parsed.protocol}//${parsed.host}/${dbName}`;
  } catch {
    return 'unparseable_uri';
  }
};

/**
 * Safe boolean-only startup summary (never prints secret values)
 */
const getSafeStartupDiagnostics = () => ({
  nodeEnv: config.nodeEnv,
  port: config.port,
  hasMongoUri: Boolean(rawMongoUri && !rawMongoUri.includes('your_mongodb_connection_string')),
  mongoTarget: getSafeMongoTarget(config.mongodbUri),
  hasJwtSecret: Boolean(rawJwtSecret && rawJwtSecret !== DEV_JWT_ACCESS_FALLBACK),
  hasJwtRefreshSecret: Boolean(rawJwtRefreshSecret && rawJwtRefreshSecret !== DEV_JWT_REFRESH_FALLBACK),
  hasClientUrl: Boolean(stripSurroundingQuotes(process.env.CLIENT_URL || '') || config.allowedOrigins.length > 0),
  allowedOriginsCount: config.allowedOrigins.length,
  hasGoogleClientId: config.google.isConfigured,
  hasCloudinary: config.cloudinary.isConfigured,
  hasSmtp: config.smtp.isConfigured,
  smtpHost: config.smtp.host || null,
  smtpPort: config.smtp.port,
  hasRazorpay: config.razorpay.isConfigured,
  translationProvider: config.translation.provider
});

/**
 * Validate critical production configuration before accepting traffic
 */
const validateProductionConfig = () => {
  if (!config.isProduction) return { errors: [], warnings: [] };
  const errors = [];
  const warnings = [];

  if (
    !rawMongoUri ||
    config.mongodbUri.includes('your_mongodb_connection_string')
  ) {
    errors.push('MONGODB_URI is missing or still set to placeholder text. Set a valid MongoDB Atlas URI in Render Environment.');
  }
  if (!rawJwtSecret || config.jwtSecret === DEV_JWT_ACCESS_FALLBACK) {
    errors.push('JWT_SECRET is missing or using the dev fallback. Set a strong secret in Render Environment.');
  }
  if (!rawJwtRefreshSecret || config.jwtRefreshSecret === DEV_JWT_REFRESH_FALLBACK) {
    errors.push('JWT_REFRESH_SECRET is missing or using the dev fallback. Set a strong secret in Render Environment.');
  }
  if (config.allowedOrigins.length === 0) {
    warnings.push('CLIENT_URL / ALLOWED_ORIGINS is not set yet. Browser CORS requests from Vercel will be blocked until CLIENT_URL is configured.');
  }
  if (!config.smtp.isConfigured) {
    warnings.push(
      'SMTP_HOST / SMTP_USER / SMTP_PASS are not fully configured. Login security OTP emails for unrecognized devices/locations will fail with HTTP 503 until SMTP is configured in Render Environment.'
    );
  }
  if (!stripSurroundingQuotes(process.env.TRUST_PROXY || '')) {
    warnings.push(
      'TRUST_PROXY is unset and defaults to "loopback". Set TRUST_PROXY=1 in Render Environment so rate limiting and IP geolocation use real client IPs.'
    );
  }

  return { errors, warnings };
};

module.exports = { config, validateProductionConfig, getSafeStartupDiagnostics, getSafeMongoTarget };
