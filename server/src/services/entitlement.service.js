/**
 * Centralized Subscription Entitlement & Access Control Service
 * Enforces tier access for premium videos, exclusive courses, priority content,
 * streaming quality restrictions, daily watch-time caps, and ad-free entitlements.
 */
const { QuotaBucket } = require('../models/QuotaBucket');
const {
  TIER_RANK,
  resolveEffectiveMembership,
  getDownloadPolicySettings,
  getPlanByTier
} = require('./membership.service');
const { getPeriodKeys } = require('./quota.service');
const { VIDEO_VISIBILITY, USER_ROLES } = require('../constants/appConstants');

const RESOLUTION_ORDER = ['360p', '480p', '720p', '1080p', 'auto'];

/**
 * Retrieve daily watch-time usage in seconds and remaining allowance for user's tier
 */
const getDailyWatchSnapshot = async ({ userId, plan, policy }) => {
  const tz = policy?.platformTimezone || 'UTC';
  const { dailyPeriodKey } = getPeriodKeys(tz);
  const bucket = await QuotaBucket.findOne({
    user: userId,
    periodType: 'daily_watch',
    periodKey: dailyPeriodKey
  }).lean();

  const watchedSecondsToday = bucket?.used || 0;
  const limitMinutes = Number(plan?.dailyWatchLimitMinutes) || 0;
  const limitSeconds = limitMinutes > 0 ? limitMinutes * 60 : 0;
  const remainingSecondsToday =
    limitSeconds > 0 ? Math.max(0, limitSeconds - watchedSecondsToday) : null;

  return {
    dailyPeriodKey,
    watchedSecondsToday,
    watchedMinutesToday: Math.floor(watchedSecondsToday / 60),
    dailyWatchLimitMinutes: limitMinutes,
    isUnlimitedWatchTime: limitMinutes === 0,
    remainingSecondsToday,
    isWatchLimitExceeded: limitSeconds > 0 && watchedSecondsToday >= limitSeconds
  };
};

/**
 * Atomically increment daily watch-time usage in QuotaBucket
 */
const recordDailyWatchUsage = async ({ userId, deltaSeconds, timezone = 'UTC' }) => {
  const safeDelta = Math.max(0, Math.min(300, Math.floor(Number(deltaSeconds) || 0)));
  if (!userId || safeDelta <= 0) return null;

  const { dailyPeriodKey } = getPeriodKeys(timezone);
  return QuotaBucket.findOneAndUpdate(
    { user: userId, periodType: 'daily_watch', periodKey: dailyPeriodKey },
    { $inc: { used: safeDelta } },
    { upsert: true, new: true }
  ).lean();
};

/**
 * Determine effective allowed streaming qualities capped cleanly by both plan & native video renditions
 */
const computeAllowedStreamingQualities = ({ plan, video }) => {
  const nativeRankMap = {
    '360p': 1,
    '480p': 2,
    '720p': 3,
    '1080p': 4
  };

  const planQualities = Array.isArray(plan?.allowedStreamingQualities) && plan.allowedStreamingQualities.length
    ? plan.allowedStreamingQualities
    : ['360p', '480p'];

  const nativeRes = String(video?.resolution || '').toLowerCase();
  const nativeMaxRank = nativeRankMap[nativeRes] || 4; // Fallback if source resolution metadata absent
  const hasHls = Boolean(video?.hlsUrl || (video?.videoUrl && video.videoUrl.includes('.m3u8')));

  const availableRenditions = RESOLUTION_ORDER.filter((q) => {
    if (q === 'auto') {
      return hasHls && planQualities.includes('auto');
    }
    const qRank = nativeRankMap[q] || 1;
    // Only claim quality is available if video source meets or supports HLS rendition AND plan permits it
    const videoSupports = hasHls ? qRank <= nativeMaxRank : q === nativeRes || qRank <= nativeMaxRank;
    return planQualities.includes(q) && videoSupports;
  });

  return availableRenditions.length > 0 ? availableRenditions : ['360p'];
};

/**
 * Evaluate full backend entitlements for watching a Video
 */
const evaluateVideoPlaybackEntitlements = async ({ user, video }) => {
  const requiredTier = video.requiredTier || 'free';
  const isPrivateOwner =
    user &&
    video.owner &&
    ((video.owner._id ? video.owner._id.toString() : video.owner.toString()) === user._id.toString() ||
      [USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN].includes(user.role));

  // Unauthenticated guests only get Free tier entitlements
  let effectiveTier = 'free';
  let effectivePlan = await getPlanByTier('free');
  const policy = await getDownloadPolicySettings();
  let watchSnapshot = null;

  if (user?._id) {
    const resolved = await resolveEffectiveMembership(user._id);
    effectiveTier = resolved.effectiveTier;
    effectivePlan = resolved.effectivePlan;
    watchSnapshot = await getDailyWatchSnapshot({
      userId: user._id,
      plan: effectivePlan,
      policy
    });
  }

  const adFreeEntitled = Boolean(policy?.adSystemEnabled && effectivePlan?.adFree);

  // Creator/owner & Admins can always inspect their own content unless visibility rule blocks guests
  if (isPrivateOwner) {
    return {
      allowed: true,
      requiredTier,
      effectiveTier,
      adFree: adFreeEntitled,
      fasterStreamingPriority: Boolean(effectivePlan?.fasterStreamingPriority),
      allowedStreamingQualities: computeAllowedStreamingQualities({ plan: effectivePlan, video }),
      maxStreamingQuality: effectivePlan?.maxStreamingQuality || '1080p',
      watchSnapshot,
      lockReason: null,
      lockCode: null
    };
  }

  // Tier check for premium / priority / course content
  const requiredRank = TIER_RANK[requiredTier] ?? 0;
  const userRank = TIER_RANK[effectiveTier] ?? 0;

  if (requiredRank > userRank) {
    return {
      allowed: false,
      statusCode: user ? 403 : 401,
      lockCode: user ? 'SUBSCRIPTION_TIER_REQUIRED' : 'AUTH_REQUIRED_FOR_PREMIUM',
      lockReason: `This content requires a ${requiredTier.toUpperCase()} membership or higher. Your current plan is ${effectiveTier.toUpperCase()}.`,
      requiredTier,
      effectiveTier,
      adFree: false,
      fasterStreamingPriority: false,
      allowedStreamingQualities: [],
      maxStreamingQuality: effectivePlan?.maxStreamingQuality || '480p',
      watchSnapshot
    };
  }

  if (video.course && !effectivePlan?.courseAccess) {
    return {
      allowed: false,
      statusCode: user ? 403 : 401,
      lockCode: 'COURSE_ACCESS_REQUIRED',
      lockReason: `Premium course videos require an eligible membership plan with Course Access.`,
      requiredTier,
      effectiveTier,
      adFree: adFreeEntitled,
      fasterStreamingPriority: false,
      allowedStreamingQualities: [],
      watchSnapshot
    };
  }

  if (watchSnapshot?.isWatchLimitExceeded) {
    return {
      allowed: false,
      statusCode: 403,
      lockCode: 'DAILY_WATCH_LIMIT_EXCEEDED',
      lockReason: `Daily watch limit (${watchSnapshot.dailyWatchLimitMinutes} minutes) reached for your ${effectivePlan.name} plan. Upgrade for extended or unlimited daily viewing.`,
      requiredTier,
      effectiveTier,
      adFree: adFreeEntitled,
      fasterStreamingPriority: false,
      allowedStreamingQualities: [],
      watchSnapshot
    };
  }

  // Ensure guests cannot watch Private videos
  if (video.visibility === VIDEO_VISIBILITY.PRIVATE) {
    return {
      allowed: false,
      statusCode: 403,
      lockCode: 'VIDEO_PRIVATE',
      lockReason: 'This video is private.',
      requiredTier,
      effectiveTier
    };
  }

  return {
    allowed: true,
    requiredTier,
    effectiveTier,
    adFree: adFreeEntitled,
    fasterStreamingPriority: Boolean(effectivePlan?.fasterStreamingPriority),
    allowedStreamingQualities: computeAllowedStreamingQualities({ plan: effectivePlan, video }),
    maxStreamingQuality: effectivePlan?.maxStreamingQuality || '480p',
    watchSnapshot,
    lockReason: null,
    lockCode: null
  };
};

/**
 * Evaluate backend entitlement for accessing a Premium Course
 */
const evaluateCourseAccess = async ({ user, course }) => {
  const instructorId = course.instructor?._id?.toString() || course.instructor?.toString();
  if (
    user &&
    (instructorId === user._id.toString() ||
      [USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN].includes(user.role))
  ) {
    return { allowed: true, effectiveTier: 'gold', requiredTier: course.requiredTier };
  }

  const requiredTier = course.requiredTier || 'silver';
  let effectiveTier = 'free';
  let effectivePlan = await getPlanByTier('free');

  if (user?._id) {
    const resolved = await resolveEffectiveMembership(user._id);
    effectiveTier = resolved.effectiveTier;
    effectivePlan = resolved.effectivePlan;
  }

  const allowed =
    Boolean(effectivePlan?.courseAccess) &&
    (TIER_RANK[effectiveTier] ?? 0) >= (TIER_RANK[requiredTier] ?? 0);

  return {
    allowed,
    effectiveTier,
    requiredTier,
    reason: allowed
      ? 'Access granted.'
      : `Requires ${requiredTier.toUpperCase()} plan with Premium Course Access.`
  };
};

const isAdminUser = (user) =>
  Boolean(user && [USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN].includes(user.role));

/**
 * Strip direct stream URLs from premium/paid-tier video items returned in public listings
 * (feeds, search, recommendations, playlists, channel pages) so playback always goes
 * through entitlement-enforced endpoints (/api/videos/:id or /api/videos/:id/playback).
 */
const sanitizeVideoListingItem = (video) => {
  if (!video) return video;
  const obj = typeof video.toObject === 'function' ? video.toObject() : { ...video };
  const isPaidTier = Boolean(
    obj.isPremium || (obj.requiredTier && obj.requiredTier !== 'free')
  );
  if (isPaidTier) {
    delete obj.videoUrl;
    delete obj.hlsUrl;
    obj.isLocked = true;
  }
  return obj;
};

const sanitizeVideoListingList = (videos = []) =>
  Array.isArray(videos) ? videos.map(sanitizeVideoListingItem) : [];

module.exports = {
  getDailyWatchSnapshot,
  recordDailyWatchUsage,
  computeAllowedStreamingQualities,
  evaluateVideoPlaybackEntitlements,
  evaluateCourseAccess,
  isAdminUser,
  sanitizeVideoListingItem,
  sanitizeVideoListingList
};
