/**
 * Email Delivery Job Model
 * Tracks transactional subscription emails with idempotency keys and honest retry states
 */
const mongoose = require('mongoose');

const emailJobSchema = new mongoose.Schema(
  {
    idempotencyKey: {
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
    toEmail: {
      type: String,
      required: true
    },
    templateType: {
      type: String,
      enum: [
        'payment_success',
        'payment_failed',
        'subscription_activated',
        'renewal_success',
        'renewal_failed',
        'upcoming_expiry',
        'subscription_expired',
        'subscription_cancelled',
        'subscription_upgraded',
        'subscription_downgraded'
      ],
      required: true
    },
    subject: {
      type: String,
      required: true
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    invoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Invoice',
      default: null
    },
    status: {
      type: String,
      enum: ['pending', 'sent', 'failed', 'skipped_unconfigured'],
      default: 'pending',
      index: true
    },
    attempts: {
      type: Number,
      default: 0
    },
    maxAttempts: {
      type: Number,
      default: 5
    },
    lastError: {
      type: String,
      default: ''
    },
    nextRetryAt: {
      type: Date,
      default: Date.now
    },
    sentAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

emailJobSchema.index({ status: 1, nextRetryAt: 1 });

const EmailJob = mongoose.model('EmailJob', emailJobSchema);

module.exports = { EmailJob };
