/**
 * Membership & Billing Controller
 * Handles subscription plans, active user membership, Razorpay order creation,
 * signature verification, webhooks, downgrades, cancellations, and billing history.
 */
const { ApiResponse } = require('../utils/apiResponse');
const { config } = require('../config/env');
const {
  listMembershipPlans,
  getDownloadPolicySettings,
  resolveEffectiveMembership,
  cancelOrDowngradeMembership,
  getUserPaymentHistory
} = require('../services/membership.service');
const { getQuotaSnapshot } = require('../services/quota.service');
const {
  createRazorpayOrder,
  verifyCheckoutPayment,
  processWebhookEvent
} = require('../services/razorpay.service');

/**
 * GET /api/memberships/plans
 */
const getPlans = async (req, res, next) => {
  try {
    const plans = await listMembershipPlans({ includeInactive: false });
    return res.status(200).json(
      ApiResponse.success(
        {
          plans,
          razorpayConfigured: config.razorpay.isConfigured,
          razorpayKeyId: config.razorpay.isConfigured ? config.razorpay.keyId : null
        },
        'Membership plans retrieved successfully.'
      )
    );
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/memberships/me
 */
const getMyMembership = async (req, res, next) => {
  try {
    const [resolved, policy] = await Promise.all([
      resolveEffectiveMembership(req.user._id),
      getDownloadPolicySettings()
    ]);

    const quota = await getQuotaSnapshot({
      userId: req.user._id,
      plan: resolved.effectivePlan,
      policy
    });

    return res.status(200).json(
      ApiResponse.success(
        {
          membership: resolved.membership,
          plan: resolved.effectivePlan,
          effectiveTier: resolved.effectiveTier,
          wasExpired: resolved.wasExpired,
          previousPaidTier: resolved.previousPaidTier,
          quota,
          razorpayConfigured: config.razorpay.isConfigured
        },
        'Active membership and download quota retrieved.'
      )
    );
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/memberships/orders
 */
const createOrder = async (req, res, next) => {
  try {
    const { tier } = req.body;
    const orderData = await createRazorpayOrder({
      user: req.user,
      targetTier: tier
    });

    return res.status(201).json(
      ApiResponse.created(orderData, 'Razorpay order created successfully.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/memberships/verify
 */
const verifyPayment = async (req, res, next) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    const result = await verifyCheckoutPayment({
      userId: req.user._id,
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature
    });

    return res.status(200).json(
      ApiResponse.success(result, 'Payment verified and subscription activated.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/memberships/cancel
 */
const cancelMembership = async (req, res, next) => {
  try {
    const { immediate = false, reason = '' } = req.body || {};
    const result = await cancelOrDowngradeMembership({
      userId: req.user._id,
      targetTier: 'free',
      immediate: Boolean(immediate),
      reason
    });

    return res.status(200).json(
      ApiResponse.success(
        result,
        immediate
          ? 'Subscription cancelled immediately and reverted to Free plan.'
          : 'Subscription will cancel at the end of the current billing period.'
      )
    );
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/memberships/downgrade
 */
const downgradeMembership = async (req, res, next) => {
  try {
    const { targetTier = 'free', immediate = false, reason = '' } = req.body || {};
    const result = await cancelOrDowngradeMembership({
      userId: req.user._id,
      targetTier,
      immediate: Boolean(immediate),
      reason
    });

    return res.status(200).json(
      ApiResponse.success(result, 'Subscription downgrade updated.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/memberships/payments
 */
const getMyPayments = async (req, res, next) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const result = await getUserPaymentHistory(req.user._id, { page, limit });
    return res.status(200).json(
      ApiResponse.success(result, 'Payment history retrieved successfully.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/webhooks/razorpay
 */
const handleRazorpayWebhook = async (req, res, next) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const eventIdHeader = req.headers['x-razorpay-event-id'];
    const rawBody = req.rawBody || JSON.stringify(req.body || {});

    const result = await processWebhookEvent({
      rawBody,
      signature,
      eventIdHeader
    });

    return res.status(200).json(
      ApiResponse.success(result, 'Webhook processed.')
    );
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getPlans,
  getMyMembership,
  createOrder,
  verifyPayment,
  cancelMembership,
  downgradeMembership,
  getMyPayments,
  handleRazorpayWebhook
};
