/**
 * Membership & Billing Routes (/api/memberships)
 */
const { Router } = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { paymentOrderLimiter } = require('../middleware/rateLimiter');
const {
  getPlans,
  getMyMembership,
  createOrder,
  verifyPayment,
  cancelMembership,
  downgradeMembership,
  getMyPayments
} = require('../controllers/membership.controller');

const router = Router();

// Publicly viewable subscription tier comparison
router.get('/plans', getPlans);

// Authenticated billing & membership management
router.use(requireAuth);
router.get('/me', getMyMembership);
router.get('/payments', getMyPayments);
router.post('/orders', paymentOrderLimiter, createOrder);
router.post('/verify', verifyPayment);
router.post('/cancel', cancelMembership);
router.post('/downgrade', downgradeMembership);

module.exports = router;
