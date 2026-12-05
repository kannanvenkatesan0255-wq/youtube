/**
 * Automated Subscription Lifecycle Background Worker
 * Handles idempotent batch expiry downgrades to Free, renewal reminder notifications,
 * Razorpay pending payment reconciliation, and email retry queue processing.
 */
const { UserMembership } = require('../models/UserMembership');
const { MembershipPlan } = require('../models/MembershipPlan');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const { SubscriptionLifecycleLog } = require('../models/SubscriptionLifecycleLog');
const User = require('../models/User');
const { createNotification } = require('./notification.service');
const { queueSubscriptionEmail, processPendingEmailJobs } = require('./email.service');
const {
  MEMBERSHIP_TIERS,
  MEMBERSHIP_STATUS,
  PAYMENT_STATUS,
  SUBSCRIPTION_LIFECYCLE_EVENTS,
  NOTIFICATION_TYPES
} = require('../constants/appConstants');
const { config } = require('../config/env');
const { logger } = require('../utils/logger');

let expiryTimer = null;
let isSweepRunning = false;

/**
 * Idempotently expire paid memberships whose endDate <= now without any extending renewal
 * Preserves ALL watch history, playlists, download history, invoices, and user profile records.
 */
const runExpiryAndReminderSweep = async ({ batchSize = 100 } = {}) => {
  if (isSweepRunning) {
    return { skipped: true, reason: 'Sweep already in progress' };
  }
  isSweepRunning = true;

  let expiredCount = 0;
  let reminderCount = 0;

  try {
    const freePlan = await MembershipPlan.findOne({ tier: MEMBERSHIP_TIERS.FREE }).lean();
    const now = new Date();

    // 1. Batch expire overdue paid memberships (idempotent atomic claim)
    const dueExpired = await UserMembership.find({
      tier: { $ne: MEMBERSHIP_TIERS.FREE },
      endDate: { $ne: null, $lte: now },
      status: { $in: [MEMBERSHIP_STATUS.ACTIVE, MEMBERSHIP_STATUS.PAST_DUE] }
    })
      .limit(batchSize)
      .lean();

    for (const item of dueExpired) {
      // Atomic conditional guard so concurrent restarts / sweeps never double-downgrade
      const claimed = await UserMembership.findOneAndUpdate(
        {
          _id: item._id,
          tier: { $ne: MEMBERSHIP_TIERS.FREE },
          endDate: { $lte: now },
          status: { $in: [MEMBERSHIP_STATUS.ACTIVE, MEMBERSHIP_STATUS.PAST_DUE] }
        },
        {
          $set: {
            expiredFromTier: item.tier,
            previousTier: item.tier,
            tier: MEMBERSHIP_TIERS.FREE,
            plan: freePlan?._id || null,
            planNameSnapshot: freePlan?.name || 'Free',
            status: MEMBERSHIP_STATUS.EXPIRED,
            renewalStatus: 'none',
            autoRenew: false,
            cancelAtPeriodEnd: false,
            scheduledDowngradeTier: null,
            lastExpiryNotifiedAt: now,
            lastStatusCheckedAt: now
          }
        },
        { new: true }
      );

      if (!claimed) continue;
      expiredCount += 1;

      await SubscriptionLifecycleLog.create({
        user: item.user,
        membership: item._id,
        eventType: SUBSCRIPTION_LIFECYCLE_EVENTS.AUTO_DOWNGRADED_FREE,
        fromTier: item.tier,
        toTier: MEMBERSHIP_TIERS.FREE,
        billingCycle: item.billingCycle || 'monthly',
        source: 'scheduler',
        notes: `Automated expiry downgrade at ${now.toISOString()}; user history & invoices preserved.`
      });

      await createNotification({
        recipient: item.user,
        type: NOTIFICATION_TYPES.SYSTEM,
        title: 'Subscription Expired — Reverted to Free Plan',
        message: `Your ${String(item.tier).toUpperCase()} membership has expired. You are now on the Free plan while all your playlists, watch history, downloads, and invoices remain intact.`,
        link: '/subscription'
      }).catch(() => {});

      const user = await User.findById(item.user).select('name email').lean();
      if (user?.email) {
        await queueSubscriptionEmail({
          idempotencyKey: `expiry_${item._id}_${new Date(item.endDate).toISOString().slice(0, 10)}`,
          userId: item.user,
          toEmail: user.email,
          templateType: 'subscription_expired',
          payload: {
            userName: user.name,
            planName: item.planNameSnapshot || item.tier,
            billingCycle: item.billingCycle,
            expiryDate: item.endDate,
            summary: `Your ${String(item.tier).toUpperCase()} subscription reached its expiry date and was safely transitioned back to the Free tier.`
          }
        }).catch(() => {});
      }
    }

    // 2. Upcoming expiry reminder sweep
    const reminderHorizon = new Date(
      now.getTime() + config.subscriptions.reminderDaysBeforeExpiry * 24 * 60 * 60 * 1000
    );
    const recentlySentCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const soonExpiring = await UserMembership.find({
      tier: { $ne: MEMBERSHIP_TIERS.FREE },
      status: MEMBERSHIP_STATUS.ACTIVE,
      cancelAtPeriodEnd: false,
      endDate: { $gt: now, $lte: reminderHorizon },
      $or: [{ lastReminderSentAt: null }, { lastReminderSentAt: { $lte: recentlySentCutoff } }]
    })
      .limit(batchSize)
      .lean();

    for (const item of soonExpiring) {
      const claimed = await UserMembership.findOneAndUpdate(
        {
          _id: item._id,
          $or: [{ lastReminderSentAt: null }, { lastReminderSentAt: { $lte: recentlySentCutoff } }]
        },
        { $set: { lastReminderSentAt: now } }
      );
      if (!claimed) continue;
      reminderCount += 1;

      await createNotification({
        recipient: item.user,
        type: NOTIFICATION_TYPES.SYSTEM,
        title: 'Subscription Expiring Soon',
        message: `Your ${String(item.tier).toUpperCase()} membership ends on ${new Date(item.endDate).toDateString()}. Renew anytime to keep your premium benefits.`,
        link: '/subscription'
      }).catch(() => {});

      const user = await User.findById(item.user).select('name email').lean();
      if (user?.email) {
        await queueSubscriptionEmail({
          idempotencyKey: `reminder_${item._id}_${new Date(item.endDate).toISOString().slice(0, 10)}`,
          userId: item.user,
          toEmail: user.email,
          templateType: 'upcoming_expiry',
          payload: {
            userName: user.name,
            planName: item.planNameSnapshot || item.tier,
            billingCycle: item.billingCycle,
            expiryDate: item.endDate,
            summary: 'Your subscription will expire soon. Renew from your Subscription dashboard to avoid interruption.'
          }
        }).catch(() => {});
      }
    }

    // 3. Reconcile stale pending payments with Razorpay server API when configured
    const { reconcilePendingPayments } = require('./razorpay.service');
    await reconcilePendingPayments({ limit: 15 }).catch(() => {});

    // 4. Retry queued transactional emails when SMTP is configured
    await processPendingEmailJobs(20).catch(() => {});
  } finally {
    isSweepRunning = false;
  }

  return { expiredCount, reminderCount };
};

const startSubscriptionScheduler = () => {
  if (expiryTimer) return;
  const intervalMs = config.subscriptions.expirySweepIntervalMs;
  expiryTimer = setInterval(() => {
    runExpiryAndReminderSweep().catch((err) => {
      logger.error('Subscription lifecycle sweep error:', err.message);
    });
  }, intervalMs);

  // Run one initial non-blocking sweep 5 seconds after boot to catch expiries during downtime
  setTimeout(() => {
    runExpiryAndReminderSweep().catch(() => {});
  }, 5000).unref();

  logger.info(`Subscription lifecycle scheduler active (interval: ${Math.round(intervalMs / 1000)}s).`);
};

const stopSubscriptionScheduler = () => {
  if (expiryTimer) {
    clearInterval(expiryTimer);
    expiryTimer = null;
  }
};

module.exports = {
  runExpiryAndReminderSweep,
  startSubscriptionScheduler,
  stopSubscriptionScheduler
};
