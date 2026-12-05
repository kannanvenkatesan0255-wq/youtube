/**
 * Payment Transaction Model
 * Authoritative audit trail of Razorpay orders, verified captures, failures, and refunds
 */
const mongoose = require('mongoose');
const { MEMBERSHIP_TIERS, PAYMENT_STATUS } = require('../constants/appConstants');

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
      default: null,
      sparse: true,
      unique: true
    },
    razorpaySignature: {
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
    status: {
      type: String,
      enum: Object.values(PAYMENT_STATUS),
      default: PAYMENT_STATUS.CREATED,
      index: true
    },
    receipt: {
      type: String,
      required: true
    },
    verifiedVia: {
      type: String,
      enum: ['checkout_verify', 'webhook', null],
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

const PaymentTransaction = mongoose.model('PaymentTransaction', paymentTransactionSchema);

module.exports = { PaymentTransaction };
