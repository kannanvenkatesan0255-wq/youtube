/**
 * Razorpay Payment & Webhook Verification Service
 * Genuine Razorpay SDK order creation, HMAC-SHA256 signature verification,
 * idempotent webhook processing, and payment-backed subscription activation.
 * Never simulates fake payments when Razorpay credentials are absent.
 */
const crypto = require('crypto');
const Razorpay = require('razorpay');
const { config } = require('../config/env');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const { WebhookEvent } = require('../models/WebhookEvent');
const { MEMBERSHIP_TIERS, PAYMENT_STATUS } = require('../constants/appConstants');
const {
  TIER_RANK,
  getPlanByTier,
  resolveEffectiveMembership,
  activatePaidMembership,
  handlePaymentRefundRevert
} = require('./membership.service');
const { ApiError } = require('../utils/apiError');

let customClientOverride = null;

/**
 * Allow automated test suites to inject a deterministic Razorpay SDK stub
 * without bypassing production HMAC verification logic.
 */
const _setRazorpayClientForTest = (client) => {
  customClientOverride = client;
};

/**
 * Obtain configured Razorpay instance or reject cleanly with 503
 */
const getRazorpayClient = ({ keyIdOverride, keySecretOverride } = {}) => {
  if (customClientOverride) {
    return customClientOverride;
  }
  const keyId = keyIdOverride || config.razorpay.keyId;
  const keySecret = keySecretOverride || config.razorpay.keySecret;

  if (!keyId || !keySecret) {
    throw new ApiError(
      503,
      'Razorpay payment gateway is not configured on this server. Administrator must configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'
    );
  }

  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret
  });
};

/**
 * Timing-safe hex HMAC SHA-256 signature verification
 */
const verifyHmacSignature = (payload, signature, secret) => {
  if (!payload || !signature || !secret) {
    return false;
  }
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const sigBuf = Buffer.from(String(signature), 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
};

/**
 * Create a Razorpay checkout order for subscribing, upgrading, or renewing a paid tier
 */
const createRazorpayOrder = async ({ user, targetTier }) => {
  const normalizedTier = String(targetTier || '').toLowerCase().trim();
  if (
    !Object.values(MEMBERSHIP_TIERS).includes(normalizedTier) ||
    normalizedTier === MEMBERSHIP_TIERS.FREE
  ) {
    throw new ApiError(400, 'Please select a valid paid membership tier (Bronze, Silver, or Gold).');
  }

  const plan = await getPlanByTier(normalizedTier);
  if (!plan.isActive || plan.priceInPaise <= 0) {
    throw new ApiError(400, 'Selected subscription plan is not available for purchase.');
  }

  const current = await resolveEffectiveMembership(user._id);
  const currentRank = TIER_RANK[current.effectiveTier] ?? 0;
  const targetRank = TIER_RANK[normalizedTier] ?? 0;

  let actionType = 'subscribe';
  if (current.effectiveTier === normalizedTier) {
    actionType = 'renew';
  } else if (targetRank > currentRank && currentRank > 0) {
    actionType = 'upgrade';
  } else if (targetRank < currentRank) {
    throw new ApiError(
      400,
      `Cannot purchase lower tier '${normalizedTier}' while '${current.effectiveTier}' is active. Use downgrade scheduling instead.`
    );
  }

  const razorpay = getRazorpayClient();
  const receipt = `vt_${user._id.toString().slice(-8)}_${Date.now()}`;

  let order;
  try {
    order = await razorpay.orders.create({
      amount: plan.priceInPaise,
      currency: plan.currency || 'INR',
      receipt,
      notes: {
        userId: user._id.toString(),
        targetTier: normalizedTier,
        actionType
      }
    });
  } catch (err) {
    throw new ApiError(
      err.statusCode || 502,
      `Unable to create Razorpay order: ${err?.error?.description || err.message}`
    );
  }

  const transaction = await PaymentTransaction.create({
    user: user._id,
    membership: current.membership._id,
    planTier: normalizedTier,
    previousTier: current.effectiveTier,
    actionType,
    razorpayOrderId: order.id,
    amountInPaise: order.amount ?? plan.priceInPaise,
    currency: order.currency || plan.currency || 'INR',
    status: PAYMENT_STATUS.CREATED,
    receipt,
    metadata: {
      billingCycleDays: plan.billingCycleDays,
      dailyDownloadLimit: plan.dailyDownloadLimit,
      monthlyDownloadLimit: plan.monthlyDownloadLimit
    }
  });

  return {
    orderId: order.id,
    amount: order.amount ?? plan.priceInPaise,
    currency: order.currency || plan.currency || 'INR',
    receipt,
    keyId: config.razorpay.keyId,
    plan: {
      tier: plan.tier,
      name: plan.name,
      billingCycleDays: plan.billingCycleDays,
      dailyDownloadLimit: plan.dailyDownloadLimit,
      monthlyDownloadLimit: plan.monthlyDownloadLimit
    },
    actionType,
    transactionId: transaction._id
  };
};

/**
 * Verify Razorpay checkout payment signature and activate membership
 */
const verifyCheckoutPayment = async ({
  userId,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  secretOverride
}) => {
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    throw new ApiError(400, 'Missing required Razorpay verification parameters.');
  }

  const secret = secretOverride || config.razorpay.keySecret;
  if (!secret) {
    throw new ApiError(503, 'Razorpay secret is not configured on the server.');
  }

  const tx = await PaymentTransaction.findOne({ razorpayOrderId });
  if (!tx) {
    throw new ApiError(404, 'Payment order record not found.');
  }

  // Enforce ownership: another user cannot claim someone else's Razorpay order
  if (tx.user.toString() !== userId.toString()) {
    throw new ApiError(403, 'You are not authorized to verify this payment order.');
  }

  // Idempotent return if this exact payment was already verified and captured
  if (tx.status === PAYMENT_STATUS.CAPTURED && tx.razorpayPaymentId === razorpayPaymentId) {
    const resolved = await resolveEffectiveMembership(userId);
    return {
      verified: true,
      idempotent: true,
      transaction: tx.toObject(),
      membership: resolved.membership,
      plan: resolved.effectivePlan
    };
  }

  if (tx.status === PAYMENT_STATUS.REFUNDED) {
    throw new ApiError(400, 'This transaction has already been refunded.');
  }

  const signaturePayload = `${razorpayOrderId}|${razorpayPaymentId}`;
  const isValid = verifyHmacSignature(signaturePayload, razorpaySignature, secret);

  if (!isValid) {
    tx.status = PAYMENT_STATUS.FAILED;
    tx.failureReason = 'Invalid Razorpay HMAC payment signature.';
    await tx.save();
    throw new ApiError(400, 'Payment verification failed: invalid signature.');
  }

  // Verify plan integrity matches charged order amount
  const plan = await getPlanByTier(tx.planTier);
  if (Number(tx.amountInPaise) !== Number(plan.priceInPaise)) {
    tx.status = PAYMENT_STATUS.FAILED;
    tx.failureReason = 'Order amount mismatch with current plan pricing.';
    await tx.save();
    throw new ApiError(400, 'Payment verification failed: order amount mismatch.');
  }

  tx.razorpayPaymentId = razorpayPaymentId;
  tx.razorpaySignature = razorpaySignature;
  tx.status = PAYMENT_STATUS.CAPTURED;
  tx.verifiedVia = 'checkout_verify';
  tx.capturedAt = new Date();
  await tx.save();

  const activated = await activatePaidMembership({
    userId,
    planTier: tx.planTier,
    paymentTransactionId: tx._id
  });

  return {
    verified: true,
    idempotent: false,
    transaction: tx.toObject(),
    membership: activated.membership,
    plan: activated.plan
  };
};

/**
 * Process signed Razorpay webhook events idempotently
 */
const processWebhookEvent = async ({
  rawBody,
  signature,
  eventIdHeader,
  webhookSecretOverride
}) => {
  const secret = webhookSecretOverride || config.razorpay.webhookSecret;
  if (!secret) {
    throw new ApiError(503, 'Razorpay webhook secret is not configured.');
  }

  const isValid = verifyHmacSignature(rawBody, signature, secret);
  if (!isValid) {
    throw new ApiError(401, 'Invalid Razorpay webhook signature.');
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new ApiError(400, 'Malformed webhook JSON payload.');
  }

  const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');
  const eventType = payload.event || 'unknown';
  const paymentEntity = payload.payload?.payment?.entity || null;
  const refundEntity = payload.payload?.refund?.entity || null;
  const orderId = paymentEntity?.order_id || refundEntity?.order_id || null;
  const paymentId = paymentEntity?.id || refundEntity?.payment_id || null;

  const eventId =
    (eventIdHeader && String(eventIdHeader).trim()) ||
    `${eventType}:${paymentId || orderId || payloadHash.slice(0, 24)}`;

  // Idempotency guard via unique eventId insert
  try {
    await WebhookEvent.create({
      provider: 'razorpay',
      eventId,
      eventType,
      orderId,
      paymentId,
      payloadHash,
      status: 'processed'
    });
  } catch (err) {
    if (err.code === 11000) {
      return {
        received: true,
        duplicate: true,
        eventId,
        eventType
      };
    }
    throw err;
  }

  if (eventType === 'payment.captured' && orderId) {
    const tx = await PaymentTransaction.findOne({ razorpayOrderId: orderId });
    if (tx && tx.status !== PAYMENT_STATUS.CAPTURED && tx.status !== PAYMENT_STATUS.REFUNDED) {
      if (Number(paymentEntity.amount) === Number(tx.amountInPaise)) {
        tx.razorpayPaymentId = paymentId;
        tx.status = PAYMENT_STATUS.CAPTURED;
        tx.verifiedVia = 'webhook';
        tx.capturedAt = new Date();
        await tx.save();

        await activatePaidMembership({
          userId: tx.user,
          planTier: tx.planTier,
          paymentTransactionId: tx._id
        });
      } else {
        await WebhookEvent.updateOne(
          { eventId },
          { $set: { status: 'failed', processingNotes: 'Captured amount mismatch.' } }
        );
      }
    }
  } else if (eventType === 'payment.failed' && orderId) {
    await PaymentTransaction.updateOne(
      { razorpayOrderId: orderId, status: { $ne: PAYMENT_STATUS.CAPTURED } },
      {
        $set: {
          status: PAYMENT_STATUS.FAILED,
          razorpayPaymentId: paymentId || undefined,
          failureReason:
            paymentEntity?.error_description || paymentEntity?.error_reason || 'Payment failed'
        }
      }
    );
  } else if (eventType === 'refund.processed' && paymentId) {
    const tx = await PaymentTransaction.findOne({ razorpayPaymentId: paymentId });
    if (tx) {
      tx.status = PAYMENT_STATUS.REFUNDED;
      tx.refundId = refundEntity?.id || null;
      tx.refundAmountInPaise = refundEntity?.amount || tx.amountInPaise;
      tx.refundedAt = new Date();
      await tx.save();

      await handlePaymentRefundRevert({
        userId: tx.user,
        reason: `Refund processed (${refundEntity?.id || paymentId})`
      });
    }
  } else if (
    ['subscription.cancelled', 'subscription.halted'].includes(eventType) &&
    payload.payload?.subscription?.entity?.id
  ) {
    const subId = payload.payload.subscription.entity.id;
    const { UserMembership } = require('../models/UserMembership');
    const membership = await UserMembership.findOne({ razorpaySubscriptionId: subId });
    if (membership) {
      await handlePaymentRefundRevert({
        userId: membership.user,
        reason: `Razorpay webhook ${eventType}`
      });
    }
  }

  return {
    received: true,
    duplicate: false,
    eventId,
    eventType
  };
};

module.exports = {
  getRazorpayClient,
  verifyHmacSignature,
  createRazorpayOrder,
  verifyCheckoutPayment,
  processWebhookEvent,
  _setRazorpayClientForTest
};
