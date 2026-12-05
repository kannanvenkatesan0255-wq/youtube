/**
 * User Membership Model
 * Tracks active/historical subscription tier, billing duration, snapshots,
 * renewal policy, cancellations, scheduled downgrades, and automated expiry tracking.
 */
const mongoose = require('mongoose');
const {
  MEMBERSHIP_TIERS,
  MEMBERSHIP_STATUS,
  BILLING_CYCLES
} = require('../constants/appConstants');

const userMembershipSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true
    },
    plan: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MembershipPlan',
      default: null
    },
    planNameSnapshot: {
      type: String,
      default: 'Free'
    },
    tier: {
      type: String,
      enum: Object.values(MEMBERSHIP_TIERS),
      default: MEMBERSHIP_TIERS.FREE,
      required: true
    },
    previousTier: {
      type: String,
      enum: [null, ...Object.values(MEMBERSHIP_TIERS)],
      default: null
    },
    billingCycle: {
      type: String,
      enum: Object.values(BILLING_CYCLES),
      default: BILLING_CYCLES.MONTHLY
    },
    status: {
      type: String,
      enum: Object.values(MEMBERSHIP_STATUS),
      default: MEMBERSHIP_STATUS.ACTIVE,
      required: true
    },
    startDate: {
      type: Date,
      default: Date.now
    },
    endDate: {
      type: Date,
      default: null
    },
    nextRenewalDate: {
      type: Date,
      default: null
    },
    renewalStatus: {
      type: String,
      enum: ['none', 'manual', 'scheduled', 'past_due', 'cancelled'],
      default: 'none'
    },
    cancelAtPeriodEnd: {
      type: Boolean,
      default: false
    },
    cancelledAt: {
      type: Date,
      default: null
    },
    cancellationReason: {
      type: String,
      default: ''
    },
    scheduledDowngradeTier: {
      type: String,
      enum: [null, ...Object.values(MEMBERSHIP_TIERS)],
      default: null
    },
    autoRenew: {
      type: Boolean,
      default: false
    },
    razorpayCustomerId: {
      type: String,
      default: null
    },
    razorpaySubscriptionId: {
      type: String,
      default: null
    },
    razorpayPlanId: {
      type: String,
      default: null
    },
    lastPayment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PaymentTransaction',
      default: null
    },
    expiredFromTier: {
      type: String,
      default: null
    },
    lastReminderSentAt: {
      type: Date,
      default: null
    },
    lastExpiryNotifiedAt: {
      type: Date,
      default: null
    },
    lastStatusCheckedAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

userMembershipSchema.index({ tier: 1, status: 1 });
userMembershipSchema.index({ endDate: 1, status: 1 });
userMembershipSchema.index({ razorpaySubscriptionId: 1 });

const UserMembership = mongoose.model('UserMembership', userMembershipSchema);

module.exports = { UserMembership };
