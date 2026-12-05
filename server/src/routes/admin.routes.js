/**
 * Admin Control Center & Moderation Routes
 * VidTube Platform Architecture - Role-Based Separation (Moderators vs Admins vs Super Admins)
 */
const { Router } = require('express');
const { requireAuth, authorize } = require('../middleware/auth.middleware');
const { USER_ROLES } = require('../constants/appConstants');
const {
  getDashboard,
  getUsers,
  getUserById,
  updateUserStatus,
  updateUserRole,
  getChannels,
  updateChannelStatus,
  getVideos,
  moderateVideo,
  getShorts,
  moderateShort,
  getComments,
  getCommentModerationDetail,
  moderateComment,
  restrictUserCommenting,
  getReports,
  getReportById,
  resolveReport,
  getAuditLogs,
  getModerationRecords,
  getPlatformAnalytics,
  getPlatformSettings,
  updatePlatformSettings,
  getAnnouncements,
  createAnnouncement,
  updateAnnouncement,
  deleteAnnouncement,
  getAdminDownloadsOverview,
  getAdminDownloadLogs,
  revokeDownloadSession,
  getAdminPaymentTransactions,
  updateAdminMembershipPlan,
  overrideAdminUserMembership,
  getAdminSubscriptionsOverview,
  getAdminSubscriptionsList,
  getAdminSubscriptionLifecycleLogs,
  getAdminInvoices,
  getAdminEmailJobs
} = require('../controllers/admin.controller');

const router = Router();

// All moderation and admin routes require authentication
router.use(requireAuth);

const MODERATOR_AND_ADMIN = [USER_ROLES.MODERATOR, USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN];
const ADMIN_ONLY = [USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN];

// Comment Moderation & Safety Triage (Accessible by Moderators & Admins)
router.get('/comments', authorize(...MODERATOR_AND_ADMIN), getComments);
router.get('/comments/:commentId', authorize(...MODERATOR_AND_ADMIN), getCommentModerationDetail);
router.patch('/comments/:commentId/moderation', authorize(...MODERATOR_AND_ADMIN), moderateComment);

router.get('/reports', authorize(...MODERATOR_AND_ADMIN), getReports);
router.get('/reports/:reportId', authorize(...MODERATOR_AND_ADMIN), getReportById);
router.patch('/reports/:reportId', authorize(...MODERATOR_AND_ADMIN), resolveReport);

router.get('/moderation-records', authorize(...MODERATOR_AND_ADMIN), getModerationRecords);

// Strictly Administrator & Super Administrator Routes
router.use(authorize(...ADMIN_ONLY));

// Admin Dashboard Overview
router.get('/dashboard', getDashboard);

// User Management
router.get('/users', getUsers);
router.get('/users/:userId', getUserById);
router.patch('/users/:userId/status', updateUserStatus);
router.patch('/users/:userId/role', updateUserRole);
router.patch('/users/:userId/comment-restriction', restrictUserCommenting);

// Channel Management
router.get('/channels', getChannels);
router.patch('/channels/:channelId/status', updateChannelStatus);

// Video & Shorts Moderation
router.get('/videos', getVideos);
router.patch('/videos/:videoId/moderation', moderateVideo);
router.get('/shorts', getShorts);
router.patch('/shorts/:shortId/moderation', moderateShort);

// Audit Logging & Platform Analytics
router.get('/audit-logs', getAuditLogs);
router.get('/analytics', getPlatformAnalytics);

// Platform Settings & Moderation Rules
router.get('/settings', getPlatformSettings);
router.patch('/settings', updatePlatformSettings);

// Platform Announcements
router.get('/announcements', getAnnouncements);
router.post('/announcements', createAnnouncement);
router.patch('/announcements/:id', updateAnnouncement);
router.delete('/announcements/:id', deleteAnnouncement);

// Subscription Plans, Billing & Download Management (Strictly ADMIN / SUPER_ADMIN)
router.get('/downloads/overview', getAdminDownloadsOverview);
router.get('/downloads/logs', getAdminDownloadLogs);
router.patch('/downloads/sessions/:sessionId/revoke', revokeDownloadSession);
router.get('/payments', getAdminPaymentTransactions);
router.patch('/plans/:tier', updateAdminMembershipPlan);
router.patch('/users/:userId/membership', overrideAdminUserMembership);
router.get('/subscriptions/overview', getAdminSubscriptionsOverview);
router.get('/subscriptions', getAdminSubscriptionsList);
router.get('/subscriptions/lifecycle', getAdminSubscriptionLifecycleLogs);
router.get('/invoices', getAdminInvoices);
router.get('/emails', getAdminEmailJobs);

module.exports = router;
