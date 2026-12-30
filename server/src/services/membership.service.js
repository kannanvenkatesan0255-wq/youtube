/**
 * Membership & Subscription Plan Service
 * Manages configurable subscription tiers (Free, Bronze, Silver, Gold),
 * monthly/quarterly/yearly billing durations, entitlement matrices,
 * lifecycle logs, expiry fallback, upgrades, downgrades, and cancellations.
 */
const { MembershipPlan } = require('../models/MembershipPlan');
const { UserMembership } = require('../models/UserMembership');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const { SubscriptionLifecycleLog } = require('../models/SubscriptionLifecycleLog');
const User = require('../models/User');
const PlatformSetting = require('../models/PlatformSetting');
const {
  MEMBERSHIP_TIERS,
  MEMBERSHIP_STATUS,
  BILLING_CYCLES,
  SUBSCRIPTION_LIFECYCLE_EVENTS
} = require('../constants/appConstants');
const { ApiError } = require('../utils/apiError');

const TIER_RANK = Object.freeze({
  [MEMBERSHIP_TIERS.FREE]: 0,
  [MEMBERSHIP_TIERS.BRONZE]: 1,
  [MEMBERSHIP_TIERS.SILVER]: 2,
  [MEMBERSHIP_TIERS.GOLD]: 3
});

const DEFAULT_PLANS = [
  {
    tier: MEMBERSHIP_TIERS.FREE,
    name: 'Free',
    description: 'Standard VidTube access with 1 eligible video download per day and SD streaming.',
    priceInPaise: 0,
    currency: 'INR',
    billingCycleDays: 30,
    billingDurations: {
      monthly: { priceInPaise: 0, validityDays: 30, isEnabled: true },
      quarterly: { priceInPaise: 0, validityDays: 90, isEnabled: true },
      yearly: { priceInPaise: 0, validityDays: 365, isEnabled: true }
    },
    dailyDownloadLimit: 1, // Mandatory fixed 1 download per day
    monthlyDownloadLimit: 30,
    dailyWatchLimitMinutes: 120,
    maxConcurrentDownloads: 1,
    maxDevices: 1,
    maxStreamingQuality: '480p',
    allowedStreamingQualities: ['360p', '480p'],
    allowedQualities: ['360p', '480p'],
    premiumContentAccess: false,
    allowedContentTiers: ['free'],
    courseAccess: false,
    priorityAccess: false,
    adFree: false,
    fasterStreamingPriority: false,
    renewalPolicy: 'manual',
    upgradePolicy: 'immediate',
    downgradePolicy: 'end_of_period',
    features: [
      'Public videos up to 480p SD streaming',
      '120 mins/day configurable watch limit',
      '1 eligible video download per day (mandatory)',
      '1 active device'
    ],
    isRecommended: false,
    isActive: true,
    sortOrder: 0,
    isDefaultPlaceholder: false
  },
  {
    tier: MEMBERSHIP_TIERS.BRONZE,
    name: 'Bronze',
    description: 'Entry paid tier with HD 720p streaming, expanded downloads, and Bronze exclusives.',
    priceInPaise: 9900, // Configurable placeholder: ₹99/month
    currency: 'INR',
    billingCycleDays: 30,
    billingDurations: {
      monthly: { priceInPaise: 9900, validityDays: 30, isEnabled: true },
      quarterly: { priceInPaise: 26900, validityDays: 90, isEnabled: true },
      yearly: { priceInPaise: 99900, validityDays: 365, isEnabled: true }
    },
    dailyDownloadLimit: 5,
    monthlyDownloadLimit: 100,
    dailyWatchLimitMinutes: 300,
    maxConcurrentDownloads: 2,
    maxDevices: 2,
    maxStreamingQuality: '720p',
    allowedStreamingQualities: ['360p', '480p', '720p'],
    allowedQualities: ['360p', '480p', '720p'],
    premiumContentAccess: true,
    allowedContentTiers: ['free', 'bronze'],
    courseAccess: false,
    priorityAccess: false,
    adFree: false,
    fasterStreamingPriority: false,
    renewalPolicy: 'manual',
    upgradePolicy: 'immediate',
    downgradePolicy: 'end_of_period',
    features: [
      'Up to 720p HD streaming & offline downloads',
      'Bronze-tier exclusive videos included',
      'Configurable 300 mins/day watch limit',
      'Default configurable 5/day & 100/mo downloads on 2 devices'
    ],
    isRecommended: false,
    isActive: true,
    sortOrder: 1,
    isDefaultPlaceholder: true
  },
  {
    tier: MEMBERSHIP_TIERS.SILVER,
    name: 'Silver',
    description: 'Creator & frequent viewer plan with Full HD 1080p, ad-free entitlement, and premium courses.',
    priceInPaise: 19900, // Configurable placeholder: ₹199/month
    currency: 'INR',
    billingCycleDays: 30,
    billingDurations: {
      monthly: { priceInPaise: 19900, validityDays: 30, isEnabled: true },
      quarterly: { priceInPaise: 54900, validityDays: 90, isEnabled: true },
      yearly: { priceInPaise: 199900, validityDays: 365, isEnabled: true }
    },
    dailyDownloadLimit: 15,
    monthlyDownloadLimit: 300,
    dailyWatchLimitMinutes: 600,
    maxConcurrentDownloads: 3,
    maxDevices: 4,
    maxStreamingQuality: '1080p',
    allowedStreamingQualities: ['360p', '480p', '720p', '1080p'],
    allowedQualities: ['360p', '480p', '720p', '1080p'],
    premiumContentAccess: true,
    allowedContentTiers: ['free', 'bronze', 'silver'],
    courseAccess: true,
    priorityAccess: true,
    adFree: true,
    fasterStreamingPriority: true,
    renewalPolicy: 'auto_when_configured',
    upgradePolicy: 'immediate',
    downgradePolicy: 'end_of_period',
    features: [
      'Full HD 1080p streaming + priority content access',
      'Exclusive Premium Courses unlocked (Silver tier)',
      'Expanded streaming quality & multi-device offline access',
      'Default configurable 15/day & 300/mo downloads on 4 devices'
    ],
    isRecommended: true,
    isActive: true,
    sortOrder: 2,
    isDefaultPlaceholder: true
  },
  {
    tier: MEMBERSHIP_TIERS.GOLD,
    name: 'Gold',
    description: 'Ultimate all-access membership with unlimited daily watch time, adaptive Ultra/Auto quality, and all Gold courses.',
    priceInPaise: 39900, // Configurable placeholder: ₹399/month
    currency: 'INR',
    billingCycleDays: 30,
    billingDurations: {
      monthly: { priceInPaise: 39900, validityDays: 30, isEnabled: true },
      quarterly: { priceInPaise: 109900, validityDays: 90, isEnabled: true },
      yearly: { priceInPaise: 399900, validityDays: 365, isEnabled: true }
    },
    dailyDownloadLimit: 50,
    monthlyDownloadLimit: 1000,
    dailyWatchLimitMinutes: 0, // 0 = Unlimited
    maxConcurrentDownloads: 5,
    maxDevices: 6,
    maxStreamingQuality: 'auto',
    allowedStreamingQualities: ['360p', '480p', '720p', '1080p', 'auto'],
    allowedQualities: ['360p', '480p', '720p', '1080p', 'auto'],
    premiumContentAccess: true,
    allowedContentTiers: ['free', 'bronze', 'silver', 'gold'],
    courseAccess: true,
    priorityAccess: true,
    adFree: true,
    fasterStreamingPriority: true,
    renewalPolicy: 'auto_when_configured',
    upgradePolicy: 'immediate',
    downgradePolicy: 'end_of_period',
    features: [
      'Maximum Adaptive HLS & 1080p+ streaming priority',
      'Unlimited daily watch time + Gold-exclusive videos & courses',
      'Highest concurrent download & 6-device allowance',
      'Default configurable 50/day & 1000/mo downloads on 6 devices'
    ],
    isRecommended: false,
    isActive: true,
    sortOrder: 3,
    isDefaultPlaceholder: true
  }
];

let ensurePlansPromise = null;

/**
 * Resolve billing cycle price & validity days for any plan
 */
const getDurationPricing = (plan, billingCycle = BILLING_CYCLES.MONTHLY) => {
  const cycle = Object.values(BILLING_CYCLES).includes(String(billingCycle).toLowerCase())
    ? String(billingCycle).toLowerCase()
    : BILLING_CYCLES.MONTHLY;

  const durationCfg = plan?.billingDurations?.[cycle];
  if (durationCfg && durationCfg.priceInPaise !== undefined) {
    return {
      billingCycle: cycle,
      priceInPaise: Number(durationCfg.priceInPaise),
      validityDays: Number(durationCfg.validityDays) || (cycle === 'yearly' ? 365 : cycle === 'quarterly' ? 90 : 30),
      razorpayPlanId: durationCfg.razorpayPlanId || plan.razorpayPlanId || null,
      isEnabled: durationCfg.isEnabled !== false
    };
  }

  const multiplier = cycle === 'yearly' ? 12 : cycle === 'quarterly' ? 3 : 1;
  const fallbackDays = cycle === 'yearly' ? 365 : cycle === 'quarterly' ? 90 : plan.billingCycleDays || 30;
  return {
    billingCycle: cycle,
    priceInPaise: (Number(plan.priceInPaise) || 0) * multiplier,
    validityDays: fallbackDays,
    razorpayPlanId: plan.razorpayPlanId || null,
    isEnabled: true
  };
};

/**
 * Ensure the 4 standard tiers exist cleanly and migrate older plan docs missing new fields
 */
const ensureDefaultPlans = async () => {
  if (ensurePlansPromise) {
    return ensurePlansPromise;
  }

  ensurePlansPromise = (async () => {
    for (const planDef of DEFAULT_PLANS) {
      const rawDoc = await MembershipPlan.collection.findOne({ tier: planDef.tier });
      if (!rawDoc) {
        await MembershipPlan.create(planDef);
      } else {
        const patch = {};
        if (!rawDoc.billingDurations || (planDef.tier !== MEMBERSHIP_TIERS.FREE && !rawDoc.billingDurations?.yearly?.priceInPaise)) {
          patch.billingDurations = {
            monthly: {
              priceInPaise: rawDoc.priceInPaise ?? planDef.priceInPaise,
              validityDays: rawDoc.billingCycleDays ?? 30,
              razorpayPlanId: rawDoc.razorpayPlanId || null,
              isEnabled: true
            },
            quarterly: planDef.billingDurations.quarterly,
            yearly: planDef.billingDurations.yearly
          };
        }
        for (const key of [
          'dailyWatchLimitMinutes',
          'maxStreamingQuality',
          'allowedStreamingQualities',
          'premiumContentAccess',
          'allowedContentTiers',
          'courseAccess',
          'priorityAccess',
          'adFree',
          'fasterStreamingPriority',
          'isRecommended'
        ]) {
          if (rawDoc[key] === undefined) {
            patch[key] = planDef[key];
          }
        }
        if (rawDoc.tier === MEMBERSHIP_TIERS.FREE && rawDoc.dailyDownloadLimit !== 1) {
          patch.dailyDownloadLimit = 1;
        }
        if (Object.keys(patch).length > 0) {
          await MembershipPlan.updateOne({ _id: rawDoc._id }, { $set: patch });
        }
      }
    }
  })().finally(() => {
    ensurePlansPromise = null;
  });

  return ensurePlansPromise;
};

const listMembershipPlans = async ({ includeInactive = false } = {}) => {
  await ensureDefaultPlans();
  const query = includeInactive ? {} : { isActive: true };
  return MembershipPlan.find(query).sort({ sortOrder: 1 }).lean();
};

const getPlanByTier = async (tier) => {
  await ensureDefaultPlans();
  const normalized = String(tier || MEMBERSHIP_TIERS.FREE).toLowerCase().trim();
  const plan = await MembershipPlan.findOne({ tier: normalized }).lean();
  if (!plan) {
    throw new ApiError(404, `Membership plan '${tier}' not found.`);
  }
  return plan;
};

const getDownloadPolicySettings = async () => {
  const settings = await PlatformSetting.findOneAndUpdate(
    { key: 'platform_config' },
    { $setOnInsert: { key: 'platform_config' } },
    { upsert: true, new: true }
  ).lean();

  return settings;
};

/**
 * Resolve authoritative user membership and effective plan, handling billing expiry fallback
 */
const resolveEffectiveMembership = async (userId) => {
  await ensureDefaultPlans();

  let membership = await UserMembership.findOne({ user: userId });
  const freePlan = await MembershipPlan.findOne({ tier: MEMBERSHIP_TIERS.FREE }).lean();

  if (!membership) {
    membership = await UserMembership.findOneAndUpdate(
      { user: userId },
      {
        $setOnInsert: {
          user: userId,
          plan: freePlan?._id || null,
          planNameSnapshot: freePlan?.name || 'Free',
          tier: MEMBERSHIP_TIERS.FREE,
          billingCycle: BILLING_CYCLES.MONTHLY,
          status: MEMBERSHIP_STATUS.ACTIVE,
          startDate: new Date(),
          endDate: null
        }
      },
      { upsert: true, new: true }
    );
  }

  const now = new Date();
  let wasExpired = false;
  let previousPaidTier = null;

  if (
    membership.tier !== MEMBERSHIP_TIERS.FREE &&
    membership.endDate &&
    new Date(membership.endDate) <= now
  ) {
    previousPaidTier = membership.tier;
    wasExpired = true;

    const claimed = await UserMembership.findOneAndUpdate(
      {
        _id: membership._id,
        tier: { $ne: MEMBERSHIP_TIERS.FREE },
        endDate: { $lte: now }
      },
      {
        $set: {
          expiredFromTier: previousPaidTier,
          previousTier: previousPaidTier,
          tier: MEMBERSHIP_TIERS.FREE,
          plan: freePlan?._id || null,
          planNameSnapshot: freePlan?.name || 'Free',
          status: MEMBERSHIP_STATUS.EXPIRED,
          renewalStatus: 'none',
          cancelAtPeriodEnd: false,
          scheduledDowngradeTier: null,
          autoRenew: false,
          lastStatusCheckedAt: now
        }
      },
      { new: true }
    );

    if (claimed) {
      membership = claimed;
      await SubscriptionLifecycleLog.create({
        user: userId,
        membership: claimed._id,
        eventType: SUBSCRIPTION_LIFECYCLE_EVENTS.AUTO_DOWNGRADED_FREE,
        fromTier: previousPaidTier,
        toTier: MEMBERSHIP_TIERS.FREE,
        billingCycle: claimed.billingCycle || 'monthly',
        source: 'scheduler',
        notes: 'Expired billing window; gracefully transitioned to Free tier preserving all history.'
      });
    }
  }

  let effectiveTier = membership.tier;
  if (
    membership.tier !== MEMBERSHIP_TIERS.FREE &&
    ![MEMBERSHIP_STATUS.ACTIVE].includes(membership.status)
  ) {
    effectiveTier = MEMBERSHIP_TIERS.FREE;
  }

  const effectivePlan =
    (await MembershipPlan.findOne({ tier: effectiveTier }).lean()) || freePlan;

  if (effectivePlan.tier === MEMBERSHIP_TIERS.FREE) {
    effectivePlan.dailyDownloadLimit = 1;
  }

  return {
    membership: membership.toObject(),
    effectivePlan,
    effectiveTier: effectivePlan.tier,
    wasExpired,
    previousPaidTier,
    tierRank: TIER_RANK[effectivePlan.tier] ?? 0
  };
};

/**
 * Activate, upgrade, or renew membership immediately after verified Razorpay payment
 */
const activatePaidMembership = async ({
  userId,
  planTier,
  billingCycle = BILLING_CYCLES.MONTHLY,
  validityDays = null,
  paymentTransactionId,
  razorpaySubscriptionId = null,
  razorpayCustomerId = null,
  razorpayPlanId = null,
  source = 'checkout'
}) => {
  await ensureDefaultPlans();
  const plan = await MembershipPlan.findOne({ tier: planTier });
  if (!plan || !plan.isActive) {
    throw new ApiError(400, 'Target membership plan is unavailable.');
  }
  if (plan.tier === MEMBERSHIP_TIERS.FREE) {
    throw new ApiError(400, 'Free plan does not require payment activation.');
  }

  const durationCfg = getDurationPricing(plan, billingCycle);
  const effectiveDays = Number(validityDays) || durationCfg.validityDays || plan.billingCycleDays || 30;
  const now = new Date();
  const existing = await UserMembership.findOne({ user: userId });

  const previousTier = existing?.tier || MEMBERSHIP_TIERS.FREE;
  const prevRank = TIER_RANK[previousTier] ?? 0;
  const nextRank = TIER_RANK[plan.tier] ?? 0;

  let baseDate = now;
  let eventType = SUBSCRIPTION_LIFECYCLE_EVENTS.ACTIVATED;
  if (existing && existing.tier === plan.tier && existing.status === MEMBERSHIP_STATUS.ACTIVE && existing.endDate && new Date(existing.endDate) > now) {
    baseDate = new Date(existing.endDate);
    eventType = SUBSCRIPTION_LIFECYCLE_EVENTS.RENEWED;
  } else if (nextRank > prevRank && prevRank > 0) {
    eventType = SUBSCRIPTION_LIFECYCLE_EVENTS.UPGRADED;
  }

  const endDate = new Date(baseDate.getTime() + effectiveDays * 24 * 60 * 60 * 1000);
  const hasRazorpaySub = Boolean(razorpaySubscriptionId || existing?.razorpaySubscriptionId);

  const membership = await UserMembership.findOneAndUpdate(
    { user: userId },
    {
      $set: {
        plan: plan._id,
        planNameSnapshot: plan.name,
        previousTier,
        tier: plan.tier,
        billingCycle: durationCfg.billingCycle,
        status: MEMBERSHIP_STATUS.ACTIVE,
        startDate: now,
        endDate,
        nextRenewalDate: endDate,
        renewalStatus: hasRazorpaySub ? 'scheduled' : 'manual',
        autoRenew: hasRazorpaySub,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        cancellationReason: '',
        scheduledDowngradeTier: null,
        expiredFromTier: null,
        lastPayment: paymentTransactionId || null,
        razorpaySubscriptionId: razorpaySubscriptionId || existing?.razorpaySubscriptionId || null,
        razorpayCustomerId: razorpayCustomerId || existing?.razorpayCustomerId || null,
        razorpayPlanId: razorpayPlanId || durationCfg.razorpayPlanId || null,
        lastStatusCheckedAt: now
      }
    },
    { upsert: true, new: true }
  );

  await SubscriptionLifecycleLog.create({
    user: userId,
    membership: membership._id,
    eventType,
    fromTier: previousTier,
    toTier: plan.tier,
    billingCycle: durationCfg.billingCycle,
    source,
    transactionId: paymentTransactionId || null,
    notes: `Verified payment activated '${plan.name}' (${durationCfg.billingCycle}, ${effectiveDays}d) valid until ${endDate.toISOString()}.`
  });

  return {
    membership: membership.toObject(),
    plan: plan.toObject(),
    eventType,
    previousTier
  };
};

/**
 * Downgrade or cancel paid membership (preserves paid access through endDate unless immediate=true)
 */
const cancelOrDowngradeMembership = async ({
  userId,
  targetTier = MEMBERSHIP_TIERS.FREE,
  immediate = false,
  reason = ''
}) => {
  const normalizedTarget = String(targetTier || MEMBERSHIP_TIERS.FREE).toLowerCase().trim();
  if (!Object.values(MEMBERSHIP_TIERS).includes(normalizedTarget)) {
    throw new ApiError(400, 'Invalid target tier.');
  }

  await resolveEffectiveMembership(userId);
  const current = await UserMembership.findOne({ user: userId });

  if (!current || current.tier === MEMBERSHIP_TIERS.FREE) {
    throw new ApiError(400, 'You are already on the Free plan.');
  }

  if (TIER_RANK[normalizedTarget] >= TIER_RANK[current.tier]) {
    throw new ApiError(
      400,
      'Downgrade/cancellation only applies to a lower tier. Use checkout to upgrade.'
    );
  }

  const prevTier = current.tier;

  if (immediate) {
    const freePlan = await MembershipPlan.findOne({ tier: MEMBERSHIP_TIERS.FREE });
    current.expiredFromTier = prevTier;
    current.previousTier = prevTier;
    current.tier = MEMBERSHIP_TIERS.FREE;
    current.plan = freePlan?._id || null;
    current.planNameSnapshot = freePlan?.name || 'Free';
    current.status = MEMBERSHIP_STATUS.CANCELLED;
    current.renewalStatus = 'cancelled';
    current.cancelAtPeriodEnd = false;
    current.cancelledAt = new Date();
    current.cancellationReason = reason;
    current.scheduledDowngradeTier = null;
    current.autoRenew = false;
    current.endDate = new Date();
    current.nextRenewalDate = null;
    await current.save();

    await SubscriptionLifecycleLog.create({
      user: userId,
      membership: current._id,
      eventType: SUBSCRIPTION_LIFECYCLE_EVENTS.CANCELLED,
      fromTier: prevTier,
      toTier: MEMBERSHIP_TIERS.FREE,
      billingCycle: current.billingCycle,
      source: 'user',
      notes: reason || 'Immediate cancellation requested.'
    });
  } else {
    current.cancelAtPeriodEnd = true;
    current.cancelledAt = new Date();
    current.cancellationReason = reason;
    current.scheduledDowngradeTier = normalizedTarget;
    current.autoRenew = false;
    current.renewalStatus = 'cancelled';
    await current.save();

    await SubscriptionLifecycleLog.create({
      user: userId,
      membership: current._id,
      eventType:
        normalizedTarget === MEMBERSHIP_TIERS.FREE
          ? SUBSCRIPTION_LIFECYCLE_EVENTS.CANCELLED
          : SUBSCRIPTION_LIFECYCLE_EVENTS.DOWNGRADE_SCHEDULED,
      fromTier: prevTier,
      toTier: normalizedTarget,
      billingCycle: current.billingCycle,
      source: 'user',
      notes: `Scheduled at end of paid window (${current.endDate?.toISOString() || 'N/A'}).`
    });
  }

  return resolveEffectiveMembership(userId);
};

/**
 * Mark membership payment failure / refund fallback cleanly
 */
const handlePaymentRefundRevert = async ({ userId, reason = 'Payment refunded', transactionId = null }) => {
  const freePlan = await MembershipPlan.findOne({ tier: MEMBERSHIP_TIERS.FREE });
  const current = await UserMembership.findOne({ user: userId });
  if (!current) return null;

  const prevTier = current.tier;
  if (prevTier !== MEMBERSHIP_TIERS.FREE) {
    current.expiredFromTier = prevTier;
    current.previousTier = prevTier;
    current.tier = MEMBERSHIP_TIERS.FREE;
    current.plan = freePlan?._id || null;
    current.planNameSnapshot = freePlan?.name || 'Free';
    current.status = MEMBERSHIP_STATUS.CANCELLED;
    current.renewalStatus = 'cancelled';
    current.cancellationReason = reason;
    current.endDate = new Date();
    current.nextRenewalDate = null;
    current.cancelAtPeriodEnd = false;
    current.scheduledDowngradeTier = null;
    current.autoRenew = false;
    await current.save();

    await SubscriptionLifecycleLog.create({
      user: userId,
      membership: current._id,
      eventType: SUBSCRIPTION_LIFECYCLE_EVENTS.REFUNDED,
      fromTier: prevTier,
      toTier: MEMBERSHIP_TIERS.FREE,
      billingCycle: current.billingCycle,
      source: 'webhook',
      transactionId,
      notes: reason
    });
  }

  return current.toObject();
};

/**
 * Administrator: Update configurable plan limits, durations, entitlements, and pricing
 */
const adminUpdateMembershipPlan = async ({ tier, updates, adminId }) => {
  await ensureDefaultPlans();
  const normalized = String(tier || '').toLowerCase().trim();
  const plan = await MembershipPlan.findOne({ tier: normalized });
  if (!plan) {
    throw new ApiError(404, `Membership plan '${tier}' not found.`);
  }

  if (normalized === MEMBERSHIP_TIERS.FREE) {
    if (updates.dailyDownloadLimit !== undefined && Number(updates.dailyDownloadLimit) !== 1) {
      throw new ApiError(400, 'Free plan daily download limit is fixed at 1 per day.');
    }
    if (updates.priceInPaise !== undefined && Number(updates.priceInPaise) !== 0) {
      throw new ApiError(400, 'Free plan price must remain 0.');
    }
  }

  const allowedFields = [
    'name',
    'description',
    'priceInPaise',
    'currency',
    'billingCycleDays',
    'dailyDownloadLimit',
    'monthlyDownloadLimit',
    'dailyWatchLimitMinutes',
    'maxConcurrentDownloads',
    'maxDevices',
    'maxStreamingQuality',
    'allowedStreamingQualities',
    'allowedQualities',
    'premiumContentAccess',
    'allowedContentTiers',
    'courseAccess',
    'priorityAccess',
    'adFree',
    'fasterStreamingPriority',
    'renewalPolicy',
    'upgradePolicy',
    'downgradePolicy',
    'features',
    'isRecommended',
    'isActive',
    'razorpayPlanId',
    'isDefaultPlaceholder'
  ];

  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      plan[field] = updates[field];
    }
  }

  // Merge monthly / quarterly / yearly billing durations cleanly
  if (updates.billingDurations && typeof updates.billingDurations === 'object') {
    for (const cycle of Object.values(BILLING_CYCLES)) {
      if (updates.billingDurations[cycle]) {
        plan.billingDurations[cycle] = {
          ...(plan.billingDurations[cycle]?.toObject?.() || plan.billingDurations[cycle] || {}),
          ...updates.billingDurations[cycle]
        };
      }
    }
    // Keep top-level monthly price synced
    if (plan.billingDurations.monthly?.priceInPaise !== undefined) {
      plan.priceInPaise = Number(plan.billingDurations.monthly.priceInPaise);
    }
  } else if (updates.priceInPaise !== undefined && plan.billingDurations?.monthly) {
    plan.billingDurations.monthly.priceInPaise = Number(updates.priceInPaise);
  }

  if (plan.monthlyDownloadLimit < plan.dailyDownloadLimit) {
    throw new ApiError(
      400,
      'Monthly download limit must be greater than or equal to the daily download limit.'
    );
  }

  plan.updatedBy = adminId;
  if (
    normalized !== MEMBERSHIP_TIERS.FREE &&
    updates.isDefaultPlaceholder === undefined &&
    (updates.priceInPaise !== undefined ||
      updates.billingDurations !== undefined ||
      updates.dailyDownloadLimit !== undefined ||
      updates.monthlyDownloadLimit !== undefined)
  ) {
    plan.isDefaultPlaceholder = false;
  }

  await plan.save();
  return plan.toObject();
};

const adminAssignUserMembership = async ({
  userId,
  tier,
  billingCycle = BILLING_CYCLES.MONTHLY,
  durationDays = 30,
  status = MEMBERSHIP_STATUS.ACTIVE
}) => {
  await ensureDefaultPlans();
  const user = await User.findById(userId);
  if (!user) {
    throw new ApiError(404, 'User not found.');
  }

  const normalizedTier = String(tier || MEMBERSHIP_TIERS.FREE).toLowerCase().trim();
  const plan = await MembershipPlan.findOne({ tier: normalizedTier });
  if (!plan) {
    throw new ApiError(404, 'Target plan not found.');
  }

  const prev = await UserMembership.findOne({ user: userId }).lean();
  const now = new Date();
  const endDate =
    normalizedTier === MEMBERSHIP_TIERS.FREE
      ? null
      : new Date(now.getTime() + Math.max(1, Number(durationDays)) * 24 * 60 * 60 * 1000);

  const updated = await UserMembership.findOneAndUpdate(
    { user: userId },
    {
      $set: {
        plan: plan._id,
        planNameSnapshot: plan.name,
        previousTier: prev?.tier || MEMBERSHIP_TIERS.FREE,
        tier: normalizedTier,
        billingCycle,
        status,
        startDate: now,
        endDate,
        nextRenewalDate: endDate,
        cancelAtPeriodEnd: false,
        scheduledDowngradeTier: null,
        expiredFromTier: null,
        lastStatusCheckedAt: now
      }
    },
    { upsert: true, new: true }
  );

  await SubscriptionLifecycleLog.create({
    user: userId,
    membership: updated._id,
    eventType: SUBSCRIPTION_LIFECYCLE_EVENTS.ADMIN_OVERRIDE,
    fromTier: prev?.tier || MEMBERSHIP_TIERS.FREE,
    toTier: normalizedTier,
    billingCycle,
    source: 'admin',
    notes: `Administrator updated user tier to ${normalizedTier} (${status}).`
  });

  return updated.toObject();
};

const getUserPaymentHistory = async (userId, { page = 1, limit = 20 } = {}) => {
  const skip = (Math.max(1, Number(page)) - 1) * Math.min(50, Math.max(1, Number(limit)));
  const lim = Math.min(50, Math.max(1, Number(limit)));

  const [items, total] = await Promise.all([
    PaymentTransaction.find({ user: userId }).sort({ createdAt: -1 }).skip(skip).limit(lim).lean(),
    PaymentTransaction.countDocuments({ user: userId })
  ]);

  return { items, total, page: Number(page), limit: lim };
};

const getUserLifecycleLogs = async (userId, { page = 1, limit = 20 } = {}) => {
  const skip = (Math.max(1, Number(page)) - 1) * Math.min(50, Math.max(1, Number(limit)));
  const lim = Math.min(50, Math.max(1, Number(limit)));

  const [items, total] = await Promise.all([
    SubscriptionLifecycleLog.find({ user: userId }).sort({ createdAt: -1 }).skip(skip).limit(lim).lean(),
    SubscriptionLifecycleLog.countDocuments({ user: userId })
  ]);

  return { items, total, page: Number(page), limit: lim };
};

module.exports = {
  TIER_RANK,
  DEFAULT_PLANS,
  getDurationPricing,
  ensureDefaultPlans,
  listMembershipPlans,
  getPlanByTier,
  getDownloadPolicySettings,
  resolveEffectiveMembership,
  activatePaidMembership,
  cancelOrDowngradeMembership,
  handlePaymentRefundRevert,
  adminUpdateMembershipPlan,
  adminAssignUserMembership,
  getUserPaymentHistory,
  getUserLifecycleLogs
};
