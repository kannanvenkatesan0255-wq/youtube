/**
 * VidTube Platform Admin & Moderation Frontend Service
 * Phase 9 Admin Control Center, Content Moderation & Platform Security
 */
import api from './api';

export const adminService = {
  // 1. Dashboard Overview
  getDashboard: async () => {
    return api.get('/admin/dashboard');
  },

  // 2. User Management
  getUsers: async (params = {}) => {
    return api.get('/admin/users', { params });
  },

  getUserById: async (id) => {
    return api.get(`/admin/users/${id}`);
  },

  updateUserStatus: async (id, data) => {
    return api.patch(`/admin/users/${id}/status`, data);
  },

  updateUserRole: async (id, data) => {
    return api.patch(`/admin/users/${id}/role`, data);
  },

  // 3. Channel Management
  getChannels: async (params = {}) => {
    return api.get('/admin/channels', { params });
  },

  updateChannelStatus: async (id, data) => {
    return api.patch(`/admin/channels/${id}/status`, data);
  },

  // 4. Content Moderation: Videos & Shorts
  getVideos: async (params = {}) => {
    return api.get('/admin/videos', { params });
  },

  moderateVideo: async (id, data) => {
    return api.patch(`/admin/videos/${id}/moderation`, data);
  },

  getShorts: async (params = {}) => {
    return api.get('/admin/shorts', { params });
  },

  moderateShort: async (id, data) => {
    return api.patch(`/admin/shorts/${id}/moderation`, data);
  },

  // 5. Comment Moderation & History
  getComments: async (params = {}) => {
    return api.get('/admin/comments', { params });
  },

  getCommentDetail: async (commentId) => {
    return api.get(`/admin/comments/${commentId}`);
  },

  moderateComment: async (id, data) => {
    return api.patch(`/admin/comments/${id}/moderation`, data);
  },

  restrictUserCommenting: async (userId, data) => {
    return api.patch(`/admin/users/${userId}/comment-restriction`, data);
  },

  getModerationRecords: async (params = {}) => {
    return api.get('/admin/moderation-records', { params });
  },

  // 6. Reports & Moderation Queue
  getReports: async (params = {}) => {
    return api.get('/admin/reports', { params });
  },

  getReportById: async (id) => {
    return api.get(`/admin/reports/${id}`);
  },

  resolveReport: async (id, data) => {
    return api.patch(`/admin/reports/${id}`, data);
  },

  // Public Report Submission (Any Authenticated User)
  submitReport: async (data) => {
    return api.post('/reports', data);
  },

  appendReportDetails: async (contentId, description) => {
    return api.patch(`/reports/${contentId}/append`, { description });
  },

  // 7. Immutable Audit Logs
  getAuditLogs: async (params = {}) => {
    return api.get('/admin/audit-logs', { params });
  },

  // 8. Platform Analytics
  getPlatformAnalytics: async (params = {}) => {
    return api.get('/admin/analytics', { params });
  },

  // 9. Platform Global Settings
  getPlatformSettings: async () => {
    return api.get('/admin/settings');
  },

  updatePlatformSettings: async (data) => {
    return api.patch('/admin/settings', data);
  },

  // 10. Announcements
  getAnnouncements: async (params = {}) => {
    return api.get('/admin/announcements', { params });
  },

  createAnnouncement: async (data) => {
    return api.post('/admin/announcements', data);
  },

  updateAnnouncement: async (id, data) => {
    return api.patch(`/admin/announcements/${id}`, data);
  },

  deleteAnnouncement: async (id) => {
    return api.delete(`/admin/announcements/${id}`);
  },

  // Public active announcement banner
  getActiveAnnouncement: async () => {
    return api.get('/announcements/active');
  },

  // 11. Subscription Plans, Billing & Download Management (Admin Only)
  getDownloadsOverview: async () => {
    return api.get('/admin/downloads/overview');
  },

  getDownloadLogs: async (params = {}) => {
    return api.get('/admin/downloads/logs', { params });
  },

  revokeDownloadSession: async (sessionId, reason = '') => {
    return api.patch(`/admin/downloads/sessions/${sessionId}/revoke`, { reason });
  },

  getPaymentTransactions: async (params = {}) => {
    return api.get('/admin/payments', { params });
  },

  updateMembershipPlan: async (tier, data) => {
    return api.patch(`/admin/plans/${tier}`, data);
  },

  overrideUserMembership: async (userId, data) => {
    return api.patch(`/admin/users/${userId}/membership`, data);
  },

  // 12. Comprehensive Subscription Management & Lifecycle Audits
  getSubscriptionsOverview: async () => {
    return api.get('/admin/subscriptions/overview');
  },

  getSubscriptionsList: async (params = {}) => {
    return api.get('/admin/subscriptions', { params });
  },

  getSubscriptionLifecycleLogs: async (params = {}) => {
    return api.get('/admin/subscriptions/lifecycle', { params });
  },

  getInvoices: async (params = {}) => {
    return api.get('/admin/invoices', { params });
  },

  getEmailJobs: async (params = {}) => {
    return api.get('/admin/emails', { params });
  }
};

export default adminService;
