/**
 * Membership & Subscription Plan Service
 * Manages configurable subscription tiers (Free, Bronze, Silver, Gold),
 * lifecycle state transitions, expiry fallback, upgrades, downgrades, and cancellations.
 */
const { MembershipPlan } = require('../models/MembershipPlan');
const { UserMembership } = require('../models/UserMembership');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const User = require('../models/User');
const PlatformSetting = require('../models/PlatformSetting');
const {
  MEMBERSHIP_TIERS,
  MEMBERSHIP_STATUS,
  USER_ROLES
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
    description: 'Standard VidTube access with 1 eligible video download per day.',
    priceInPaise: 0,
    currency: 'INR',
    billingCycleDays: 30,
    dailyDownloadLimit: 1, // Mandatory fixed 1 download per day
    monthlyDownloadLimit: 30,
    maxConcurrentDownloads: 1,
    maxDevices: 1,
    allowedQualities: ['360p', '480p'],
    features: [
      '1 eligible video download per day (mandatory)',
      'Up to 480p SD download quality',
      '1 active device',
      'Standard download queue'
    ],
    isActive: true,
    sortOrder: 0,
    isDefaultPlaceholder: false
  },
  {
    tier: MEMBERSHIP_TIERS.BRONZE,
    name: 'Bronze',
    description: 'Entry paid tier with expanded daily & monthly video download quotas.',
    priceInPaise: 9900, // Configurable placeholder: ₹99/month
    currency: 'INR',
    billingCycleDays: 30,
    dailyDownloadLimit: 5,
    monthlyDownloadLimit: 100,
    maxConcurrentDownloads: 2,
    maxDevices: 2,
    allowedQualities: ['360p', '480p', '720p'],
    features: [
      'Configurable daily & monthly HD quotas (default: 5/day, 100/month)',
      'Up to 720p HD download quality',
      'Up to 2 registered devices',
      'Up to 2 concurrent downloads'
    ],
    isActive: true,
    sortOrder: 1,
    isDefaultPlaceholder: true
  },
  {
    tier: MEMBERSHIP_TIERS.SILVER,
    name: 'Silver',
    description: 'Creator & frequent viewer plan with Full HD offline downloads.',
    priceInPaise: 19900, // Configurable placeholder: ₹199/month
    currency: 'INR',
    billingCycleDays: 30,
    dailyDownloadLimit: 15,
    monthlyDownloadLimit: 300,
    maxConcurrentDownloads: 3,
    maxDevices: 4,
    allowedQualities: ['360p', '480p', '720p', '1080p'],
    features: [
      'Configurable daily & monthly Full HD quotas (default: 15/day, 300/month)',
      'Up to 1080p Full HD download quality',
      'Up to 4 registered devices',
      'Up to 3 concurrent downloads'
    ],
    isActive: true,
    sortOrder: 2,
    isDefaultPlaceholder: true
  },
  {
    tier: MEMBERSHIP_TIERS.GOLD,
    name: 'Gold',
    description: 'Power tier with maximum download bandwidth, devices, and concurrency.',
    priceInPaise: 39900, // Configurable placeholder: ₹399/month
    currency: 'INR',
    billingCycleDays: 30,
    dailyDownloadLimit: 50,
    monthlyDownloadLimit: 1000,
    maxConcurrentDownloads: 5,
    maxDevices: 6,
    allowedQualities: ['360p', '480p', '720p', '1080p', 'auto'],
    features: [
      'Configurable maximum quotas (default: 50/day, 1000/month)',
      'All available qualities up to highest source resolution',
      'Up to 6 registered devices',
      'Up to 5 concurrent downloads'
    ],
    isActive: true,
    sortOrder: 3,
    isDefaultPlaceholder: true
  }
];

let ensurePlansPromise = null;

/**
 * Ensure the 4 standard tiers exist in MongoDB (idempotent upsert by tier)
 */
const ensureDefaultPlans = async () => {
  if (ensurePlansPromise) {
    return ensurePlansPromise;
  }

  ensurePlansPromise = (async () => {
    for (const planDef of DEFAULT_PLANS) {
      await MembershipPlan.findOneAndUpdate(
        { tier: planDef.tier },
        { $setOnInsert: planDef },
        { upsert: true, new: true }
      );
    }

    // Also guarantee Free tier stays pinned to 1 download/day if someone modified DB directly
    await MembershipPlan.updateOne(
      { tier: MEMBERSHIP_TIERS.FREE, dailyDownloadLimit: { $ne: 1 } },
      { $set: { dailyDownloadLimit: 1 } }
    );
  })().finally(() => {
    ensurePlansPromise = null;
  });

  return ensurePlansPromise;
};

/**
 * Retrieve all configured membership plans
 */
const listMembershipPlans = async ({ includeInactive = false } = {}) => {
  await ensureDefaultPlans();
  const query = includeInactive ? {} : { isActive: true };
  return MembershipPlan.find(query).sort({ sortOrder: 1 }).lean();
};

/**
 * Get single plan by tier
 */
const getPlanByTier = async (tier) => {
  await ensureDefaultPlans();
  const normalized = String(tier || MEMBERSHIP_TIERS.FREE).toLowerCase().trim();
  const plan = await MembershipPlan.findOne({ tier: normalized }).lean();
  if (!plan) {
    throw new ApiError(404, `Membership plan '${tier}' not found.`);
  }
  return plan;
};

/**
 * Ensure platform download settings exist
 */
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
    membership = await UserMembership.create({
      user: userId,
      plan: freePlan?._id || null,
      tier: MEMBERSHIP_TIERS.FREE,
      status: MEMBERSHIP_STATUS.ACTIVE,
      startDate: new Date(),
      endDate: null
    });
  }

  const now = new Date();
  let wasExpired = false;
  let previousPaidTier = null;

  // Check if paid tier billing period has elapsed
  if (
    membership.tier !== MEMBERSHIP_TIERS.FREE &&
    membership.endDate &&
    new Date(membership.endDate) <= now
  ) {
    previousPaidTier = membership.tier;
    wasExpired = true;

    const fallbackTier =
      membership.scheduledDowngradeTier && membership.scheduledDowngradeTier !== membership.tier
        ? MEMBERSHIP_TIERS.FREE // Downgrades to unpaid tier revert to Free unless renewed via payment
        : MEMBERSHIP_TIERS.FREE;

    membership.expiredFromTier = previousPaidTier;
    membership.tier = fallbackTier;
    membership.plan = freePlan?._id || null;
    membership.status = MEMBERSHIP_STATUS.EXPIRED;
    membership.cancelAtPeriodEnd = false;
    membership.scheduledDowngradeTier = null;
    membership.autoRenew = false;
    membership.lastStatusCheckedAt = now;
    await membership.save();
  }

  // Determine effective plan strictly from current authoritative tier & active state
  let effectiveTier = membership.tier;
  if (
    membership.tier !== MEMBERSHIP_TIERS.FREE &&
    ![MEMBERSHIP_STATUS.ACTIVE].includes(membership.status)
  ) {
    effectiveTier = MEMBERSHIP_TIERS.FREE;
  }

  const effectivePlan =
    (await MembershipPlan.findOne({ tier: effectiveTier }).lean()) || freePlan;

  // Guard mandatory Free daily rule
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
 * Activate or upgrade membership immediately after verified Razorpay payment
 */
const activatePaidMembership = async ({
  userId,
  planTier,
  paymentTransactionId,
  razorpaySubscriptionId = null,
  razorpayCustomerId = null
}) => {
  await ensureDefaultPlans();
  const plan = await MembershipPlan.findOne({ tier: planTier });
  if (!plan || !plan.isActive) {
    throw new ApiError(400, 'Target membership plan is unavailable.');
  }
  if (plan.tier === MEMBERSHIP_TIERS.FREE) {
    throw new ApiError(400, 'Free plan does not require payment activation.');
  }

  const now = new Date();
  const existing = await UserMembership.findOne({ user: userId });

  // Extend from current endDate only when renewing the SAME active paid plan before expiry
  let baseDate = now;
  if (
    existing &&
    existing.tier === plan.tier &&
    existing.status === MEMBERSHIP_STATUS.ACTIVE &&
    existing.endDate &&
    new Date(existing.endDate) > now
  ) {
    baseDate = new Date(existing.endDate);
  }

  const endDate = new Date(baseDate.getTime() + plan.billingCycleDays * 24 * 60 * 60 * 1000);

  const membership = await UserMembership.findOneAndUpdate(
    { user: userId },
    {
      $set: {
        plan: plan._id,
        tier: plan.tier,
        status: MEMBERSHIP_STATUS.ACTIVE,
        startDate: now,
        endDate,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        cancellationReason: '',
        scheduledDowngradeTier: null,
        expiredFromTier: null,
        lastPayment: paymentTransactionId || null,
        razorpaySubscriptionId: razorpaySubscriptionId || existing?.razorpaySubscriptionId || null,
        razorpayCustomerId: razorpayCustomerId || existing?.razorpayCustomerId || null,
        lastStatusCheckedAt: now
      }
    },
    { upsert: true, new: true }
  );

  return {
    membership: membership.toObject(),
    plan: plan.toObject()
  };
};

/**
 * Downgrade or cancel paid membership at period end (retains access until endDate, or immediate Free fallback)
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

  const resolved = await resolveEffectiveMembership(userId);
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

  if (immediate) {
    const freePlan = await MembershipPlan.findOne({ tier: MEMBERSHIP_TIERS.FREE });
    current.expiredFromTier = current.tier;
    current.tier = MEMBERSHIP_TIERS.FREE;
    current.plan = freePlan?._id || null;
    current.status = MEMBERSHIP_STATUS.CANCELLED;
    current.cancelAtPeriodEnd = false;
    current.cancelledAt = new Date();
    current.cancellationReason = reason;
    current.scheduledDowngradeTier = null;
    current.endDate = new Date();
    await current.save();
  } else {
    current.cancelAtPeriodEnd = normalizedTarget === MEMBERSHIP_TIERS.FREE;
    current.cancelledAt = new Date();
    current.cancellationReason = reason;
    current.scheduledDowngradeTier = normalizedTarget;
    current.autoRenew = false;
    await current.save();
  }

  return resolveEffectiveMembership(userId);
};

/**
 * Mark membership payment failure / refund fallback cleanly
 */
const handlePaymentRefundRevert = async ({ userId, reason = 'Payment refunded' }) => {
  const freePlan = await MembershipPlan.findOne({ tier: MEMBERSHIP_TIERS.FREE });
  const current = await UserMembership.findOne({ user: userId });
  if (!current) return null;

  if (current.tier !== MEMBERSHIP_TIERS.FREE) {
    current.expiredFromTier = current.tier;
    current.tier = MEMBERSHIP_TIERS.FREE;
    current.plan = freePlan?._id || null;
    current.status = MEMBERSHIP_STATUS.CANCELLED;
    current.cancellationReason = reason;
    current.endDate = new Date();
    current.cancelAtPeriodEnd = false;
    current.scheduledDowngradeTier = null;
    await current.save();
  }

  return current.toObject();
};

/**
 * Administrator: Update configurable plan limits and pricing (protected by ADMIN/SUPER_ADMIN)
 */
const adminUpdateMembershipPlan = async ({ tier, updates, adminId }) => {
  await ensureDefaultPlans();
  const normalized = String(tier || '').toLowerCase().trim();
  const plan = await MembershipPlan.findOne({ tier: normalized });
  if (!plan) {
    throw new ApiError(404, `Membership plan '${tier}' not found.`);
  }

  // Guard: Free plan MUST strictly remain 1 eligible download/day and 0 price
  if (normalized === MEMBERSHIP_TIERS.FREE) {
    if (
      updates.dailyDownloadLimit !== undefined &&
      Number(updates.dailyDownloadLimit) !== 1
    ) {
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
    'maxConcurrentDownloads',
    'maxDevices',
    'allowedQualities',
    'features',
    'isActive',
    'razorpayPlanId',
    'isDefaultPlaceholder'
  ];

  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      plan[field] = updates[field];
    }
  }

  if (plan.monthlyDownloadLimit < plan.dailyDownloadLimit) {
    throw new ApiError(
      400,
      'Monthly download limit must be greater than or equal to the daily download limit.'
    );
  }

  plan.updatedBy = adminId;
  // Clear placeholder flag if admin updated paid limits/price explicitly unless forced true
  if (
    normalized !== MEMBERSHIP_TIERS.FREE &&
    updates.isDefaultPlaceholder === undefined &&
    (updates.priceInPaise !== undefined ||
      updates.dailyDownloadLimit !== undefined ||
      updates.monthlyDownloadLimit !== undefined)
  ) {
    plan.isDefaultPlaceholder = false;
  }

  await plan.save();
  return plan.toObject();
};

/**
 * Administrator: Override or grant user membership (with audit trail)
 */
const adminAssignUserMembership = async ({ userId, tier, durationDays = 30, status = MEMBERSHIP_STATUS.ACTIVE }) => {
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
        tier: normalizedTier,
        status,
        startDate: now,
        endDate,
        cancelAtPeriodEnd: false,
        scheduledDowngradeTier: null,
        expiredFromTier: null,
        lastStatusCheckedAt: now
      }
    },
    { upsert: true, new: true }
  );

  return updated.toObject();
};

/**
 * Fetch user's Razorpay payment transaction history
 */
const getUserPaymentHistory = async (userId, { page = 1, limit = 20 } = {}) => {
  const skip = (Math.max(1, Number(page)) - 1) * Math.min(50, Math.max(1, Number(limit)));
  const lim = Math.min(50, Math.max(1, Number(limit)));

  const [items, total] = await Promise.all([
    PaymentTransaction.find({ user: userId })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(lim)
      .lean(),
    PaymentTransaction.countDocuments({ user: userId })
  ]);

  return { items, total, page: Number(page), limit: lim };
};

module.exports = {
  TIER_RANK,
  DEFAULT_PLANS,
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
  getUserPaymentHistory
};
