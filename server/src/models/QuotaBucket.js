/**
 * Quota Bucket Model
 * Atomic single-document daily/monthly quota counter for concurrency-safe reservation
 * Compatible with standalone MongoDB (uses conditional $lt + $inc atomic updates)
 */
const mongoose = require('mongoose');

const quotaBucketSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    periodType: {
      type: String,
      enum: ['daily', 'monthly', 'daily_watch'],
      required: true
    },
    periodKey: {
      type: String,
      required: true
    },
    used: {
      type: Number,
      default: 0,
      min: 0
    },
    lastTier: {
      type: String,
      default: 'free'
    },
    lastLimitSnapshot: {
      type: Number,
      default: 1
    }
  },
  {
    timestamps: true
  }
);

quotaBucketSchema.index({ user: 1, periodType: 1, periodKey: 1 }, { unique: true });

const QuotaBucket = mongoose.model('QuotaBucket', quotaBucketSchema);

module.exports = { QuotaBucket };
