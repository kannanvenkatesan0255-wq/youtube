/**
 * Video Download Management Routes (/api/downloads)
 */
const { Router } = require('express');
const { requireAuth, optionalAuth } = require('../middleware/auth.middleware');
const { downloadAuthLimiter } = require('../middleware/rateLimiter');
const {
  getMyQuota,
  getVideoEligibility,
  authorizeVideoDownload,
  streamVideoDownload,
  updateSessionState,
  retrySession,
  getHistory,
  hideHistoryItem,
  getDevices,
  deleteDevice
} = require('../controllers/download.controller');

const router = Router();

// Signed stream endpoint uses cryptographic HMAC token + sessionHash verification
// Optional auth supports browser native <a>/download-manager GET requests while checking ownership if logged in
router.get('/stream/:sessionId', optionalAuth, streamVideoDownload);
router.head('/stream/:sessionId', optionalAuth, streamVideoDownload);

// All remaining download endpoints require authentication
router.use(requireAuth);

router.get('/quota', getMyQuota);
router.get('/eligibility/:videoId', getVideoEligibility);
router.post('/authorize', downloadAuthLimiter, authorizeVideoDownload);
router.patch('/sessions/:sessionId', updateSessionState);
router.post('/sessions/:sessionId/retry', downloadAuthLimiter, retrySession);
router.get('/history', getHistory);
router.delete('/history/:historyId', hideHistoryItem);
router.get('/devices', getDevices);
router.delete('/devices/:deviceId', deleteDevice);

module.exports = router;
