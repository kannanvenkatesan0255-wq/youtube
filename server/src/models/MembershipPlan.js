/**
 * Membership Plan Model
 * Central administrator-configurable store for Free, Bronze, Silver, and Gold tiers.
 * Supports Monthly, Quarterly, and Yearly billing durations, streaming quality caps,
 * watch-time limits, download quotas, premium content/courses, priority content, and ad-free flags.
 */
const mongoose = require('mongoose');
const { MEMBERSHIP_TIERS } = require('../constants/appConstants');

const durationPricingSchema = new mongoose.Schema(
  {
    priceInPaise: {
      type: Number,
      required: true,
      min: 0,
      default: 0
    },
    validityDays: {
      type: Number,
      required: true,
      min: 1,
      default: 30
    },
    razorpayPlanId: {
      type: String,
      default: null
    },
    isEnabled: {
      type: Boolean,
      default: true
    }
  },
  { _id: false }
);

const membershipPlanSchema = new mongoose.Schema(
  {
    tier: {
      type: String,
      enum: Object.values(MEMBERSHIP_TIERS),
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    description: {
      type: String,
      default: ''
    },
    // Base monthly price maintained for backward compatibility with existing endpoints/tests
    priceInPaise: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true
    },
    billingCycleDays: {
      type: Number,
      required: true,
      min: 1,
      default: 30
    },
    billingDurations: {
      monthly: { type: durationPricingSchema, default: () => ({ priceInPaise: 0, validityDays: 30, isEnabled: true }) },
      quarterly: { type: durationPricingSchema, default: () => ({ priceInPaise: 0, validityDays: 90, isEnabled: true }) },
      yearly: { type: durationPricingSchema, default: () => ({ priceInPaise: 0, validityDays: 365, isEnabled: true }) }
    },
    // Usage & Quota Entitlements
    dailyDownloadLimit: {
      type: Number,
      required: true,
      min: 1
    },
    monthlyDownloadLimit: {
      type: Number,
      required: true,
      min: 1
    },
    dailyWatchLimitMinutes: {
      type: Number,
      default: 0, // 0 means unlimited daily watch time; >0 enforces cap in minutes/day
      min: 0
    },
    maxConcurrentDownloads: {
      type: Number,
      required: true,
      min: 1,
      default: 1
    },
    maxDevices: {
      type: Number,
      required: true,
      min: 1,
      default: 1
    },
    // Streaming & Content Entitlements
    maxStreamingQuality: {
      type: String,
      enum: ['360p', '480p', '720p', '1080p', 'auto'],
      default: '480p'
    },
    allowedStreamingQualities: {
      type: [String],
      default: ['360p', '480p']
    },
    allowedQualities: {
      type: [String],
      default: ['360p', '480p']
    },
    premiumContentAccess: {
      type: Boolean,
      default: false
    },
    allowedContentTiers: {
      type: [String],
      default: ['free']
    },
    courseAccess: {
      type: Boolean,
      default: false
    },
    priorityAccess: {
      type: Boolean,
      default: false
    },
    adFree: {
      type: Boolean,
      default: false
    },
    fasterStreamingPriority: {
      type: Boolean,
      default: false
    },
    // Lifecycle Policies
    renewalPolicy: {
      type: String,
      enum: ['manual', 'auto_when_configured'],
      default: 'manual'
    },
    upgradePolicy: {
      type: String,
      enum: ['immediate'],
      default: 'immediate'
    },
    downgradePolicy: {
      type: String,
      enum: ['end_of_period', 'immediate'],
      default: 'end_of_period'
    },
    features: {
      type: [String],
      default: []
    },
    isRecommended: {
      type: Boolean,
      default: false
    },
    isActive: {
      type: Boolean,
      default: true
    },
    sortOrder: {
      type: Number,
      default: 0
    },
    razorpayPlanId: {
      type: String,
      default: null
    },
    // Indicates default placeholder limits/pricing awaiting administrator confirmation
    isDefaultPlaceholder: {
      type: Boolean,
      default: false
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  {
    timestamps: true
  }
);

membershipPlanSchema.index({ isActive: 1, sortOrder: 1 });

const MembershipPlan = mongoose.model('MembershipPlan', membershipPlanSchema);

module.exports = { MembershipPlan };
