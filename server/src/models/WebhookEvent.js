/**
 * Webhook Event Model
 * Ensures idempotent processing of Razorpay webhooks across retries
 */
const mongoose = require('mongoose');

const webhookEventSchema = new mongoose.Schema(
  {
    provider: {
      type: String,
      default: 'razorpay',
      required: true
    },
    eventId: {
      type: String,
      required: true,
      unique: true
    },
    eventType: {
      type: String,
      required: true,
      index: true
    },
    orderId: {
      type: String,
      default: null,
      index: true
    },
    paymentId: {
      type: String,
      default: null
    },
    payloadHash: {
      type: String,
      required: true
    },
    status: {
      type: String,
      enum: ['processed', 'ignored', 'failed'],
      default: 'processed'
    },
    processingNotes: {
      type: String,
      default: ''
    },
    processedAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

const WebhookEvent = mongoose.model('WebhookEvent', webhookEventSchema);

module.exports = { WebhookEvent };
