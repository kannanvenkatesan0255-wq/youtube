/**
 * Account Security Dashboard Routes
 */
const { Router } = require('express');
const { authenticate } = require('../middleware/auth.middleware');
const {
  getSecurityOverview,
  getLoginHistory,
  getTrustedDevices,
  revokeTrustedDevice,
  revokeAllTrustedDevices,
  getActiveSessions,
  revokeSingleSession,
  revokeOtherSessions
} = require('../controllers/security.controller');

const router = Router();

router.use(authenticate);

router.get('/overview', getSecurityOverview);
router.get('/login-history', getLoginHistory);
router.get('/trusted-devices', getTrustedDevices);
router.delete('/trusted-devices/:deviceId', revokeTrustedDevice);
router.delete('/trusted-devices', revokeAllTrustedDevices);
router.get('/sessions', getActiveSessions);
router.post('/sessions/revoke-others', revokeOtherSessions);
router.delete('/sessions/:sessionId', revokeSingleSession);

module.exports = router;
