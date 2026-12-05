/**
 * Invoice Model
 * Immutable generated invoice metadata for verified subscription payments
 */
const mongoose = require('mongoose');
const { MEMBERSHIP_TIERS, BILLING_CYCLES } = require('../constants/appConstants');

const invoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: {
      type: String,
      required: true,
      unique: true
    },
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
    transaction: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PaymentTransaction',
      required: true,
      unique: true
    },
    planTier: {
      type: String,
      enum: Object.values(MEMBERSHIP_TIERS),
      required: true
    },
    planNameSnapshot: {
      type: String,
      required: true
    },
    billingCycle: {
      type: String,
      enum: Object.values(BILLING_CYCLES),
      default: BILLING_CYCLES.MONTHLY
    },
    startDate: {
      type: Date,
      required: true
    },
    expiryDate: {
      type: Date,
      required: true
    },
    nextRenewalDate: {
      type: Date,
      default: null
    },
    subtotalPaise: {
      type: Number,
      required: true,
      min: 0
    },
    taxAmountPaise: {
      type: Number,
      default: 0,
      min: 0
    },
    totalAmountPaise: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      default: 'INR'
    },
    taxLabel: {
      type: String,
      default: ''
    },
    taxId: {
      type: String,
      default: ''
    },
    taxRatePercent: {
      type: Number,
      default: 0
    },
    businessSnapshot: {
      companyName: { type: String, default: 'VidTube' },
      supportEmail: { type: String, default: '' },
      supportPhone: { type: String, default: '' },
      businessAddress: { type: String, default: '' }
    },
    customerSnapshot: {
      name: { type: String, default: '' },
      email: { type: String, default: '' },
      username: { type: String, default: '' }
    },
    razorpayPaymentId: {
      type: String,
      default: ''
    },
    razorpayOrderId: {
      type: String,
      default: ''
    },
    paymentStatus: {
      type: String,
      default: 'captured'
    },
    status: {
      type: String,
      enum: ['issued', 'refunded', 'void'],
      default: 'issued'
    },
    issuedAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

invoiceSchema.index({ user: 1, issuedAt: -1 });

const Invoice = mongoose.model('Invoice', invoiceSchema);

module.exports = { Invoice };
