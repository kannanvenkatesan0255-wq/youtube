/**
 * Core Application Constants
 * VidTube Platform Architecture - Phase 3
 */

const USER_ROLES = Object.freeze({
  USER: 'user',
  CREATOR: 'creator',
  MODERATOR: 'moderator',
  ADMIN: 'admin',
  SUPER_ADMIN: 'super_admin'
});

const ACCOUNT_STATUS = Object.freeze({
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
  BANNED: 'banned',
  DEACTIVATED: 'deactivated'
});

const REPORT_REASONS = Object.freeze([
  'spam',
  'harassment',
  'offensive',
  'hate',
  'threatening',
  'misleading_links',
  'impersonation',
  'copyright',
  'inappropriate',
  'misleading',
  'other'
]);

const REPORT_STATUS = Object.freeze({
  PENDING: 'pending',
  UNDER_REVIEW: 'under_review',
  RESOLVED: 'resolved',
  REJECTED: 'rejected',
  DISMISSED: 'dismissed',
  ESCALATED: 'escalated'
});

const MODERATION_ACTIONS = Object.freeze({
  NONE: 'none',
  APPROVED: 'approved',
  WARNING: 'warning',
  RESTRICTED: 'restricted',
  REMOVED: 'removed',
  RESTORED: 'restored'
});

const MODERATION_STATUS = Object.freeze({
  CLEAN: 'clean',
  FLAGGED: 'flagged',
  RESTRICTED: 'restricted',
  REMOVED: 'removed'
});

const AUDIT_ACTIONS = Object.freeze({
  USER_SUSPEND: 'user_suspend',
  USER_RESTORE: 'user_restore',
  USER_BAN: 'user_ban',
  USER_WARN: 'user_warn',
  USER_RESTRICT: 'user_restrict',
  USER_ROLE_CHANGE: 'user_role_change',
  CHANNEL_SUSPEND: 'channel_suspend',
  CHANNEL_RESTORE: 'channel_restore',
  VIDEO_MODERATE: 'video_moderate',
  SHORT_MODERATE: 'short_moderate',
  COMMENT_MODERATE: 'comment_moderate',
  COMMENT_APPROVE: 'comment_approve',
  REPORT_RESOLVE: 'report_resolve',
  REPORT_REJECT: 'report_reject',
  REPORT_ESCALATE: 'report_escalate',
  SETTINGS_UPDATE: 'settings_update',
  MODERATION_SETTINGS_UPDATE: 'moderation_settings_update',
  ANNOUNCEMENT_CREATE: 'announcement_create',
  ANNOUNCEMENT_UPDATE: 'announcement_update',
  ANNOUNCEMENT_DELETE: 'announcement_delete',
  PLAN_CONFIG_UPDATE: 'plan_config_update',
  DOWNLOAD_POLICY_UPDATE: 'download_policy_update',
  DOWNLOAD_SESSION_REVOKE: 'download_session_revoke',
  MEMBERSHIP_ADMIN_UPDATE: 'membership_admin_update'
});

const ANNOUNCEMENT_TYPES = Object.freeze({
  INFO: 'info',
  WARNING: 'warning',
  CRITICAL: 'critical',
  MAINTENANCE: 'maintenance',
  UPDATE: 'update'
});

const VIDEO_VISIBILITY = Object.freeze({
  PUBLIC: 'public',
  UNLISTED: 'unlisted',
  PRIVATE: 'private'
});

const VIDEO_PROCESSING_STATUS = Object.freeze({
  UPLOADING: 'uploading',
  PROCESSING: 'processing',
  READY: 'ready',
  FAILED: 'failed'
});

const VIDEO_CATEGORIES = Object.freeze([
  'All',
  'Gaming',
  'Music',
  'Web Development',
  'Programming',
  'JavaScript',
  'React',
  'Node.js',
  'Podcasts',
  'Tech & Gadgets',
  'Technology',
  'AI & Machine Learning',
  'News & Politics',
  'Sports',
  'Entertainment',
  'Science & Education',
  'Education',
  'Film & Animation',
  'Comedy',
  'Howto & Style',
  'Travel & Events',
  'People & Blogs',
  'Personal',
  'Other'
]);

const LIKE_TYPES = Object.freeze({
  LIKE: 'like',
  DISLIKE: 'dislike'
});

const NOTIFICATION_TYPES = Object.freeze({
  NEW_VIDEO: 'new_video',
  NEW_SHORT: 'new_short',
  NEW_COMMENT: 'new_comment',
  COMMENT_REPLY: 'comment_reply',
  COMMENT_MENTION: 'comment_mention',
  COMMENT_LIKE: 'comment_like',
  MODERATION_WARNING: 'moderation_warning',
  NEW_SUBSCRIBER: 'new_subscriber',
  VIDEO_LIKE: 'video_like',
  SHORT_LIKE: 'short_like',
  MEETING_INVITE: 'meeting_invite',
  SYSTEM: 'system'
});

const SUPPORTED_LANGUAGES = Object.freeze([
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు' },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം' },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी' },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી' },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ' },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو' },
  { code: 'es', name: 'Spanish', nativeName: 'Español' },
  { code: 'fr', name: 'French', nativeName: 'Français' },
  { code: 'de', name: 'German', nativeName: 'Deutsch' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語' },
  { code: 'ko', name: 'Korean', nativeName: '한국어' },
  { code: 'zh', name: 'Chinese', nativeName: '中文' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский' }
]);

const COMMENT_SORT_OPTIONS = Object.freeze({
  NEWEST: 'newest',
  OLDEST: 'oldest',
  MOST_LIKED: 'most_liked',
  MOST_RELEVANT: 'most_relevant',
  TOP: 'top'
});

const COMMENT_CONFIG = Object.freeze({
  DEFAULT_EDIT_WINDOW_MINUTES: 15,
  DEFAULT_DELETE_WINDOW_MINUTES: 15,
  MAX_COMMENT_LENGTH: 2000,
  DUPLICATE_WINDOW_SECONDS: 300,
  TRANSLATION_CACHE_TTL_DAYS: 30
});

const VIEW_TRACKING = Object.freeze({
  MIN_WATCH_SECONDS: 5,
  COOLDOWN_SECONDS: 30
});

const STREAMING_RESOLUTIONS = Object.freeze([
  'auto',
  '1080p',
  '720p',
  '480p',
  '360p',
  '240p'
]);

const MEMBERSHIP_TIERS = Object.freeze({
  FREE: 'free',
  BRONZE: 'bronze',
  SILVER: 'silver',
  GOLD: 'gold'
});

const MEMBERSHIP_STATUS = Object.freeze({
  ACTIVE: 'active',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
  PENDING: 'pending',
  PAST_DUE: 'past_due'
});

const DOWNLOAD_STATUS = Object.freeze({
  PENDING: 'pending',
  AUTHORIZED: 'authorized',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  INTERRUPTED: 'interrupted',
  FAILED: 'failed',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled'
});

const PAYMENT_STATUS = Object.freeze({
  CREATED: 'created',
  AUTHORIZED: 'authorized',
  CAPTURED: 'captured',
  FAILED: 'failed',
  REFUNDED: 'refunded'
});

const BILLING_CYCLES = Object.freeze({
  MONTHLY: 'monthly',
  QUARTERLY: 'quarterly',
  YEARLY: 'yearly'
});

const SUBSCRIPTION_LIFECYCLE_EVENTS = Object.freeze({
  CREATED: 'created',
  ACTIVATED: 'activated',
  UPGRADED: 'upgraded',
  DOWNGRADED: 'downgraded',
  DOWNGRADE_SCHEDULED: 'downgrade_scheduled',
  RENEWED: 'renewed',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  AUTO_DOWNGRADED_FREE: 'auto_downgraded_free',
  PAYMENT_FAILED: 'payment_failed',
  REFUNDED: 'refunded',
  ADMIN_OVERRIDE: 'admin_override'
});

const DOWNLOAD_ELIGIBILITY_CODES = Object.freeze({
  ELIGIBLE: 'ELIGIBLE',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  ACCOUNT_RESTRICTED: 'ACCOUNT_RESTRICTED',
  VIDEO_NOT_FOUND: 'VIDEO_NOT_FOUND',
  VIDEO_UNAVAILABLE: 'VIDEO_UNAVAILABLE',
  VIDEO_PRIVATE: 'VIDEO_PRIVATE',
  VIDEO_PROCESSING: 'VIDEO_PROCESSING',
  VIDEO_RESTRICTED: 'VIDEO_RESTRICTED',
  DOWNLOAD_DISABLED: 'DOWNLOAD_DISABLED',
  SUBSCRIPTION_EXPIRED: 'SUBSCRIPTION_EXPIRED',
  DAILY_QUOTA_EXCEEDED: 'DAILY_QUOTA_EXCEEDED',
  MONTHLY_QUOTA_EXCEEDED: 'MONTHLY_QUOTA_EXCEEDED',
  CONCURRENT_LIMIT_REACHED: 'CONCURRENT_LIMIT_REACHED',
  DEVICE_LIMIT_REACHED: 'DEVICE_LIMIT_REACHED',
  QUALITY_NOT_ALLOWED: 'QUALITY_NOT_ALLOWED',
  ABUSE_BLOCKED: 'ABUSE_BLOCKED'
});

module.exports = {
  USER_ROLES,
  ACCOUNT_STATUS,
  REPORT_REASONS,
  REPORT_STATUS,
  MODERATION_ACTIONS,
  MODERATION_STATUS,
  AUDIT_ACTIONS,
  ANNOUNCEMENT_TYPES,
  VIDEO_VISIBILITY,
  VIDEO_PROCESSING_STATUS,
  VIDEO_CATEGORIES,
  LIKE_TYPES,
  NOTIFICATION_TYPES,
  SUPPORTED_LANGUAGES,
  COMMENT_SORT_OPTIONS,
  COMMENT_CONFIG,
  VIEW_TRACKING,
  STREAMING_RESOLUTIONS,
  MEMBERSHIP_TIERS,
  MEMBERSHIP_STATUS,
  DOWNLOAD_STATUS,
  PAYMENT_STATUS,
  BILLING_CYCLES,
  SUBSCRIPTION_LIFECYCLE_EVENTS,
  DOWNLOAD_ELIGIBILITY_CODES
};
