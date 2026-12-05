/**
 * User Content Reporting Routes
 * VidTube Platform Architecture - Phase 9 & Advanced Comment Reporting
 */
const { Router } = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { commentReportLimiter } = require('../middleware/rateLimiter');
const { submitReport, appendReportDetails } = require('../controllers/admin.controller');

const router = Router();

// Submitting content reports requires authenticated user & rate limiting
router.post('/', requireAuth, commentReportLimiter, submitReport);
router.patch('/:contentId/append', requireAuth, commentReportLimiter, appendReportDetails);

module.exports = router;
