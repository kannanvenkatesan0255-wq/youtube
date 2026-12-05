/**
 * Subscription Lifecycle Log Model
 * Immutable chronological ledger of activations, upgrades, downgrades, renewals, cancellations, and expiries
 */
const mongoose = require('mongoose');
const { SUBSCRIPTION_LIFECYCLE_EVENTS } = require('../constants/appConstants');

const subscriptionLifecycleLogSchema = new mongoose.Schema(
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
    eventType: {
      type: String,
      enum: Object.values(SUBSCRIPTION_LIFECYCLE_EVENTS),
      required: true,
      index: true
    },
    fromTier: {
      type: String,
      default: null
    },
    toTier: {
      type: String,
      required: true
    },
    billingCycle: {
      type: String,
      default: 'monthly'
    },
    source: {
      type: String,
      enum: ['checkout', 'webhook', 'scheduler', 'user', 'admin'],
      default: 'user'
    },
    transactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PaymentTransaction',
      default: null
    },
    notes: {
      type: String,
      default: ''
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

subscriptionLifecycleLogSchema.index({ createdAt: -1 });
subscriptionLifecycleLogSchema.index({ user: 1, createdAt: -1 });

const SubscriptionLifecycleLog = mongoose.model(
  'SubscriptionLifecycleLog',
  subscriptionLifecycleLogSchema
);

module.exports = { SubscriptionLifecycleLog };
