/**
 * Razorpay Payment, Subscriptions & Webhook Verification Service
 * Supports genuine Razorpay Test Mode & Live Mode:
 * - Orders API (`orders.create` + HMAC-SHA256 verification of `razorpay_order_id|razorpay_payment_id`)
 * - Subscriptions API (when a Razorpay Plan ID is configured on a tier duration + HMAC `razorpay_payment_id|razorpay_subscription_id`)
 * - Idempotent signed webhook handling + stale pending payment reconciliation
 * - Automatic PDF invoice issuance + idempotent confirmation/failure email dispatch
 */
const crypto = require('crypto');
const Razorpay = require('razorpay');
const { config } = require('../config/env');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const { UserMembership } = require('../models/UserMembership');
const { WebhookEvent } = require('../models/WebhookEvent');
const { SubscriptionLifecycleLog } = require('../models/SubscriptionLifecycleLog');
const User = require('../models/User');
const { createNotification } = require('./notification.service');
const { issueInvoiceForTransaction } = require('./invoice.service');
const { queueSubscriptionEmail } = require('./email.service');
const {
  MEMBERSHIP_TIERS,
  PAYMENT_STATUS,
  BILLING_CYCLES,
  SUBSCRIPTION_LIFECYCLE_EVENTS,
  NOTIFICATION_TYPES
} = require('../constants/appConstants');
const {
  TIER_RANK,
  getPlanByTier,
  getDurationPricing,
  getDownloadPolicySettings,
  resolveEffectiveMembership,
  activatePaidMembership,
  handlePaymentRefundRevert
} = require('./membership.service');
const { ApiError } = require('../utils/apiError');

let customClientOverride = null;

const _setRazorpayClientForTest = (client) => {
  customClientOverride = client;
};

const getRazorpayClient = ({ keyIdOverride, keySecretOverride } = {}) => {
  if (customClientOverride) {
    return customClientOverride;
  }
  const keyId = keyIdOverride || config.razorpay.keyId;
  const keySecret = keySecretOverride || config.razorpay.keySecret;

  if (!keyId || !keySecret) {
    throw new ApiError(
      503,
      'Razorpay payment gateway is not configured on this server. Administrator must configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in server/.env.'
    );
  }

  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret
  });
};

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

const formatDisplayAmount = (paise, currency = 'INR') => {
  const num = ((Number(paise) || 0) / 100).toFixed(2);
  return `${currency} ${num}`;
};

/**
 * Shared post-capture finalizer: activates membership, issues immutable PDF invoice,
 * sends in-app notification & transactional confirmation email.
 */
const finalizeCapturedPayment = async ({
  tx,
  paymentId,
  signature = null,
  paymentMethod = '',
  verifiedVia = 'checkout_verify',
  razorpaySubscriptionId = null
}) => {
  const updateFields = {
    status: PAYMENT_STATUS.CAPTURED,
    verificationStatus: 'verified',
    verifiedVia,
    capturedAt: tx.capturedAt || new Date()
  };
  if (paymentId) updateFields.razorpayPaymentId = paymentId;
  if (signature) updateFields.razorpaySignature = signature;
  if (paymentMethod) updateFields.paymentMethod = paymentMethod;
  if (razorpaySubscriptionId) updateFields.razorpaySubscriptionId = razorpaySubscriptionId;

  // Atomic claim prevents concurrent /verify + webhook delivery from double-activating membership
  const claimedTx = await PaymentTransaction.findOneAndUpdate(
    {
      _id: tx._id,
      status: { $ne: PAYMENT_STATUS.CAPTURED }
    },
    { $set: updateFields },
    { new: true }
  );

  if (!claimedTx) {
    const latestTx = await PaymentTransaction.findById(tx._id).lean();
    const { UserMembership } = require('../models/UserMembership');
    const { Invoice } = require('../models/Invoice');
    const [existingMembership, invoice] = await Promise.all([
      UserMembership.findOne({ user: tx.user }).lean(),
      Invoice.findOne({ transaction: tx._id }).lean()
    ]);
    return {
      transaction: latestTx || tx.toObject(),
      membership: existingMembership,
      plan: null,
      invoice,
      alreadyFinalized: true
    };
  }

  const activated = await activatePaidMembership({
    userId: claimedTx.user,
    planTier: claimedTx.planTier,
    billingCycle: claimedTx.billingCycle || BILLING_CYCLES.MONTHLY,
    validityDays: claimedTx.validityDays || 30,
    paymentTransactionId: claimedTx._id,
    razorpaySubscriptionId: razorpaySubscriptionId || claimedTx.razorpaySubscriptionId,
    source: verifiedVia === 'webhook' ? 'webhook' : 'checkout'
  });

  const invoice = await issueInvoiceForTransaction({
    transaction: claimedTx,
    membership: activated.membership,
    plan: activated.plan
  });

  await createNotification({
    recipient: claimedTx.user,
    type: NOTIFICATION_TYPES.SYSTEM,
    title: `${activated.plan.name} Membership Activated`,
    message: `Your ${activated.plan.name} (${claimedTx.billingCycle}) subscription is active until ${new Date(activated.membership.endDate).toDateString()}. Invoice: ${invoice.invoiceNumber}.`,
    link: '/subscription'
  }).catch(() => {});

  const user = await User.findById(claimedTx.user).select('name email').lean();
  if (user?.email) {
    const emailTemplate =
      activated.eventType === SUBSCRIPTION_LIFECYCLE_EVENTS.UPGRADED
        ? 'subscription_upgraded'
        : activated.eventType === SUBSCRIPTION_LIFECYCLE_EVENTS.RENEWED
          ? 'renewal_success'
          : 'payment_success';

    await queueSubscriptionEmail({
      idempotencyKey: `tx_captured_${claimedTx._id}`,
      userId: claimedTx.user,
      toEmail: user.email,
      templateType: emailTemplate,
      invoiceId: invoice._id,
      payload: {
        userName: user.name,
        planName: activated.plan.name,
        planTier: activated.plan.tier,
        billingCycle: claimedTx.billingCycle,
        amountDisplay: formatDisplayAmount(claimedTx.amountInPaise, claimedTx.currency),
        invoiceNumber: invoice.invoiceNumber,
        razorpayPaymentId: claimedTx.razorpayPaymentId,
        razorpayOrderId: claimedTx.razorpayOrderId,
        startDate: activated.membership.startDate,
        expiryDate: activated.membership.endDate,
        nextRenewalDate: activated.membership.nextRenewalDate,
        summary: `Thank you for your payment! Your VidTube ${activated.plan.name} membership has been verified and activated.`
      }
    }).catch(() => {});
  }

  return {
    transaction: claimedTx.toObject(),
    membership: activated.membership,
    plan: activated.plan,
    invoice
  };
};

/**
 * Create Razorpay Order (or Subscriptions API Checkout when Razorpay Plan ID configured)
 */
const createRazorpayOrder = async ({ user, targetTier, billingCycle = BILLING_CYCLES.MONTHLY, enableAutoRenew = false }) => {
  const normalizedTier = String(targetTier || '').toLowerCase().trim();
  if (
    !Object.values(MEMBERSHIP_TIERS).includes(normalizedTier) ||
    normalizedTier === MEMBERSHIP_TIERS.FREE
  ) {
    throw new ApiError(400, 'Please select a valid paid membership tier (Bronze, Silver, or Gold).');
  }

  const [plan, policy, current] = await Promise.all([
    getPlanByTier(normalizedTier),
    getDownloadPolicySettings(),
    resolveEffectiveMembership(user._id)
  ]);

  if (policy?.requirePlanConfirmationBeforePurchase && plan.isDefaultPlaceholder) {
    throw new ApiError(
      400,
      `Plan '${plan.name}' pricing/limits must be confirmed by an administrator before live checkout.`
    );
  }

  const durationCfg = getDurationPricing(plan, billingCycle);
  if (!plan.isActive || !durationCfg.isEnabled || durationCfg.priceInPaise <= 0) {
    throw new ApiError(400, 'Selected subscription plan or billing duration is unavailable.');
  }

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
      `Cannot purchase lower tier '${normalizedTier}' while '${current.effectiveTier}' is active. Schedule a downgrade instead.`
    );
  }

  const razorpay = getRazorpayClient();
  const receipt = `vt_${user._id.toString().slice(-8)}_${Date.now()}`;

  // If caller requests recurring & Razorpay Plan ID is configured, create genuine Razorpay Subscription
  if (enableAutoRenew && durationCfg.razorpayPlanId && razorpay.subscriptions?.create) {
    let sub;
    try {
      sub = await razorpay.subscriptions.create({
        plan_id: durationCfg.razorpayPlanId,
        total_count: durationCfg.billingCycle === 'yearly' ? 10 : 60,
        customer_notify: 1,
        notes: {
          userId: user._id.toString(),
          targetTier: normalizedTier,
          billingCycle: durationCfg.billingCycle
        }
      });
    } catch (err) {
      throw new ApiError(
        err.statusCode || 502,
        `Unable to create Razorpay recurring subscription: ${err?.error?.description || err.message}`
      );
    }

    const tx = await PaymentTransaction.create({
      user: user._id,
      membership: current.membership._id,
      planTier: normalizedTier,
      previousTier: current.effectiveTier,
      billingCycle: durationCfg.billingCycle,
      validityDays: durationCfg.validityDays,
      actionType,
      razorpayOrderId: sub.id,
      razorpaySubscriptionId: sub.id,
      amountInPaise: durationCfg.priceInPaise,
      currency: plan.currency || 'INR',
      status: PAYMENT_STATUS.CREATED,
      verificationStatus: 'pending',
      receipt,
      metadata: { billingMode: 'razorpay_subscription', razorpayPlanId: durationCfg.razorpayPlanId }
    });

    return {
      mode: 'subscription',
      subscriptionId: sub.id,
      orderId: sub.id,
      amount: durationCfg.priceInPaise,
      currency: plan.currency || 'INR',
      receipt,
      keyId: config.razorpay.keyId,
      isTestMode: config.razorpay.isTestMode,
      plan: {
        tier: plan.tier,
        name: plan.name,
        billingCycle: durationCfg.billingCycle,
        validityDays: durationCfg.validityDays,
        dailyDownloadLimit: plan.dailyDownloadLimit,
        monthlyDownloadLimit: plan.monthlyDownloadLimit
      },
      actionType,
      transactionId: tx._id
    };
  }

  let order;
  try {
    order = await razorpay.orders.create({
      amount: durationCfg.priceInPaise,
      currency: plan.currency || 'INR',
      receipt,
      notes: {
        userId: user._id.toString(),
        targetTier: normalizedTier,
        billingCycle: durationCfg.billingCycle,
        validityDays: String(durationCfg.validityDays),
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
    billingCycle: durationCfg.billingCycle,
    validityDays: durationCfg.validityDays,
    actionType,
    razorpayOrderId: order.id,
    amountInPaise: order.amount ?? durationCfg.priceInPaise,
    currency: order.currency || plan.currency || 'INR',
    status: PAYMENT_STATUS.CREATED,
    verificationStatus: 'pending',
    receipt,
    metadata: {
      billingMode: 'razorpay_order',
      billingCycle: durationCfg.billingCycle,
      validityDays: durationCfg.validityDays,
      dailyDownloadLimit: plan.dailyDownloadLimit,
      monthlyDownloadLimit: plan.monthlyDownloadLimit
    }
  });

  return {
    mode: 'order',
    orderId: order.id,
    amount: order.amount ?? durationCfg.priceInPaise,
    currency: order.currency || plan.currency || 'INR',
    receipt,
    keyId: config.razorpay.keyId,
    isTestMode: config.razorpay.isTestMode,
    plan: {
      tier: plan.tier,
      name: plan.name,
      billingCycle: durationCfg.billingCycle,
      validityDays: durationCfg.validityDays,
      dailyDownloadLimit: plan.dailyDownloadLimit,
      monthlyDownloadLimit: plan.monthlyDownloadLimit
    },
    actionType,
    transactionId: transaction._id
  };
};

/**
 * Verify Razorpay checkout signature (supports both Order & Subscription HMAC formats),
 * check order ownership & amount integrity, activate subscription, issue invoice, and send email.
 */
const verifyCheckoutPayment = async ({
  userId,
  razorpayOrderId,
  razorpaySubscriptionId,
  razorpayPaymentId,
  razorpaySignature,
  secretOverride
}) => {
  const lookupOrderId = razorpayOrderId || razorpaySubscriptionId;
  if (!lookupOrderId || !razorpayPaymentId || !razorpaySignature) {
    throw new ApiError(400, 'Missing required Razorpay verification parameters.');
  }

  const secret = secretOverride || config.razorpay.keySecret;
  if (!secret) {
    throw new ApiError(503, 'Razorpay secret is not configured on the server.');
  }

  const tx = await PaymentTransaction.findOne({ razorpayOrderId: lookupOrderId });
  if (!tx) {
    throw new ApiError(404, 'Payment order record not found.');
  }

  if (tx.user.toString() !== userId.toString()) {
    throw new ApiError(403, 'You are not authorized to verify this payment order.');
  }

  if (tx.status === PAYMENT_STATUS.CAPTURED) {
    if (tx.razorpayPaymentId === razorpayPaymentId) {
      const resolved = await resolveEffectiveMembership(userId);
      const { Invoice } = require('../models/Invoice');
      const invoice = await Invoice.findOne({ transaction: tx._id }).lean();
      return {
        verified: true,
        idempotent: true,
        transaction: tx.toObject(),
        membership: resolved.membership,
        plan: resolved.effectivePlan,
        invoice
      };
    }
    throw new ApiError(409, 'This order has already been paid and verified with another payment ID.');
  }

  if (tx.status === PAYMENT_STATUS.REFUNDED) {
    throw new ApiError(400, 'This transaction has already been refunded.');
  }

  // Razorpay Orders HMAC = order_id|payment_id ; Subscriptions HMAC = payment_id|subscription_id
  const signaturePayload = razorpaySubscriptionId && tx.razorpaySubscriptionId
    ? `${razorpayPaymentId}|${razorpaySubscriptionId}`
    : `${lookupOrderId}|${razorpayPaymentId}`;

  const isValid = verifyHmacSignature(signaturePayload, razorpaySignature, secret);
  if (!isValid) {
    tx.status = PAYMENT_STATUS.FAILED;
    tx.verificationStatus = 'failed';
    tx.failureReason = 'Invalid Razorpay HMAC payment signature.';
    await tx.save();

    await SubscriptionLifecycleLog.create({
      user: userId,
      membership: tx.membership,
      eventType: SUBSCRIPTION_LIFECYCLE_EVENTS.PAYMENT_FAILED,
      fromTier: tx.previousTier,
      toTier: tx.planTier,
      billingCycle: tx.billingCycle,
      source: 'checkout',
      transactionId: tx._id,
      notes: tx.failureReason
    });

    throw new ApiError(400, 'Payment verification failed: invalid signature.');
  }

  const plan = await getPlanByTier(tx.planTier);
  const durationCfg = getDurationPricing(plan, tx.billingCycle || BILLING_CYCLES.MONTHLY);
  if (Number(tx.amountInPaise) !== Number(durationCfg.priceInPaise)) {
    tx.status = PAYMENT_STATUS.FAILED;
    tx.verificationStatus = 'failed';
    tx.failureReason = 'Order amount mismatch with current plan pricing.';
    await tx.save();
    throw new ApiError(400, 'Payment verification failed: order amount mismatch.');
  }

  let verifiedPaymentMethod = '';
  if (!secretOverride && !razorpaySubscriptionId && (config.razorpay.isConfigured || customClientOverride)) {
    try {
      const rzp = getRazorpayClient();
      if (rzp?.payments?.fetch) {
        const paymentEntity = await rzp.payments.fetch(razorpayPaymentId);
        if (!paymentEntity || paymentEntity.order_id !== lookupOrderId) {
          tx.status = PAYMENT_STATUS.FAILED;
          tx.verificationStatus = 'failed';
          tx.failureReason = 'Payment verification failed: payment does not match this order.';
          await tx.save();
          throw new ApiError(400, tx.failureReason);
        }
        if (
          Number(paymentEntity.amount) !== Number(tx.amountInPaise) ||
          String(paymentEntity.currency || 'INR').toUpperCase() !== String(tx.currency || 'INR').toUpperCase()
        ) {
          tx.status = PAYMENT_STATUS.FAILED;
          tx.verificationStatus = 'failed';
          tx.failureReason = 'Payment verification failed: payment amount or currency mismatch.';
          await tx.save();
          throw new ApiError(400, tx.failureReason);
        }
        if (paymentEntity.status === 'authorized' && rzp.payments.capture) {
          const captured = await rzp.payments.capture(
            razorpayPaymentId,
            tx.amountInPaise,
            tx.currency || 'INR'
          );
          if (!captured || captured.status !== 'captured') {
            throw new ApiError(
              402,
              `Payment is authorized but not captured yet (status: ${captured?.status || 'authorized'}).`
            );
          }
          verifiedPaymentMethod = captured.method || paymentEntity.method || '';
        } else if (paymentEntity.status !== 'captured') {
          tx.status = PAYMENT_STATUS.FAILED;
          tx.verificationStatus = 'failed';
          tx.failureReason = `Payment verification failed: payment is '${paymentEntity.status}' rather than captured.`;
          await tx.save();
          throw new ApiError(400, tx.failureReason);
        } else {
          verifiedPaymentMethod = paymentEntity.method || '';
        }
      }
    } catch (fetchErr) {
      if (fetchErr instanceof ApiError) throw fetchErr;
      throw new ApiError(
        502,
        `Unable to confirm payment status with Razorpay: ${fetchErr?.error?.description || fetchErr.message}`
      );
    }
  }

  const finalized = await finalizeCapturedPayment({
    tx,
    paymentId: razorpayPaymentId,
    signature: razorpaySignature,
    paymentMethod: verifiedPaymentMethod,
    verifiedVia: 'checkout_verify',
    razorpaySubscriptionId
  });

  return {
    verified: true,
    idempotent: false,
    ...finalized
  };
};

/**
 * Record explicit failed or user-cancelled checkout state cleanly without removing active entitlement
 */
const recordPaymentAttemptFailure = async ({ userId, razorpayOrderId, status = 'failed', reason = '' }) => {
  if (!razorpayOrderId) return null;
  const tx = await PaymentTransaction.findOne({ razorpayOrderId, user: userId });
  if (!tx || tx.status === PAYMENT_STATUS.CAPTURED) return tx?.toObject() || null;

  tx.status = PAYMENT_STATUS.FAILED;
  tx.verificationStatus = 'failed';
  tx.failureReason = reason || (status === 'cancelled' ? 'Checkout cancelled by user' : 'Payment failed');
  await tx.save();

  await SubscriptionLifecycleLog.create({
    user: userId,
    membership: tx.membership,
    eventType: SUBSCRIPTION_LIFECYCLE_EVENTS.PAYMENT_FAILED,
    fromTier: tx.previousTier,
    toTier: tx.planTier,
    billingCycle: tx.billingCycle,
    source: 'checkout',
    transactionId: tx._id,
    notes: tx.failureReason
  });

  if (status !== 'cancelled') {
    const user = await User.findById(userId).select('name email').lean();
    if (user?.email) {
      await queueSubscriptionEmail({
        idempotencyKey: `tx_failed_${tx._id}`,
        userId,
        toEmail: user.email,
        templateType: 'payment_failed',
        payload: {
          userName: user.name,
          planTier: tx.planTier,
          billingCycle: tx.billingCycle,
          amountDisplay: formatDisplayAmount(tx.amountInPaise, tx.currency),
          razorpayOrderId: tx.razorpayOrderId,
          reason: tx.failureReason,
          summary: 'Your payment attempt did not complete. Your previous membership remains unchanged.'
        }
      }).catch(() => {});
    }
  }

  return tx.toObject();
};

/**
 * Process signed Razorpay webhooks idempotently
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
  const subEntity = payload.payload?.subscription?.entity || null;
  const orderId = paymentEntity?.order_id || refundEntity?.order_id || subEntity?.id || null;
  const paymentId = paymentEntity?.id || refundEntity?.payment_id || null;

  const eventId =
    (eventIdHeader && String(eventIdHeader).trim()) ||
    `${eventType}:${paymentId || orderId || payloadHash.slice(0, 24)}`;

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

  // Never prematurely activate paid memberships on payment.authorized alone; wait for capture
  if (['payment.captured', 'subscription.charged'].includes(eventType) && orderId) {
    const tx = await PaymentTransaction.findOne({
      $or: [{ razorpayOrderId: orderId }, ...(subEntity?.id ? [{ razorpaySubscriptionId: subEntity.id }] : [])]
    });

    if (tx && tx.status !== PAYMENT_STATUS.CAPTURED && tx.status !== PAYMENT_STATUS.REFUNDED) {
      if (!paymentEntity || Number(paymentEntity.amount) === Number(tx.amountInPaise)) {
        await finalizeCapturedPayment({
          tx,
          paymentId,
          paymentMethod: paymentEntity?.method || '',
          verifiedVia: 'webhook',
          razorpaySubscriptionId: subEntity?.id || null
        });
      } else {
        await WebhookEvent.updateOne(
          { eventId },
          { $set: { status: 'failed', processingNotes: 'Captured amount mismatch.' } }
        );
      }
    } else if (!tx && subEntity?.id && paymentEntity) {
      // Subsequent auto-renewal webhook charge for an existing Razorpay Subscription
      const membership = await UserMembership.findOne({ razorpaySubscriptionId: subEntity.id });
      if (membership) {
        const plan = await getPlanByTier(membership.tier);
        const durationCfg = getDurationPricing(plan, membership.billingCycle);
        const renewalTx = await PaymentTransaction.create({
          user: membership.user,
          membership: membership._id,
          planTier: membership.tier,
          previousTier: membership.tier,
          billingCycle: membership.billingCycle,
          validityDays: durationCfg.validityDays,
          actionType: 'renew',
          razorpayOrderId: `sub_chg_${paymentId || Date.now()}`,
          razorpaySubscriptionId: subEntity.id,
          amountInPaise: paymentEntity.amount || durationCfg.priceInPaise,
          currency: paymentEntity.currency || 'INR',
          receipt: `ren_${Date.now()}`
        });
        await finalizeCapturedPayment({
          tx: renewalTx,
          paymentId,
          paymentMethod: paymentEntity.method || '',
          verifiedVia: 'webhook',
          razorpaySubscriptionId: subEntity.id
        });
      }
    }
  } else if (eventType === 'payment.failed' && orderId) {
    const tx = await PaymentTransaction.findOne({ razorpayOrderId: orderId });
    if (tx && tx.status !== PAYMENT_STATUS.CAPTURED) {
      await recordPaymentAttemptFailure({
        userId: tx.user,
        razorpayOrderId: orderId,
        status: 'failed',
        reason: paymentEntity?.error_description || paymentEntity?.error_reason || 'Payment failed'
      });
    }
  } else if (eventType === 'refund.processed' && paymentId) {
    const tx = await PaymentTransaction.findOne({ razorpayPaymentId: paymentId });
    if (tx) {
      tx.status = PAYMENT_STATUS.REFUNDED;
      tx.verificationStatus = 'refunded';
      tx.refundId = refundEntity?.id || null;
      tx.refundAmountInPaise = refundEntity?.amount || tx.amountInPaise;
      tx.refundedAt = new Date();
      await tx.save();

      const { Invoice } = require('../models/Invoice');
      await Invoice.updateOne({ transaction: tx._id }, { $set: { status: 'refunded', paymentStatus: 'refunded' } });

      await handlePaymentRefundRevert({
        userId: tx.user,
        reason: `Refund processed (${refundEntity?.id || paymentId})`,
        transactionId: tx._id
      });
    }
  } else if (['subscription.cancelled', 'subscription.halted'].includes(eventType) && subEntity?.id) {
    const membership = await UserMembership.findOne({ razorpaySubscriptionId: subEntity.id });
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

/**
 * Reconcile stale pending orders against Razorpay Orders API when keys are configured
 */
const reconcilePendingPayments = async ({ limit = 15 } = {}) => {
  if (!config.razorpay.isConfigured && !customClientOverride) {
    return { skipped: true, reconciled: 0 };
  }
  const razorpay = getRazorpayClient();
  const staleCutoff = new Date(Date.now() - 2 * 60 * 1000);
  const pendingTxs = await PaymentTransaction.find({
    status: PAYMENT_STATUS.CREATED,
    createdAt: { $lte: staleCutoff }
  }).limit(limit);

  let reconciled = 0;
  for (const tx of pendingTxs) {
    try {
      if (!razorpay.orders?.fetchPayments) continue;
      const resp = await razorpay.orders.fetchPayments(tx.razorpayOrderId);
      const payments = resp?.items || [];
      const captured = payments.find(
        (p) => p.status === 'captured' && Number(p.amount) === Number(tx.amountInPaise)
      );
      if (captured) {
        await finalizeCapturedPayment({
          tx,
          paymentId: captured.id,
          paymentMethod: captured.method || '',
          verifiedVia: 'reconciliation'
        });
        reconciled += 1;
      }
    } catch (err) {
      console.warn(`Pending payment reconciliation skipped for ${tx.razorpayOrderId}:`, err.message);
    }
  }

  return { skipped: false, checked: pendingTxs.length, reconciled };
};

module.exports = {
  getRazorpayClient,
  verifyHmacSignature,
  createRazorpayOrder,
  verifyCheckoutPayment,
  recordPaymentAttemptFailure,
  processWebhookEvent,
  reconcilePendingPayments,
  finalizeCapturedPayment,
  _setRazorpayClientForTest
};
