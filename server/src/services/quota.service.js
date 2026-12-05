/**
 * Quota Service
 * Server-authoritative timezone-aligned daily & monthly quota calculation,
 * atomic single-document quota reservation, stale session cleanup, and safe rollback.
 */
const { QuotaBucket } = require('../models/QuotaBucket');
const { DownloadSession } = require('../models/DownloadSession');
const { DownloadHistory } = require('../models/DownloadHistory');
const { DOWNLOAD_STATUS } = require('../constants/appConstants');
const { config } = require('../config/env');

const ACTIVE_SESSION_STATUSES = [
  DOWNLOAD_STATUS.PENDING,
  DOWNLOAD_STATUS.AUTHORIZED,
  DOWNLOAD_STATUS.IN_PROGRESS
];

/**
 * Compute server-authoritative YYYY-MM-DD and YYYY-MM keys in platformTimezone (default UTC)
 */
const getPeriodKeys = (timezone = 'UTC', referenceDate = new Date()) => {
  const tz = timezone || config.downloads.platformTimezone || 'UTC';
  let year;
  let month;
  let day;

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(referenceDate);

    const map = {};
    for (const part of parts) {
      map[part.type] = part.value;
    }
    year = map.year;
    month = map.month;
    day = map.day;
  } catch {
    // Fallback strictly to server UTC if an invalid timezone string was stored
    year = String(referenceDate.getUTCFullYear());
    month = String(referenceDate.getUTCMonth() + 1).padStart(2, '0');
    day = String(referenceDate.getUTCDate()).padStart(2, '0');
  }

  return {
    timezone: tz,
    dailyPeriodKey: `${year}-${month}-${day}`,
    monthlyPeriodKey: `${year}-${month}`
  };
};

/**
 * Estimate next UTC/timezone boundary timestamps for display countdowns
 */
const getNextResetTimestamps = (referenceDate = new Date()) => {
  const nextDaily = new Date(
    Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth(),
      referenceDate.getUTCDate() + 1,
      0,
      0,
      0,
      0
    )
  );
  const nextMonthly = new Date(
    Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth() + 1,
      1,
      0,
      0,
      0,
      0
    )
  );
  return {
    nextDailyResetAt: nextDaily.toISOString(),
    nextMonthlyResetAt: nextMonthly.toISOString()
  };
};

/**
 * Expire elapsed sessions for user and safely restore quota if no bytes completed
 */
const expireStaleSessionsForUser = async (userId) => {
  const now = new Date();
  const staleSessions = await DownloadSession.find({
    user: userId,
    status: { $in: ACTIVE_SESSION_STATUSES },
    expiresAt: { $lte: now }
  });

  for (const session of staleSessions) {
    // Only mark expired if still in active state
    const transitioned = await DownloadSession.findOneAndUpdate(
      {
        _id: session._id,
        status: { $in: ACTIVE_SESSION_STATUSES }
      },
      {
        $set: {
          status: DOWNLOAD_STATUS.EXPIRED,
          failureReason: 'Download authorization session expired before completion.'
        }
      },
      { new: true }
    );

    if (!transitioned) continue;

    // Update DownloadHistory mirror
    await DownloadHistory.updateOne(
      { session: transitioned._id },
      {
        $set: {
          status: DOWNLOAD_STATUS.EXPIRED,
          failureReason: transitioned.failureReason
        }
      }
    );

    // Restore reserved quota if charged and never started/minimal bytes transferred
    if (
      transitioned.quotaCharged &&
      !transitioned.quotaRolledBack &&
      transitioned.downloadedBytes === 0
    ) {
      await rollbackQuota({
        sessionId: transitioned._id,
        userId: transitioned.user,
        dailyPeriodKey: transitioned.dailyPeriodKey,
        monthlyPeriodKey: transitioned.monthlyPeriodKey
      });
    }
  }
};

/**
 * Safely rollback 1 daily + 1 monthly quota unit for a specific failed/expired/cancelled session
 */
const rollbackQuota = async ({ sessionId, userId, dailyPeriodKey, monthlyPeriodKey }) => {
  if (sessionId) {
    const claimed = await DownloadSession.findOneAndUpdate(
      {
        _id: sessionId,
        quotaCharged: true,
        quotaRolledBack: false
      },
      { $set: { quotaRolledBack: true } },
      { new: true }
    );
    if (!claimed) {
      return false;
    }
  }

  await Promise.all([
    QuotaBucket.updateOne(
      { user: userId, periodType: 'daily', periodKey: dailyPeriodKey, used: { $gt: 0 } },
      { $inc: { used: -1 } }
    ),
    QuotaBucket.updateOne(
      { user: userId, periodType: 'monthly', periodKey: monthlyPeriodKey, used: { $gt: 0 } },
      { $inc: { used: -1 } }
    )
  ]);

  if (sessionId) {
    await DownloadHistory.updateOne(
      { session: sessionId },
      { $set: { quotaConsumed: false } }
    );
  }

  return true;
};

/**
 * Read current daily, monthly, and concurrent quota breakdown for a user & plan
 */
const getQuotaSnapshot = async ({ userId, plan, policy }) => {
  await expireStaleSessionsForUser(userId);

  const tz = policy?.platformTimezone || config.downloads.platformTimezone || 'UTC';
  const { dailyPeriodKey, monthlyPeriodKey, timezone } = getPeriodKeys(tz);
  const { nextDailyResetAt, nextMonthlyResetAt } = getNextResetTimestamps();

  const [dailyBucket, monthlyBucket, activeDownloadsCount] = await Promise.all([
    QuotaBucket.findOne({ user: userId, periodType: 'daily', periodKey: dailyPeriodKey }).lean(),
    QuotaBucket.findOne({ user: userId, periodType: 'monthly', periodKey: monthlyPeriodKey }).lean(),
    DownloadSession.countDocuments({
      user: userId,
      status: { $in: ACTIVE_SESSION_STATUSES },
      expiresAt: { $gt: new Date() }
    })
  ]);

  const dailyUsed = dailyBucket?.used || 0;
  const monthlyUsed = monthlyBucket?.used || 0;
  const dailyLimit = plan.dailyDownloadLimit;
  const monthlyLimit = plan.monthlyDownloadLimit;

  return {
    tier: plan.tier,
    planName: plan.name,
    timezone,
    dailyPeriodKey,
    monthlyPeriodKey,
    dailyUsed,
    dailyLimit,
    dailyRemaining: Math.max(0, dailyLimit - dailyUsed),
    monthlyUsed,
    monthlyLimit,
    monthlyRemaining: Math.max(0, monthlyLimit - monthlyUsed),
    activeDownloadsCount,
    maxConcurrentDownloads: plan.maxConcurrentDownloads,
    maxDevices: plan.maxDevices,
    allowedQualities: plan.allowedQualities,
    nextDailyResetAt,
    nextMonthlyResetAt
  };
};

/**
 * Atomic, race-condition-safe single-unit quota reservation for daily + monthly limits
 */
const reserveQuotaAtomically = async ({ userId, plan, policy }) => {
  const tz = policy?.platformTimezone || config.downloads.platformTimezone || 'UTC';
  const { dailyPeriodKey, monthlyPeriodKey, timezone } = getPeriodKeys(tz);

  // Ensure both bucket docs exist prior to conditional increment
  await Promise.all([
    QuotaBucket.updateOne(
      { user: userId, periodType: 'daily', periodKey: dailyPeriodKey },
      { $setOnInsert: { used: 0, lastTier: plan.tier, lastLimitSnapshot: plan.dailyDownloadLimit } },
      { upsert: true }
    ),
    QuotaBucket.updateOne(
      { user: userId, periodType: 'monthly', periodKey: monthlyPeriodKey },
      { $setOnInsert: { used: 0, lastTier: plan.tier, lastLimitSnapshot: plan.monthlyDownloadLimit } },
      { upsert: true }
    )
  ]);

  // Step 1: Atomically claim daily slot ONLY if daily used < dailyDownloadLimit
  const dailyClaim = await QuotaBucket.findOneAndUpdate(
    {
      user: userId,
      periodType: 'daily',
      periodKey: dailyPeriodKey,
      used: { $lt: plan.dailyDownloadLimit }
    },
    {
      $inc: { used: 1 },
      $set: { lastTier: plan.tier, lastLimitSnapshot: plan.dailyDownloadLimit }
    },
    { new: true }
  );

  if (!dailyClaim) {
    return {
      reserved: false,
      code: 'DAILY_QUOTA_EXCEEDED',
      dailyPeriodKey,
      monthlyPeriodKey,
      timezone
    };
  }

  // Step 2: Atomically claim monthly slot ONLY if monthly used < monthlyDownloadLimit
  const monthlyClaim = await QuotaBucket.findOneAndUpdate(
    {
      user: userId,
      periodType: 'monthly',
      periodKey: monthlyPeriodKey,
      used: { $lt: plan.monthlyDownloadLimit }
    },
    {
      $inc: { used: 1 },
      $set: { lastTier: plan.tier, lastLimitSnapshot: plan.monthlyDownloadLimit }
    },
    { new: true }
  );

  if (!monthlyClaim) {
    // Compensate daily reservation immediately if monthly limit was exceeded
    await QuotaBucket.updateOne(
      { user: userId, periodType: 'daily', periodKey: dailyPeriodKey, used: { $gt: 0 } },
      { $inc: { used: -1 } }
    );
    return {
      reserved: false,
      code: 'MONTHLY_QUOTA_EXCEEDED',
      dailyPeriodKey,
      monthlyPeriodKey,
      timezone
    };
  }

  return {
    reserved: true,
    dailyPeriodKey,
    monthlyPeriodKey,
    timezone,
    dailyUsed: dailyClaim.used,
    monthlyUsed: monthlyClaim.used
  };
};

module.exports = {
  ACTIVE_SESSION_STATUSES,
  getPeriodKeys,
  getNextResetTimestamps,
  expireStaleSessionsForUser,
  rollbackQuota,
  getQuotaSnapshot,
  reserveQuotaAtomically
};
