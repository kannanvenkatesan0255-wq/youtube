/**
 * Membership Plan Model
 * Stores configurable subscription tiers (Free, Bronze, Silver, Gold)
 * Note: Free tier enforces mandatory 1 daily download limit. Paid tier values are
 * configurable by administrators in the Admin Control Center.
 */
const mongoose = require('mongoose');
const { MEMBERSHIP_TIERS } = require('../constants/appConstants');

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
    allowedQualities: {
      type: [String],
      default: ['360p', '480p']
    },
    features: {
      type: [String],
      default: []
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
    // Indicates default placeholder limits/pricing for paid tiers awaiting administrator confirmation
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
