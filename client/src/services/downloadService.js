/**
 * Video Download Client Service
 */
import api from './api';

const DEVICE_STORAGE_KEY = 'vidtube_device_id';

export const getOrCreateClientDeviceId = () => {
  try {
    let existing = localStorage.getItem(DEVICE_STORAGE_KEY);
    if (!existing) {
      existing = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(DEVICE_STORAGE_KEY, existing);
    }
    return existing;
  } catch {
    return 'web-ephemeral-client';
  }
};

const downloadService = {
  getMyQuota: () => api.get('/downloads/quota'),

  checkEligibility: (videoId, quality) =>
    api.get(`/downloads/eligibility/${videoId}`, {
      params: quality ? { quality } : {}
    }),

  authorizeDownload: ({ videoId, quality, idempotencyKey, deviceName } = {}) =>
    api.post(
      '/downloads/authorize',
      { videoId, quality, deviceName },
      {
        headers: {
          'X-Device-Id': getOrCreateClientDeviceId(),
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
        }
      }
    ),

  updateSessionState: (sessionId, payload) =>
    api.patch(`/downloads/sessions/${sessionId}`, payload),

  retrySession: (sessionId) =>
    api.post(
      `/downloads/sessions/${sessionId}/retry`,
      {},
      {
        headers: {
          'X-Device-Id': getOrCreateClientDeviceId()
        }
      }
    ),

  getHistory: (params = {}) => api.get('/downloads/history', { params }),

  hideHistoryItem: (historyId) => api.delete(`/downloads/history/${historyId}`),

  getDevices: () => api.get('/downloads/devices'),

  removeDevice: (deviceId) => api.delete(`/downloads/devices/${deviceId}`),

  resolveStreamFullUrl: (relativeDownloadUrl) => {
    if (!relativeDownloadUrl) return '';
    if (/^https?:\/\//i.test(relativeDownloadUrl)) return relativeDownloadUrl;
    const base = api.defaults.baseURL || '/api';
    const stripped = relativeDownloadUrl.replace(/^\/api/, '');
    return `${base.replace(/\/$/, '')}${stripped}`;
  }
};

export default downloadService;
