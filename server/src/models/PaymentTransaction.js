/**
 * Payment Transaction Model
 * Authoritative immutable audit trail of Razorpay orders, verified captures, failures, and refunds
 */
const mongoose = require('mongoose');
const {
  MEMBERSHIP_TIERS,
  PAYMENT_STATUS,
  BILLING_CYCLES
} = require('../constants/appConstants');

const paymentTransactionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    membership: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserMembership',
      default: null
    },
    planTier: {
      type: String,
      enum: Object.values(MEMBERSHIP_TIERS),
      required: true
    },
    previousTier: {
      type: String,
      enum: Object.values(MEMBERSHIP_TIERS),
      default: MEMBERSHIP_TIERS.FREE
    },
    billingCycle: {
      type: String,
      enum: Object.values(BILLING_CYCLES),
      default: BILLING_CYCLES.MONTHLY
    },
    validityDays: {
      type: Number,
      default: 30
    },
    actionType: {
      type: String,
      enum: ['subscribe', 'upgrade', 'renew'],
      default: 'subscribe'
    },
    razorpayOrderId: {
      type: String,
      required: true,
      unique: true
    },
    razorpayPaymentId: {
      type: String,
      default: undefined
    },
    razorpaySubscriptionId: {
      type: String,
      default: null
    },
    razorpaySignature: {
      type: String,
      default: null
    },
    invoiceNumber: {
      type: String,
      default: null
    },
    amountInPaise: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true
    },
    paymentMethod: {
      type: String,
      default: ''
    },
    status: {
      type: String,
      enum: Object.values(PAYMENT_STATUS),
      default: PAYMENT_STATUS.CREATED,
      index: true
    },
    verificationStatus: {
      type: String,
      enum: ['pending', 'verified', 'failed', 'refunded'],
      default: 'pending'
    },
    receipt: {
      type: String,
      required: true
    },
    verifiedVia: {
      type: String,
      enum: ['checkout_verify', 'webhook', 'reconciliation', null],
      default: null
    },
    failureReason: {
      type: String,
      default: ''
    },
    refundId: {
      type: String,
      default: null
    },
    refundAmountInPaise: {
      type: Number,
      default: 0
    },
    refundedAt: {
      type: Date,
      default: null
    },
    capturedAt: {
      type: Date,
      default: null
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    }
  },
  {
    timestamps: true
  }
);

paymentTransactionSchema.index({ user: 1, createdAt: -1 });
paymentTransactionSchema.index({ status: 1, createdAt: -1 });
paymentTransactionSchema.index(
  { razorpayPaymentId: 1 },
  { unique: true, partialFilterExpression: { razorpayPaymentId: { $type: 'string' } } }
);

const PaymentTransaction = mongoose.model('PaymentTransaction', paymentTransactionSchema);

module.exports = { PaymentTransaction };
