/**
 * External Payment Webhook Routes (/api/webhooks)
 */
const { Router } = require('express');
const { handleRazorpayWebhook } = require('../controllers/membership.controller');

const router = Router();

// Signed Razorpay webhook endpoint (verifies x-razorpay-signature against rawBody)
router.post('/razorpay', handleRazorpayWebhook);

module.exports = router;
