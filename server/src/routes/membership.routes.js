/**
 * Membership, Billing & Invoice Routes (/api/memberships)
 */
const { Router } = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { paymentOrderLimiter } = require('../middleware/rateLimiter');
const {
  getPlans,
  getMyMembership,
  createOrder,
  verifyPayment,
  recordOrderFailure,
  cancelMembership,
  downgradeMembership,
  getMyPayments,
  getMyLifecycleHistory,
  getMyInvoices,
  downloadInvoicePdf
} = require('../controllers/membership.controller');

const router = Router();

// Publicly viewable subscription tier comparison
router.get('/plans', getPlans);

// Authenticated billing, lifecycle, and invoice management
router.use(requireAuth);
router.get('/me', getMyMembership);
router.get('/payments', getMyPayments);
router.get('/lifecycle', getMyLifecycleHistory);
router.get('/invoices', getMyInvoices);
router.get('/invoices/:invoiceId/pdf', downloadInvoicePdf);
router.post('/orders', paymentOrderLimiter, createOrder);
router.post('/orders/fail', recordOrderFailure);
router.post('/verify', verifyPayment);
router.post('/cancel', cancelMembership);
router.post('/downgrade', downgradeMembership);

module.exports = router;
