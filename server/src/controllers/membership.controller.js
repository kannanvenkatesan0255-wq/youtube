/**
 * Membership, Subscription Lifecycle, Razorpay Billing & Invoice Controller
 */
const { ApiResponse } = require('../utils/apiResponse');
const { config } = require('../config/env');
const {
  listMembershipPlans,
  getDownloadPolicySettings,
  resolveEffectiveMembership,
  cancelOrDowngradeMembership,
  getUserPaymentHistory,
  getUserLifecycleLogs
} = require('../services/membership.service');
const { getQuotaSnapshot } = require('../services/quota.service');
const { getDailyWatchSnapshot } = require('../services/entitlement.service');
const {
  createRazorpayOrder,
  verifyCheckoutPayment,
  recordPaymentAttemptFailure,
  processWebhookEvent
} = require('../services/razorpay.service');
const {
  listUserInvoices,
  getInvoiceForDownload
} = require('../services/invoice.service');
const { USER_ROLES } = require('../constants/appConstants');

/**
 * GET /api/memberships/plans
 */
const getPlans = async (req, res, next) => {
  try {
    const [plans, policy] = await Promise.all([
      listMembershipPlans({ includeInactive: false }),
      getDownloadPolicySettings()
    ]);

    return res.status(200).json(
      ApiResponse.success(
        {
          plans,
          razorpayConfigured: config.razorpay.isConfigured,
          razorpayTestMode: config.razorpay.isTestMode,
          razorpayKeyId: config.razorpay.isConfigured ? config.razorpay.keyId : null,
          smtpConfigured: config.smtp.isConfigured,
          adSystemEnabled: Boolean(policy?.adSystemEnabled),
          requirePlanConfirmationBeforePurchase: Boolean(policy?.requirePlanConfirmationBeforePurchase)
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

    const [quota, watchSnapshot] = await Promise.all([
      getQuotaSnapshot({
        userId: req.user._id,
        plan: resolved.effectivePlan,
        policy
      }),
      getDailyWatchSnapshot({
        userId: req.user._id,
        plan: resolved.effectivePlan,
        policy
      })
    ]);

    return res.status(200).json(
      ApiResponse.success(
        {
          membership: resolved.membership,
          plan: resolved.effectivePlan,
          effectiveTier: resolved.effectiveTier,
          wasExpired: resolved.wasExpired,
          previousPaidTier: resolved.previousPaidTier,
          quota,
          watchSnapshot,
          entitlements: {
            maxStreamingQuality: resolved.effectivePlan.maxStreamingQuality || '480p',
            allowedStreamingQualities: resolved.effectivePlan.allowedStreamingQualities || ['360p', '480p'],
            premiumContentAccess: Boolean(resolved.effectivePlan.premiumContentAccess),
            allowedContentTiers: resolved.effectivePlan.allowedContentTiers || ['free'],
            courseAccess: Boolean(resolved.effectivePlan.courseAccess),
            priorityAccess: Boolean(resolved.effectivePlan.priorityAccess),
            adFree: Boolean(policy?.adSystemEnabled && resolved.effectivePlan.adFree),
            adSystemEnabled: Boolean(policy?.adSystemEnabled),
            fasterStreamingPriority: Boolean(resolved.effectivePlan.fasterStreamingPriority),
            dailyWatchLimitMinutes: Number(resolved.effectivePlan.dailyWatchLimitMinutes) || 0
          },
          razorpayConfigured: config.razorpay.isConfigured,
          razorpayTestMode: config.razorpay.isTestMode
        },
        'Active membership and entitlements retrieved.'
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
    const { tier, billingCycle = 'monthly', enableAutoRenew = false } = req.body;
    const orderData = await createRazorpayOrder({
      user: req.user,
      targetTier: tier,
      billingCycle,
      enableAutoRenew: Boolean(enableAutoRenew)
    });

    return res.status(201).json(
      ApiResponse.created(orderData, 'Razorpay payment session created successfully.')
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
    const {
      razorpay_order_id,
      razorpay_subscription_id,
      razorpay_payment_id,
      razorpay_signature
    } = req.body;

    const result = await verifyCheckoutPayment({
      userId: req.user._id,
      razorpayOrderId: razorpay_order_id,
      razorpaySubscriptionId: razorpay_subscription_id,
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
 * POST /api/memberships/orders/fail
 */
const recordOrderFailure = async (req, res, next) => {
  try {
    const { razorpay_order_id, status = 'failed', reason = '' } = req.body || {};
    const tx = await recordPaymentAttemptFailure({
      userId: req.user._id,
      razorpayOrderId: razorpay_order_id,
      status,
      reason
    });
    return res.status(200).json(
      ApiResponse.success({ transaction: tx }, 'Payment attempt recorded.')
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
          : 'Subscription will remain active until the end of the current billing period.'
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
      ApiResponse.success(result, 'Subscription downgrade scheduled.')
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
 * GET /api/memberships/lifecycle
 */
const getMyLifecycleHistory = async (req, res, next) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const result = await getUserLifecycleLogs(req.user._id, { page, limit });
    return res.status(200).json(
      ApiResponse.success(result, 'Subscription lifecycle log retrieved.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/memberships/invoices
 */
const getMyInvoices = async (req, res, next) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const result = await listUserInvoices(req.user._id, { page, limit });
    return res.status(200).json(
      ApiResponse.success(result, 'Invoices retrieved successfully.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/memberships/invoices/:invoiceId/pdf
 */
const downloadInvoicePdf = async (req, res, next) => {
  try {
    const isAdmin = [USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN].includes(req.user.role);
    const { invoice, pdfBuffer } = await getInvoiceForDownload({
      invoiceId: req.params.invoiceId,
      userId: req.user._id,
      isAdmin
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.status(200).send(pdfBuffer);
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
    if (!req.rawBody) {
      return next(new ApiError(400, 'Raw request body is required for webhook signature verification.'));
    }
    const rawBody = req.rawBody;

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
  recordOrderFailure,
  cancelMembership,
  downgradeMembership,
  getMyPayments,
  getMyLifecycleHistory,
  getMyInvoices,
  downloadInvoicePdf,
  handleRazorpayWebhook
};
