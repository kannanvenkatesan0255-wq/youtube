/**
 * Account Security Dashboard API Service
 */
import api from './api';

export const securityService = {
  getOverview: () => api.get('/security/overview'),

  getLoginHistory: (params = {}) => api.get('/security/login-history', { params }),

  getTrustedDevices: () => api.get('/security/trusted-devices'),

  revokeTrustedDevice: (deviceId) => api.delete(`/security/trusted-devices/${deviceId}`),

  revokeAllTrustedDevices: () => api.delete('/security/trusted-devices'),

  getSessions: () => api.get('/security/sessions'),

  revokeSession: (sessionId) => api.delete(`/security/sessions/${sessionId}`),

  revokeOtherSessions: () => api.post('/security/sessions/revoke-others')
};

export default securityService;
