/**
 * Administrative Control Center & Content Moderation Service
 * VidTube Platform Architecture - Phase 9 Content Moderation & Platform Security
 */
const mongoose = require('mongoose');
const User = require('../models/User');
const Channel = require('../models/Channel');
const Video = require('../models/Video');
const Short = require('../models/Short');
const Comment = require('../models/Comment');
const Subscription = require('../models/Subscription');
const Report = require('../models/Report');
const AuditLog = require('../models/AuditLog');
const PlatformSetting = require('../models/PlatformSetting');
const Announcement = require('../models/Announcement');
const AnalyticsEvent = require('../models/AnalyticsEvent');
const CommentEditHistory = require('../models/CommentEditHistory');
const ModerationRecord = require('../models/ModerationRecord');
const { MembershipPlan } = require('../models/MembershipPlan');
const { UserMembership } = require('../models/UserMembership');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const { DownloadSession } = require('../models/DownloadSession');
const { DownloadHistory } = require('../models/DownloadHistory');
const { RegisteredDevice } = require('../models/RegisteredDevice');
const { Invoice } = require('../models/Invoice');
const { SubscriptionLifecycleLog } = require('../models/SubscriptionLifecycleLog');
const { EmailJob } = require('../models/EmailJob');
const {
  listMembershipPlans,
  adminUpdateMembershipPlan,
  adminAssignUserMembership
} = require('./membership.service');
const { rollbackQuota } = require('./quota.service');
const { logAudit } = require('./audit.service');
const { createNotification } = require('./notification.service');
const { emitToContent } = require('./socket.service');
const { ApiError } = require('../utils/apiError');
const {
  USER_ROLES,
  ACCOUNT_STATUS,
  REPORT_STATUS,
  MODERATION_ACTIONS,
  MODERATION_STATUS,
  AUDIT_ACTIONS,
  NOTIFICATION_TYPES
} = require('../constants/appConstants');

/**
 * Platform Dashboard Overview & Statistics
 */
const getDashboardStats = async () => {
  const [
    totalUsers,
    totalChannels,
    totalVideos,
    totalShorts,
    totalComments,
    totalSubscriptions,
    pendingReports,
    suspendedUsers,
    videoViewsSum,
    shortViewsSum,
    recentUsers,
    recentVideos,
    recentReports,
    recentAuditLogs
  ] = await Promise.all([
    User.countDocuments(),
    Channel.countDocuments(),
    Video.countDocuments(),
    Short.countDocuments(),
    Comment.countDocuments(),
    Subscription.countDocuments(),
    Report.countDocuments({ status: REPORT_STATUS.PENDING }),
    User.countDocuments({ accountStatus: { $in: [ACCOUNT_STATUS.SUSPENDED, ACCOUNT_STATUS.BANNED] } }),
    Video.aggregate([{ $group: { _id: null, total: { $sum: '$views' } } }]),
    Short.aggregate([{ $group: { _id: null, total: { $sum: '$views' } } }]),
    User.find().sort({ createdAt: -1 }).limit(5).select('name username email role accountStatus createdAt avatar').lean(),
    Video.find().sort({ createdAt: -1 }).limit(5).populate('channel', 'name handle avatar').select('title views visibility moderationStatus createdAt thumbnailUrl duration').lean(),
    Report.find().sort({ createdAt: -1 }).limit(5).populate('reporter', 'name username').populate('moderator', 'name username').lean(),
    AuditLog.find().sort({ createdAt: -1 }).limit(6).populate('admin', 'name username email role').lean()
  ]);

  const totalViews = (videoViewsSum[0]?.total || 0) + (shortViewsSum[0]?.total || 0);

  return {
    metrics: {
      totalUsers,
      totalChannels,
      totalVideos,
      totalShorts,
      totalComments,
      totalSubscriptions,
      totalViews,
      pendingReports,
      suspendedUsers
    },
    recentUsers,
    recentVideos,
    recentReports,
    recentAuditLogs
  };
};

/**
 * Get Paginated User Directory with Search & Filters
 */
const getUsers = async ({ page = 1, limit = 20, q = '', role = '', status = '', sortBy = 'createdAt', order = 'desc' }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const safeSortFields = ['createdAt', 'name', 'username', 'email', 'role', 'accountStatus'];
  const resolvedSortBy = safeSortFields.includes(String(sortBy || '')) ? String(sortBy) : 'createdAt';

  const filter = {};
  if (typeof role === 'string' && role.trim()) filter.role = role.trim();
  if (typeof status === 'string' && status.trim()) filter.accountStatus = status.trim();

  if (typeof q === 'string' && q.trim()) {
    const rx = new RegExp(q.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { username: rx }, { email: rx }];
  }

  const sort = { [resolvedSortBy]: order === 'desc' ? -1 : 1 };

  const [users, total] = await Promise.all([
    User.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(parsedLimit)
      .populate('channel', 'name handle avatar subscribersCount')
      .select('-passwordHash -refreshToken -passwordResetToken -passwordResetExpires')
      .lean(),
    User.countDocuments(filter)
  ]);

  return {
    users,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

/**
 * Get Single User Details with Associated Metrics & Reports
 */
const getUserById = async (userId) => {
  const user = await User.findById(userId)
    .populate('channel')
    .select('-passwordHash -refreshToken -passwordResetToken -passwordResetExpires')
    .lean();

  if (!user) {
    throw new ApiError(404, 'User not found.');
  }

  const [videoCount, shortCount, commentCount, reportHistory, userAuditLogs] = await Promise.all([
    Video.countDocuments({ owner: userId }),
    Short.countDocuments({ owner: userId }),
    Comment.countDocuments({ user: userId }),
    Report.find({ $or: [{ reportedUser: userId }, { contentId: userId }] })
      .populate('reporter', 'name username')
      .lean(),
    AuditLog.find({ targetId: String(userId), targetType: 'User' })
      .sort({ createdAt: -1 })
      .populate('admin', 'name username')
      .lean()
  ]);

  return {
    user,
    stats: {
      videoCount,
      shortCount,
      commentCount
    },
    reportHistory,
    auditHistory: userAuditLogs
  };
};

/**
 * Update User Account Status (Suspend, Ban, Restore)
 */
const updateUserStatus = async (adminUser, userId, { status, reason = '' }, req = null) => {
  if (adminUser._id.toString() === userId.toString()) {
    throw new ApiError(400, 'Administrators cannot alter their own account status.');
  }

  const target = await User.findById(userId);
  if (!target) {
    throw new ApiError(404, 'Target user not found.');
  }

  // Super Admin account protection
  if (target.role === USER_ROLES.SUPER_ADMIN && adminUser.role !== USER_ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only a Super Admin can modify another Super Admin account.');
  }

  const previousStatus = target.accountStatus;
  target.accountStatus = status;

  if (status === ACCOUNT_STATUS.SUSPENDED) {
    target.suspensionReason = reason || 'Suspended by administrator.';
  } else if (status === ACCOUNT_STATUS.BANNED) {
    target.banReason = reason || 'Permanently banned by administrator.';
    target.bannedAt = new Date();
  } else if (status === ACCOUNT_STATUS.ACTIVE) {
    target.suspensionReason = '';
    target.banReason = '';
    target.bannedAt = null;
  }

  await target.save();

  // Determine audit action
  let auditAction = AUDIT_ACTIONS.USER_RESTORE;
  if (status === ACCOUNT_STATUS.SUSPENDED) auditAction = AUDIT_ACTIONS.USER_SUSPEND;
  else if (status === ACCOUNT_STATUS.BANNED) auditAction = AUDIT_ACTIONS.USER_BAN;

  await logAudit({
    adminId: adminUser._id,
    action: auditAction,
    targetType: 'User',
    targetId: userId,
    reason,
    metadata: { previousStatus, newStatus: status, username: target.username },
    req
  });

  return {
    _id: target._id,
    username: target.username,
    accountStatus: target.accountStatus,
    reason: target.suspensionReason || target.banReason
  };
};

/**
 * Update User Role (Promote/Demote) - Super Admin only
 */
const updateUserRole = async (adminUser, targetUserId, { role, reason = '' }, req = null) => {
  if (adminUser.role !== USER_ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Forbidden. Only Super Administrators can alter user roles.');
  }

  if (adminUser._id.toString() === targetUserId.toString()) {
    throw new ApiError(400, 'Super Administrators cannot demote themselves directly.');
  }

  const target = await User.findById(targetUserId);
  if (!target) {
    throw new ApiError(404, 'Target user not found.');
  }

  const previousRole = target.role;
  target.role = role;
  await target.save();

  await logAudit({
    adminId: adminUser._id,
    action: AUDIT_ACTIONS.USER_ROLE_CHANGE,
    targetType: 'User',
    targetId: targetUserId,
    reason,
    metadata: { previousRole, newRole: role, username: target.username },
    req
  });

  return {
    _id: target._id,
    username: target.username,
    role: target.role
  };
};

/**
 * Channel Management: List Channels
 */
const getChannels = async ({ page = 1, limit = 20, q = '', status = '', sortBy = 'createdAt', order = 'desc' }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (status) filter.status = status;

  if (q && q.trim()) {
    const rx = new RegExp(q.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { handle: rx }, { description: rx }];
  }

  const sort = { [sortBy]: order === 'desc' ? -1 : 1 };

  const [channels, total] = await Promise.all([
    Channel.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(parsedLimit)
      .populate('owner', 'name username email role accountStatus')
      .lean(),
    Channel.countDocuments(filter)
  ]);

  return {
    channels,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

/**
 * Channel Management: Update Channel Status (Suspend/Restore)
 */
const updateChannelStatus = async (adminUser, channelId, { status, reason = '' }, req = null) => {
  const channel = await Channel.findById(channelId);
  if (!channel) {
    throw new ApiError(404, 'Channel not found.');
  }

  const previousStatus = channel.status || 'active';
  channel.status = status;
  channel.statusReason = reason;
  await channel.save();

  const auditAction = status === 'active' ? AUDIT_ACTIONS.CHANNEL_RESTORE : AUDIT_ACTIONS.CHANNEL_SUSPEND;

  await logAudit({
    adminId: adminUser._id,
    action: auditAction,
    targetType: 'Channel',
    targetId: channelId,
    reason,
    metadata: { previousStatus, newStatus: status, handle: channel.handle },
    req
  });

  return {
    _id: channel._id,
    name: channel.name,
    handle: channel.handle,
    status: channel.status,
    statusReason: channel.statusReason
  };
};

/**
 * Video Moderation: Get Videos Directory
 */
const getVideos = async ({ page = 1, limit = 20, q = '', moderationStatus = '', visibility = '', channelId = null }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (typeof moderationStatus === 'string' && moderationStatus.trim()) {
    filter.moderationStatus = moderationStatus.trim();
  }
  if (typeof visibility === 'string' && visibility.trim()) {
    filter.visibility = visibility.trim();
  }
  if (typeof channelId === 'string' && mongoose.Types.ObjectId.isValid(channelId)) {
    filter.channel = channelId;
  } else if (channelId instanceof mongoose.Types.ObjectId) {
    filter.channel = channelId;
  }

  if (typeof q === 'string' && q.trim()) {
    const rx = new RegExp(q.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i');
    filter.$or = [{ title: rx }, { description: rx }];
  }

  const [videos, total] = await Promise.all([
    Video.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .populate('channel', 'name handle avatar')
      .populate('owner', 'name username email')
      .populate('moderatedBy', 'name username')
      .lean(),
    Video.countDocuments(filter)
  ]);

  return {
    videos,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

/**
 * Video Moderation: Apply Moderation Action
 */
const moderateVideo = async (adminUser, videoId, { action, reason = '' }, req = null) => {
  const video = await Video.findById(videoId);
  if (!video) {
    throw new ApiError(404, 'Video not found.');
  }

  const validActions = Object.values(MODERATION_ACTIONS);
  if (!validActions.includes(action)) {
    throw new ApiError(400, `Invalid moderation action '${action}'.`);
  }

  const previousModerationStatus = video.moderationStatus || MODERATION_STATUS.CLEAN;
  let newStatus = MODERATION_STATUS.CLEAN;

  if (action === MODERATION_ACTIONS.REMOVED) {
    newStatus = MODERATION_STATUS.REMOVED;
    video.visibility = 'private'; // unpublish from public
  } else if (action === MODERATION_ACTIONS.RESTRICTED) {
    newStatus = MODERATION_STATUS.RESTRICTED;
    video.visibility = 'unlisted';
  } else if (action === MODERATION_ACTIONS.WARNING) {
    newStatus = MODERATION_STATUS.FLAGGED;
  } else if (action === MODERATION_ACTIONS.RESTORED || action === MODERATION_ACTIONS.NONE) {
    newStatus = MODERATION_STATUS.CLEAN;
    video.visibility = 'public';
  }

  video.moderationStatus = newStatus;
  video.moderationReason = reason;
  video.moderatedBy = adminUser._id;
  video.moderatedAt = new Date();

  await video.save();

  await logAudit({
    adminId: adminUser._id,
    action: AUDIT_ACTIONS.VIDEO_MODERATE,
    targetType: 'Video',
    targetId: videoId,
    reason,
    metadata: {
      action,
      previousModerationStatus,
      newModerationStatus: newStatus,
      videoTitle: video.title
    },
    req
  });

  return {
    _id: video._id,
    title: video.title,
    moderationStatus: video.moderationStatus,
    moderationReason: video.moderationReason,
    visibility: video.visibility
  };
};

/**
 * Shorts Moderation: Get Shorts Directory
 */
const getShorts = async ({ page = 1, limit = 20, q = '', moderationStatus = '', visibility = '', channelId = null }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (typeof moderationStatus === 'string' && moderationStatus.trim()) {
    filter.moderationStatus = moderationStatus.trim();
  }
  if (typeof visibility === 'string' && visibility.trim()) {
    filter.visibility = visibility.trim();
  }
  if (typeof channelId === 'string' && mongoose.Types.ObjectId.isValid(channelId)) {
    filter.channel = channelId;
  } else if (channelId instanceof mongoose.Types.ObjectId) {
    filter.channel = channelId;
  }

  if (typeof q === 'string' && q.trim()) {
    const rx = new RegExp(q.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i');
    filter.$or = [{ title: rx }, { description: rx }];
  }

  const [shorts, total] = await Promise.all([
    Short.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .populate('channel', 'name handle avatar')
      .populate('owner', 'name username email')
      .populate('moderatedBy', 'name username')
      .lean(),
    Short.countDocuments(filter)
  ]);

  return {
    shorts,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

/**
 * Shorts Moderation: Apply Moderation Action
 */
const moderateShort = async (adminUser, shortId, { action, reason = '' }, req = null) => {
  const short = await Short.findById(shortId);
  if (!short) {
    throw new ApiError(404, 'Short not found.');
  }

  const validActions = Object.values(MODERATION_ACTIONS);
  if (!validActions.includes(action)) {
    throw new ApiError(400, `Invalid moderation action '${action}'.`);
  }

  const previousModerationStatus = short.moderationStatus || MODERATION_STATUS.CLEAN;
  let newStatus = MODERATION_STATUS.CLEAN;

  if (action === MODERATION_ACTIONS.REMOVED) {
    newStatus = MODERATION_STATUS.REMOVED;
    short.visibility = 'private';
  } else if (action === MODERATION_ACTIONS.RESTRICTED) {
    newStatus = MODERATION_STATUS.RESTRICTED;
    short.visibility = 'unlisted';
  } else if (action === MODERATION_ACTIONS.WARNING) {
    newStatus = MODERATION_STATUS.FLAGGED;
  } else if (action === MODERATION_ACTIONS.RESTORED || action === MODERATION_ACTIONS.NONE) {
    newStatus = MODERATION_STATUS.CLEAN;
    short.visibility = 'public';
  }

  short.moderationStatus = newStatus;
  short.moderationReason = reason;
  short.moderatedBy = adminUser._id;
  short.moderatedAt = new Date();

  await short.save();

  await logAudit({
    adminId: adminUser._id,
    action: AUDIT_ACTIONS.SHORT_MODERATE,
    targetType: 'Short',
    targetId: shortId,
    reason,
    metadata: {
      action,
      previousModerationStatus,
      newModerationStatus: newStatus,
      shortTitle: short.title
    },
    req
  });

  return {
    _id: short._id,
    title: short.title,
    moderationStatus: short.moderationStatus,
    moderationReason: short.moderationReason,
    visibility: short.visibility
  };
};

/**
 * Comment Moderation: Get Comments Directory with Filters (Status, Flags, Reports, Type)
 */
const getComments = async ({
  page = 1,
  limit = 20,
  q = '',
  moderationStatus = '',
  flag = '',
  hasReports = '',
  isReply = ''
}) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (moderationStatus) filter.moderationStatus = moderationStatus;
  if (flag) filter.moderationFlags = flag;
  if (hasReports === 'true' || hasReports === true) filter.reportCount = { $gt: 0 };
  if (isReply === 'true') filter.parentComment = { $ne: null };
  if (isReply === 'false') filter.parentComment = null;

  if (q && q.trim()) {
    filter.content = new RegExp(q.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i');
  }

  const [comments, total] = await Promise.all([
    Comment.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .populate('user', 'name username avatar email accountStatus warningCount commentRestrictedUntil')
      .populate('video', 'title')
      .populate('short', 'title')
      .populate('parentComment', 'content user isDeleted')
      .populate('moderatedBy', 'name username')
      .lean(),
    Comment.countDocuments(filter)
  ]);

  comments.forEach((c) => {
    c.text = c.content;
  });

  return {
    comments,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

/**
 * Comment Moderation: Get Complete Comment Context, Replies, Reports, Edit History & Moderation Records
 */
const getCommentModerationDetail = async (commentId) => {
  const comment = await Comment.findById(commentId)
    .populate('user', 'name username avatar email accountStatus warningCount commentRestrictedUntil')
    .populate('video', 'title')
    .populate('short', 'title')
    .populate('parentComment', 'content user isDeleted createdAt')
    .populate('moderatedBy', 'name username role')
    .lean();

  if (!comment) {
    throw new ApiError(404, 'Comment not found.');
  }

  const [replies, reports, editHistory, moderationRecords] = await Promise.all([
    Comment.find({ parentComment: commentId })
      .sort({ createdAt: 1 })
      .populate('user', 'name username avatar accountStatus')
      .lean(),
    Report.find({ contentType: 'Comment', contentId: commentId })
      .sort({ createdAt: -1 })
      .populate('reporter', 'name username')
      .populate('moderator', 'name username')
      .lean(),
    CommentEditHistory.find({ comment: commentId })
      .sort({ version: -1 })
      .populate('editor', 'name username')
      .lean(),
    ModerationRecord.find({ comment: commentId })
      .sort({ createdAt: -1 })
      .populate('moderator', 'name username role')
      .lean()
  ]);

  return {
    comment: { ...comment, text: comment.content },
    replies: replies.map((r) => ({ ...r, text: r.content })),
    reports,
    editHistory,
    moderationRecords
  };
};

/**
 * Comment Moderation: Apply Moderation Action (Approve, Remove, Restore, Restrict, Warn)
 */
const moderateComment = async (
  adminUser,
  commentId,
  { action, reason = '', internalNotes = '', restrictHours = 0 },
  req = null
) => {
  const comment = await Comment.findById(commentId);
  if (!comment) {
    throw new ApiError(404, 'Comment not found.');
  }

  const previousModerationStatus = comment.moderationStatus || MODERATION_STATUS.CLEAN;
  let newStatus = MODERATION_STATUS.CLEAN;
  const normalizedAction = (action || '').toLowerCase();

  if (normalizedAction === MODERATION_ACTIONS.REMOVED || normalizedAction === 'remove') {
    newStatus = MODERATION_STATUS.REMOVED;
  } else if (normalizedAction === MODERATION_ACTIONS.RESTRICTED || normalizedAction === 'restrict') {
    newStatus = MODERATION_STATUS.RESTRICTED;
  } else if (normalizedAction === MODERATION_ACTIONS.WARNING || normalizedAction === 'flagged') {
    newStatus = MODERATION_STATUS.FLAGGED;
  } else if (
    normalizedAction === MODERATION_ACTIONS.RESTORED ||
    normalizedAction === MODERATION_ACTIONS.APPROVED ||
    normalizedAction === MODERATION_ACTIONS.NONE ||
    normalizedAction === 'clean' ||
    normalizedAction === 'approve'
  ) {
    newStatus = MODERATION_STATUS.CLEAN;
  }

  comment.moderationStatus = newStatus;
  comment.moderationReason = reason;
  comment.moderatedBy = adminUser._id;
  comment.moderatedAt = new Date();
  await comment.save();

  const auditAction =
    normalizedAction === MODERATION_ACTIONS.APPROVED || normalizedAction === 'approve'
      ? AUDIT_ACTIONS.COMMENT_APPROVE
      : AUDIT_ACTIONS.COMMENT_MODERATE;

  await Promise.all([
    logAudit({
      adminId: adminUser._id,
      action: auditAction,
      targetType: 'Comment',
      targetId: commentId,
      reason,
      metadata: {
        action: normalizedAction,
        previousModerationStatus,
        newModerationStatus: newStatus,
        hasInternalNotes: Boolean(internalNotes)
      },
      req
    }),
    ModerationRecord.create({
      targetType: 'Comment',
      targetId: comment._id,
      comment: comment._id,
      user: comment.user,
      actionType: `comment_${normalizedAction || 'moderate'}`,
      previousStatus: previousModerationStatus,
      newStatus,
      reason,
      source: 'manual',
      moderator: adminUser._id,
      internalNotes: (internalNotes || '').trim(),
      metadata: { restrictHours }
    })
  ]);

  // Issue user warning if action === 'warning'
  if (normalizedAction === MODERATION_ACTIONS.WARNING && comment.user) {
    await User.findByIdAndUpdate(comment.user, { $inc: { warningCount: 1 } });
    createNotification({
      recipient: comment.user,
      sender: adminUser._id,
      type: NOTIFICATION_TYPES.MODERATION_WARNING,
      contentType: 'Comment',
      contentId: comment._id,
      comment: comment._id,
      message: `Community Guidelines Warning on your comment${reason ? `: ${reason}` : '.'}`,
      link: comment.contentType === 'Short' ? `/shorts/${comment.short || comment.contentId}` : `/watch/${comment.video || comment.contentId}`
    });
  }

  // Apply temporary commenting restriction if requested (Administrators only or authorized actions)
  if (Number(restrictHours) > 0 && comment.user) {
    const until = new Date(Date.now() + Number(restrictHours) * 60 * 60 * 1000);
    await User.findByIdAndUpdate(comment.user, {
      commentRestrictedUntil: until,
      commentRestrictionReason: reason || 'Repeated comment policy violation'
    });
    await logAudit({
      adminId: adminUser._id,
      action: AUDIT_ACTIONS.USER_RESTRICT,
      targetType: 'User',
      targetId: comment.user,
      reason: reason || `Commenting restricted for ${restrictHours}h`,
      metadata: { restrictHours, restrictedUntil: until },
      req
    });
  }

  // Real-time update broadcast to public content room (NEVER expose internalNotes!)
  const contentType = comment.contentType || 'Video';
  const contentId = comment.contentId || comment.video || comment.short;
  if (contentId) {
    emitToContent(`${contentType}:${contentId}`, 'comment_moderated', {
      commentId: comment._id,
      moderationStatus: newStatus,
      isRemovedByModerator: newStatus === MODERATION_STATUS.REMOVED
    });
  }

  return {
    _id: comment._id,
    content: comment.content,
    moderationStatus: comment.moderationStatus,
    moderationReason: comment.moderationReason
  };
};

/**
 * Temporarily restrict a user from commenting (Admin / Super Admin)
 */
const restrictUserCommenting = async (adminUser, targetUserId, { hours = 24, reason = '' }, req = null) => {
  const user = await User.findById(targetUserId);
  if (!user) {
    throw new ApiError(404, 'User not found.');
  }

  const parsedHours = Math.max(0, Math.min(720, Number(hours) || 0));
  const until = parsedHours > 0 ? new Date(Date.now() + parsedHours * 60 * 60 * 1000) : null;

  user.commentRestrictedUntil = until;
  user.commentRestrictionReason = until ? (reason || 'Temporary commenting restriction applied.') : '';
  await user.save();

  await Promise.all([
    logAudit({
      adminId: adminUser._id,
      action: AUDIT_ACTIONS.USER_RESTRICT,
      targetType: 'User',
      targetId: targetUserId,
      reason: reason || `Comment restriction: ${parsedHours}h`,
      metadata: { hours: parsedHours, restrictedUntil: until },
      req
    }),
    ModerationRecord.create({
      targetType: 'User',
      targetId: user._id,
      user: user._id,
      actionType: parsedHours > 0 ? 'user_comment_restricted' : 'user_comment_restriction_lifted',
      reason,
      source: 'manual',
      moderator: adminUser._id,
      metadata: { hours: parsedHours, restrictedUntil: until }
    })
  ]);

  return {
    _id: user._id,
    username: user.username,
    commentRestrictedUntil: user.commentRestrictedUntil,
    commentRestrictionReason: user.commentRestrictionReason
  };
};

/**
 * Content Reporting: Submit a Report (Authenticated Users)
 */
const createReport = async ({ reporterId, contentType, contentId, reason, description = '' }) => {
  // Validate target existence
  let targetDoc = null;
  if (!mongoose.Types.ObjectId.isValid(contentId)) {
    throw new ApiError(400, 'Invalid target content identifier.');
  }
  const cId = new mongoose.Types.ObjectId(contentId);

  const rawType = (contentType || '').trim();
  const lowerType = rawType.toLowerCase();
  let normalizedType = rawType;
  if (lowerType === 'video') normalizedType = 'Video';
  else if (lowerType === 'short') normalizedType = 'Short';
  else if (lowerType === 'comment') normalizedType = 'Comment';
  else if (lowerType === 'channel') normalizedType = 'Channel';
  else if (lowerType === 'user') normalizedType = 'User';

  const reportPayload = {
    reporter: reporterId,
    contentType: normalizedType,
    contentId: cId,
    reason: typeof reason === 'string' ? reason.trim() : reason,
    description: typeof description === 'string' ? description.trim() : ''
  };

  if (normalizedType === 'Video') {
    targetDoc = await Video.findById(cId);
    reportPayload.video = cId;
  } else if (normalizedType === 'Short') {
    targetDoc = await Short.findById(cId);
    reportPayload.short = cId;
  } else if (normalizedType === 'Comment') {
    targetDoc = await Comment.findById(cId);
    reportPayload.comment = cId;
  } else if (normalizedType === 'Channel') {
    targetDoc = await Channel.findById(cId);
    reportPayload.channel = cId;
  } else if (normalizedType === 'User') {
    targetDoc = await User.findById(cId);
    reportPayload.reportedUser = cId;
  }

  if (!targetDoc) {
    throw new ApiError(404, `Reported ${normalizedType} does not exist.`);
  }

  // Duplicate report prevention: Check if user already submitted a pending/under_review report for this target
  const existingReport = await Report.findOne({
    reporter: reporterId,
    contentId: cId,
    status: { $in: [REPORT_STATUS.PENDING, REPORT_STATUS.UNDER_REVIEW] }
  });

  if (existingReport) {
    throw new ApiError(409, 'You have already submitted a pending report for this content.');
  }

  const report = await Report.create(reportPayload);

  // Increment comment reportCount & optionally flag for admin review (NEVER auto-delete!)
  if (normalizedType === 'Comment') {
    await Comment.findByIdAndUpdate(cId, {
      $inc: { reportCount: 1 },
      $addToSet: { moderationFlags: 'user_reported' }
    });
  }

  return report;
};

/**
 * Append Additional Context to an Existing Pending Report by the Same Reporter (No Duplicate Record)
 */
const appendToExistingReport = async ({ reporterId, contentId, description = '' }) => {
  const report = await Report.findOne({
    reporter: reporterId,
    contentId,
    status: { $in: [REPORT_STATUS.PENDING, REPORT_STATUS.UNDER_REVIEW] }
  });

  if (!report) {
    throw new ApiError(404, 'No active report found to update.');
  }

  const extra = (description || '').trim();
  if (extra) {
    report.description = report.description
      ? `${report.description}\n[Additional note]: ${extra}`.slice(0, 500)
      : extra.slice(0, 500);
    report.reportUpdatesCount = (report.reportUpdatesCount || 0) + 1;
    await report.save();
  }

  return report;
};

/**
 * Admin Reports: Get Reports List
 */
const getReports = async ({ page = 1, limit = 20, status = '', contentType = '', reason = '', sortBy = 'createdAt', order = 'desc' }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (status) filter.status = status;
  if (contentType) {
    const lower = contentType.trim().toLowerCase();
    const map = { video: 'Video', short: 'Short', comment: 'Comment', channel: 'Channel', user: 'User' };
    filter.contentType = map[lower] || contentType;
  }
  if (reason) filter.reason = reason;

  const sort = { [sortBy]: order === 'desc' ? -1 : 1 };

  const [reports, total] = await Promise.all([
    Report.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(parsedLimit)
      .populate('reporter', 'name username email')
      .populate('moderator', 'name username')
      .populate('video', 'title thumbnailUrl visibility')
      .populate('short', 'title thumbnailUrl visibility')
      .populate('comment', 'content contentType contentId parentComment repliesCount moderationStatus moderationFlags reportCount isDeleted')
      .populate('channel', 'name handle avatar')
      .populate('reportedUser', 'name username email')
      .lean(),
    Report.countDocuments(filter)
  ]);

  reports.forEach((r) => {
    if (r.comment) {
      r.comment.text = r.comment.content;
    }
  });

  return {
    reports,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

/**
 * Admin Reports: Get Single Report by ID
 */
const getReportById = async (reportId) => {
  const report = await Report.findById(reportId)
    .populate('reporter', 'name username email')
    .populate('moderator', 'name username')
    .populate('video')
    .populate('short')
    .populate('comment')
    .populate('channel')
    .populate('reportedUser')
    .lean();

  if (!report) {
    throw new ApiError(404, 'Report not found.');
  }

  return report;
};

/**
 * Admin Reports: Resolve or Reject Report with Action (Atomic Concurrency Protection)
 */
const resolveReport = async (
  adminUser,
  reportId,
  { status, resolutionNotes = '', resolutionAction = 'none', notes, action, internalNotes = '' },
  req = null
) => {
  const finalNotes = (resolutionNotes || notes || '').trim();
  const rawAction = resolutionAction !== 'none' ? resolutionAction : action || 'none';

  const actionAliasMap = {
    content_removed: MODERATION_ACTIONS.REMOVED,
    content_restricted: MODERATION_ACTIONS.RESTRICTED,
    warning_issued: MODERATION_ACTIONS.WARNING,
    user_suspended: MODERATION_ACTIONS.REMOVED,
    no_action: MODERATION_ACTIONS.NONE,
    approved: MODERATION_ACTIONS.APPROVED,
    restored: MODERATION_ACTIONS.RESTORED
  };
  const finalAction = actionAliasMap[rawAction] || rawAction;

  const existing = await Report.findById(reportId);
  if (!existing) {
    throw new ApiError(404, 'Report not found.');
  }

  // Atomic lock: prevent two moderators from finalizing the same report simultaneously
  const previousStatus = existing.status;
  const isFinalizing = [REPORT_STATUS.RESOLVED, REPORT_STATUS.REJECTED, REPORT_STATUS.DISMISSED].includes(status);

  const report = await Report.findOneAndUpdate(
    {
      _id: reportId,
      ...(isFinalizing ? { status: { $in: [REPORT_STATUS.PENDING, REPORT_STATUS.UNDER_REVIEW, REPORT_STATUS.ESCALATED] } } : {})
    },
    {
      $set: {
        status,
        moderator: adminUser._id,
        assignedModerator: adminUser._id,
        resolutionNotes: finalNotes,
        resolutionAction: finalAction,
        resolvedAt: new Date()
      }
    },
    { new: true, runValidators: true }
  );

  if (!report) {
    throw new ApiError(409, 'This report has already been resolved by another moderator.');
  }

  // Suspend target user when explicit user_suspended resolution action is selected
  if (rawAction === 'user_suspended') {
    let targetUserId = report.reportedUser || null;
    if (!targetUserId && report.contentType === 'Video') {
      const v = await Video.findById(report.contentId).select('owner').lean();
      targetUserId = v?.owner || null;
    } else if (!targetUserId && report.contentType === 'Short') {
      const s = await Short.findById(report.contentId).select('owner').lean();
      targetUserId = s?.owner || null;
    } else if (!targetUserId && report.contentType === 'Comment') {
      const c = await Comment.findById(report.contentId).select('user').lean();
      targetUserId = c?.user || null;
    } else if (!targetUserId && report.contentType === 'Channel') {
      const ch = await Channel.findById(report.contentId).select('owner').lean();
      targetUserId = ch?.owner || null;
    } else if (!targetUserId && report.contentType === 'User') {
      targetUserId = report.contentId;
    }
    if (targetUserId && targetUserId.toString() !== adminUser._id.toString()) {
      await User.findByIdAndUpdate(targetUserId, {
        $set: {
          accountStatus: ACCOUNT_STATUS.SUSPENDED,
          statusReason: finalNotes || 'Account suspended due to policy violation report.',
          statusUpdatedAt: new Date(),
          statusUpdatedBy: adminUser._id
        }
      });
    }
  }

  // Execute chosen moderation action on target content
  if (finalAction !== 'none') {
    if (report.contentType === 'Video') {
      await moderateVideo(adminUser, report.contentId, { action: finalAction, reason: finalNotes }, req);
    } else if (report.contentType === 'Short') {
      await moderateShort(adminUser, report.contentId, { action: finalAction, reason: finalNotes }, req);
    } else if (report.contentType === 'Comment') {
      await moderateComment(
        adminUser,
        report.contentId,
        { action: finalAction, reason: finalNotes, internalNotes },
        req
      );
    }
  }

  const auditAction =
    status === REPORT_STATUS.RESOLVED
      ? AUDIT_ACTIONS.REPORT_RESOLVE
      : status === REPORT_STATUS.ESCALATED
      ? AUDIT_ACTIONS.REPORT_ESCALATE
      : AUDIT_ACTIONS.REPORT_REJECT;

  await logAudit({
    adminId: adminUser._id,
    action: auditAction,
    targetType: 'Report',
    targetId: reportId,
    reason: finalNotes,
    metadata: {
      previousStatus,
      newStatus: status,
      resolutionAction: finalAction,
      contentType: report.contentType,
      contentId: report.contentId
    },
    req
  });

  return report;
};

/**
 * Moderation Records: Query Automated & Manual Moderation Decisions
 */
const getModerationRecords = async ({ page = 1, limit = 20, source = '', actionType = '', targetType = '' }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (source) filter.source = source;
  if (actionType) filter.actionType = actionType;
  if (targetType) filter.targetType = targetType;

  const [records, total] = await Promise.all([
    ModerationRecord.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .populate('moderator', 'name username role')
      .populate('user', 'name username')
      .populate('comment', 'content moderationStatus')
      .lean(),
    ModerationRecord.countDocuments(filter)
  ]);

  return {
    records,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

/**
 * Audit Logs: Query Audit History
 */
const getAuditLogs = async ({ page = 1, limit = 20, action = '', targetType = '', adminId = null, startDate = null, endDate = null }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (action) filter.action = action;
  if (targetType) filter.targetType = targetType;
  if (adminId) filter.admin = adminId;

  if (startDate || endDate) {
    filter.createdAt = {};
    if (startDate) filter.createdAt.$gte = new Date(startDate);
    if (endDate) filter.createdAt.$lte = new Date(endDate);
  }

  const [logs, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .populate('admin', 'name username email role')
      .lean(),
    AuditLog.countDocuments(filter)
  ]);

  return {
    logs,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

/**
 * Platform Analytics: Aggregated Platform Trends
 */
const getPlatformAnalytics = async ({ period = '28d' }) => {
  let days = 28;
  if (period === '7d') days = 7;
  else if (period === '90d') days = 90;
  else if (period === '365d') days = 365;

  const now = new Date();
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  const [userGrowth, videoUploads, shortUploads, reportVolume, viewsOverTime] = await Promise.all([
    User.aggregate([
      { $match: { createdAt: { $gte: start, $lte: now } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } }
    ]),
    Video.aggregate([
      { $match: { createdAt: { $gte: start, $lte: now } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } }
    ]),
    Short.aggregate([
      { $match: { createdAt: { $gte: start, $lte: now } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } }
    ]),
    Report.aggregate([
      { $match: { createdAt: { $gte: start, $lte: now } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } }
    ]),
    AnalyticsEvent.aggregate([
      { $match: { eventType: 'view', createdAt: { $gte: start, $lte: now } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } }
    ])
  ]);

  const mapToDict = (arr) => {
    const m = new Map();
    arr.forEach((it) => m.set(it._id, it.count));
    return m;
  };

  const uMap = mapToDict(userGrowth);
  const vMap = mapToDict(videoUploads);
  const sMap = mapToDict(shortUploads);
  const rMap = mapToDict(reportVolume);
  const wMap = mapToDict(viewsOverTime);

  const timeline = [];
  const cur = new Date(start.getTime());
  while (cur <= now) {
    const dStr = cur.toISOString().split('T')[0];
    timeline.push({
      date: dStr,
      newUsers: uMap.get(dStr) || 0,
      newVideos: vMap.get(dStr) || 0,
      newShorts: sMap.get(dStr) || 0,
      reports: rMap.get(dStr) || 0,
      views: wMap.get(dStr) || 0
    });
    cur.setDate(cur.getDate() + 1);
  }

  return {
    period,
    startDate: start.toISOString().split('T')[0],
    endDate: now.toISOString().split('T')[0],
    timeline
  };
};

/**
 * Platform Settings: Get Global Configurations
 */
const getPlatformSettings = async () => {
  let settings = await PlatformSetting.findOne({ key: 'platform_config' }).lean();
  if (!settings) {
    settings = await PlatformSetting.create({ key: 'platform_config' });
  }
  return settings;
};

/**
 * Platform Settings: Update Global Configurations
 */
const updatePlatformSettings = async (adminUser, updateData, req = null) => {
  let settings = await PlatformSetting.findOne({ key: 'platform_config' });
  if (!settings) {
    settings = new PlatformSetting({ key: 'platform_config' });
  }

  const {
    maxVideoUploadSizeMb,
    maxShortDurationSeconds,
    allowedVideoFormats,
    allowedImageFormats,
    registrationEnabled,
    maintenanceMode,
    reportingEnabled,
    requireEmailVerification,
    commentEditLimitMinutes,
    commentDeleteLimitMinutes,
    profanityWordList,
    blockedDomains,
    spamAutoBlockThreshold,
    captchaSuspiciousThreshold,
    platformTimezone,
    duplicateDownloadWindowHours,
    downloadSessionExpiryMinutes,
    downloadUrlTtlSeconds,
    concurrentDownloadEnforcement,
    deviceLimitEnforcement,
    downloadsGloballyEnabled,
    requirePlanConfirmationBeforePurchase,
    invoiceBusinessDetails
  } = updateData;

  const previousSettings = settings.toObject();

  if (maxVideoUploadSizeMb !== undefined) settings.maxVideoUploadSizeMb = Number(maxVideoUploadSizeMb);
  if (maxShortDurationSeconds !== undefined) settings.maxShortDurationSeconds = Number(maxShortDurationSeconds);
  if (allowedVideoFormats !== undefined && Array.isArray(allowedVideoFormats)) settings.allowedVideoFormats = allowedVideoFormats;
  if (allowedImageFormats !== undefined && Array.isArray(allowedImageFormats)) settings.allowedImageFormats = allowedImageFormats;
  if (registrationEnabled !== undefined) settings.registrationEnabled = Boolean(registrationEnabled);
  if (maintenanceMode !== undefined) settings.maintenanceMode = Boolean(maintenanceMode);
  if (reportingEnabled !== undefined) settings.reportingEnabled = Boolean(reportingEnabled);
  if (requireEmailVerification !== undefined) settings.requireEmailVerification = Boolean(requireEmailVerification);
  if (commentEditLimitMinutes !== undefined) settings.commentEditLimitMinutes = Number(commentEditLimitMinutes);
  if (commentDeleteLimitMinutes !== undefined) settings.commentDeleteLimitMinutes = Number(commentDeleteLimitMinutes);
  if (profanityWordList !== undefined && Array.isArray(profanityWordList)) {
    settings.profanityWordList = profanityWordList.map((w) => String(w).trim()).filter(Boolean);
  }
  if (blockedDomains !== undefined && Array.isArray(blockedDomains)) {
    settings.blockedDomains = blockedDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean);
  }
  if (spamAutoBlockThreshold !== undefined) settings.spamAutoBlockThreshold = Number(spamAutoBlockThreshold);
  if (captchaSuspiciousThreshold !== undefined) settings.captchaSuspiciousThreshold = Number(captchaSuspiciousThreshold);
  if (platformTimezone !== undefined) settings.platformTimezone = String(platformTimezone).trim() || 'UTC';
  if (duplicateDownloadWindowHours !== undefined) settings.duplicateDownloadWindowHours = Number(duplicateDownloadWindowHours);
  if (downloadSessionExpiryMinutes !== undefined) settings.downloadSessionExpiryMinutes = Number(downloadSessionExpiryMinutes);
  if (downloadUrlTtlSeconds !== undefined) settings.downloadUrlTtlSeconds = Number(downloadUrlTtlSeconds);
  if (concurrentDownloadEnforcement !== undefined) settings.concurrentDownloadEnforcement = Boolean(concurrentDownloadEnforcement);
  if (deviceLimitEnforcement !== undefined) settings.deviceLimitEnforcement = Boolean(deviceLimitEnforcement);
  if (downloadsGloballyEnabled !== undefined) settings.downloadsGloballyEnabled = Boolean(downloadsGloballyEnabled);
  if (requirePlanConfirmationBeforePurchase !== undefined) {
    settings.requirePlanConfirmationBeforePurchase = Boolean(requirePlanConfirmationBeforePurchase);
  }
  if (invoiceBusinessDetails && typeof invoiceBusinessDetails === 'object') {
    settings.invoiceBusinessDetails = {
      ...(settings.invoiceBusinessDetails?.toObject?.() || settings.invoiceBusinessDetails || {}),
      ...invoiceBusinessDetails
    };
  }

  settings.updatedBy = adminUser._id;
  await settings.save();

  await logAudit({
    adminId: adminUser._id,
    action: AUDIT_ACTIONS.SETTINGS_UPDATE,
    targetType: 'PlatformSetting',
    targetId: 'platform_config',
    reason: 'Platform settings updated',
    metadata: { previous: previousSettings, updated: settings.toObject() },
    req
  });

  return settings;
};

/**
 * Announcements Management
 */
const getAnnouncements = async ({ page = 1, limit = 20, activeOnly = false }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (activeOnly) {
    filter.isActive = true;
    filter.$or = [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }];
  }

  const [announcements, total] = await Promise.all([
    Announcement.find(filter)
      .sort({ priority: -1, createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .populate('createdBy', 'name username')
      .lean(),
    Announcement.countDocuments(filter)
  ]);

  return {
    announcements,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

const createAnnouncement = async (adminUser, data, req = null) => {
  const { title, message, type = 'info', priority = 0, targetAudience = 'all', expiresAt = null } = data;

  const announcement = await Announcement.create({
    title: title.trim(),
    message: message.trim(),
    type,
    priority: Number(priority) || 0,
    targetAudience,
    expiresAt: expiresAt ? new Date(expiresAt) : null,
    createdBy: adminUser._id
  });

  await logAudit({
    adminId: adminUser._id,
    action: AUDIT_ACTIONS.ANNOUNCEMENT_CREATE,
    targetType: 'Announcement',
    targetId: announcement._id,
    reason: `Created announcement: ${title}`,
    req
  });

  return announcement;
};

const updateAnnouncement = async (adminUser, id, data, req = null) => {
  const announcement = await Announcement.findById(id);
  if (!announcement) {
    throw new ApiError(404, 'Announcement not found.');
  }

  const { title, message, type, isActive, priority, targetAudience, expiresAt } = data;
  if (title !== undefined) announcement.title = title.trim();
  if (message !== undefined) announcement.message = message.trim();
  if (type !== undefined) announcement.type = type;
  if (isActive !== undefined) announcement.isActive = Boolean(isActive);
  if (priority !== undefined) announcement.priority = Number(priority);
  if (targetAudience !== undefined) announcement.targetAudience = targetAudience;
  if (expiresAt !== undefined) announcement.expiresAt = expiresAt ? new Date(expiresAt) : null;

  await announcement.save();

  await logAudit({
    adminId: adminUser._id,
    action: AUDIT_ACTIONS.ANNOUNCEMENT_UPDATE,
    targetType: 'Announcement',
    targetId: announcement._id,
    reason: `Updated announcement: ${announcement.title}`,
    req
  });

  return announcement;
};

const deleteAnnouncement = async (adminUser, id, req = null) => {
  const announcement = await Announcement.findByIdAndDelete(id);
  if (!announcement) {
    throw new ApiError(404, 'Announcement not found.');
  }

  await logAudit({
    adminId: adminUser._id,
    action: AUDIT_ACTIONS.ANNOUNCEMENT_DELETE,
    targetType: 'Announcement',
    targetId: id,
    reason: `Deleted announcement: ${announcement.title}`,
    req
  });

  return { success: true, message: 'Announcement deleted.' };
};

const getActiveAnnouncement = async () => {
  const now = new Date();
  const announcement = await Announcement.findOne({
    isActive: true,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }]
  })
    .sort({ priority: -1, createdAt: -1 })
    .lean();

  return announcement;
};

/**
 * Admin Download & Subscription Management
 */
const getAdminDownloadsOverview = async () => {
  const [
    plans,
    totalDownloads,
    completedDownloads,
    failedDownloads,
    activeSessionsCount,
    membershipBreakdown,
    revenueAgg,
    suspiciousRecords,
    topDownloadedVideos,
    settings
  ] = await Promise.all([
    listMembershipPlans({ includeInactive: true }),
    DownloadHistory.countDocuments(),
    DownloadHistory.countDocuments({ status: 'completed' }),
    DownloadHistory.countDocuments({ status: { $in: ['failed', 'interrupted', 'expired'] } }),
    DownloadSession.countDocuments({
      status: { $in: ['pending', 'authorized', 'in_progress'] },
      expiresAt: { $gt: new Date() }
    }),
    UserMembership.aggregate([
      { $group: { _id: '$tier', count: { $sum: 1 } } }
    ]),
    PaymentTransaction.aggregate([
      { $match: { status: 'captured' } },
      { $group: { _id: '$planTier', revenuePaise: { $sum: '$amountInPaise' }, count: { $sum: 1 } } }
    ]),
    ModerationRecord.find({ actionType: 'suspicious_download_activity' })
      .sort({ createdAt: -1 })
      .limit(15)
      .populate('user', 'name username email')
      .lean(),
    DownloadHistory.aggregate([
      { $match: { status: 'completed' } },
      { $group: { _id: '$video', title: { $first: '$videoTitleSnapshot' }, count: { $sum: 1 }, bytes: { $sum: '$downloadedBytes' } } },
      { $sort: { count: -1 } },
      { $limit: 10 }
    ]),
    PlatformSetting.findOne({ key: 'platform_config' }).lean()
  ]);

  return {
    plans,
    policy: settings || {},
    stats: {
      totalDownloads,
      completedDownloads,
      failedDownloads,
      activeSessionsCount
    },
    membershipBreakdown,
    revenueBreakdown: revenueAgg,
    suspiciousActivity: suspiciousRecords,
    topDownloadedVideos
  };
};

const getAdminDownloadLogs = async ({ page = 1, limit = 25, status = 'all', tier = 'all', search = '', userId = '' }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (status && status !== 'all') filter.status = status;
  if (tier && tier !== 'all') filter.membershipTier = tier;
  if (userId && mongoose.isValidObjectId(userId)) filter.user = userId;
  if (search && search.trim()) {
    const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [
      { videoTitleSnapshot: regex },
      { channelNameSnapshot: regex },
      { ipAddress: regex },
      { deviceName: regex }
    ];
  }

  const [logs, total] = await Promise.all([
    DownloadHistory.find(filter)
      .populate('user', 'name username email accountStatus')
      .populate('video', 'title visibility allowDownload moderationStatus')
      .sort({ downloadedAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
    DownloadHistory.countDocuments(filter)
  ]);

  return {
    logs,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

const revokeDownloadSession = async (adminUser, sessionId, reason = 'Revoked by administrator', req = null) => {
  const session = await DownloadSession.findById(sessionId);
  if (!session) {
    throw new ApiError(404, 'Download session not found.');
  }

  session.status = 'cancelled';
  session.failureReason = reason;
  await session.save();

  await DownloadHistory.updateOne(
    { session: session._id },
    { $set: { status: 'cancelled', failureReason: reason } }
  );

  if (session.downloadedBytes === 0 && session.quotaCharged && !session.quotaRolledBack) {
    await rollbackQuota({
      sessionId: session._id,
      userId: session.user,
      dailyPeriodKey: session.dailyPeriodKey,
      monthlyPeriodKey: session.monthlyPeriodKey
    });
  }

  await logAudit({
    adminId: adminUser._id,
    action: AUDIT_ACTIONS.DOWNLOAD_SESSION_REVOKE,
    targetType: 'DownloadSession',
    targetId: session._id,
    reason,
    req
  });

  return session.toObject();
};

const getAdminPaymentTransactions = async ({ page = 1, limit = 25, status = 'all', tier = 'all' }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (status && status !== 'all') filter.status = status;
  if (tier && tier !== 'all') filter.planTier = tier;

  const [transactions, total] = await Promise.all([
    PaymentTransaction.find(filter)
      .populate('user', 'name username email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
    PaymentTransaction.countDocuments(filter)
  ]);

  return {
    transactions,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

const updateAdminMembershipPlan = async (adminUser, tier, updates, req = null) => {
  const previous = await MembershipPlan.findOne({ tier: String(tier).toLowerCase() }).lean();
  const updated = await adminUpdateMembershipPlan({
    tier,
    updates,
    adminId: adminUser._id
  });

  await logAudit({
    adminId: adminUser._id,
    action: AUDIT_ACTIONS.PLAN_CONFIG_UPDATE,
    targetType: 'MembershipPlan',
    targetId: updated._id,
    reason: `Updated membership plan configuration for tier '${updated.tier}'`,
    metadata: { previous, updated },
    req
  });

  return updated;
};

const overrideAdminUserMembership = async (adminUser, userId, { tier, durationDays, status, reason = '' }, req = null) => {
  const updated = await adminAssignUserMembership({ userId, tier, durationDays, status });

  await logAudit({
    adminId: adminUser._id,
    action: AUDIT_ACTIONS.MEMBERSHIP_ADMIN_UPDATE,
    targetType: 'UserMembership',
    targetId: updated._id,
    reason: reason || `Admin assigned '${updated.tier}' membership`,
    metadata: { userId, tier: updated.tier, durationDays, status: updated.status },
    req
  });

  return updated;
};

/**
 * Admin Comprehensive Subscription Management Overview, Directories, Invoices & Lifecycle Logs
 */
const getAdminSubscriptionsOverview = async () => {
  const [
    totalUsers,
    plans,
    tierCountsAgg,
    statusCountsAgg,
    monthlyRevenueAgg,
    failedPaymentsCount,
    upgradesCount,
    downgradesCount,
    recentFailedPayments,
    cancellationRequestsCount,
    settings
  ] = await Promise.all([
    User.countDocuments(),
    listMembershipPlans({ includeInactive: true }),
    UserMembership.aggregate([{ $group: { _id: '$tier', count: { $sum: 1 } } }]),
    UserMembership.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    PaymentTransaction.aggregate([
      {
        $match: {
          status: 'captured',
          capturedAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) }
        }
      },
      { $group: { _id: null, totalPaise: { $sum: '$amountInPaise' }, count: { $sum: 1 } } }
    ]),
    PaymentTransaction.countDocuments({ status: 'failed' }),
    SubscriptionLifecycleLog.countDocuments({ eventType: 'upgraded' }),
    SubscriptionLifecycleLog.countDocuments({
      eventType: { $in: ['downgraded', 'downgrade_scheduled', 'auto_downgraded_free'] }
    }),
    PaymentTransaction.find({ status: 'failed' })
      .sort({ createdAt: -1 })
      .limit(10)
      .populate('user', 'name username email')
      .lean(),
    UserMembership.countDocuments({ cancelAtPeriodEnd: true }),
    PlatformSetting.findOne({ key: 'platform_config' }).lean()
  ]);

  const tierCounts = { free: 0, bronze: 0, silver: 0, gold: 0 };
  for (const row of tierCountsAgg) {
    if (row._id && tierCounts[row._id] !== undefined) tierCounts[row._id] = row.count;
  }

  const assignedMemberships = Object.values(tierCounts).reduce((a, b) => a + b, 0);
  if (totalUsers > assignedMemberships) {
    tierCounts.free += totalUsers - assignedMemberships;
  }

  const statusCounts = { active: 0, expired: 0, cancelled: 0, past_due: 0 };
  for (const row of statusCountsAgg) {
    if (row._id) statusCounts[row._id] = row.count;
  }

  return {
    plans,
    policy: settings || {},
    metrics: {
      totalUsers,
      tierCounts,
      statusCounts,
      monthlyRevenuePaise: monthlyRevenueAgg[0]?.totalPaise || 0,
      capturedLast30DaysCount: monthlyRevenueAgg[0]?.count || 0,
      failedPaymentsCount,
      upgradesCount,
      downgradesCount,
      cancellationRequestsCount
    },
    recentFailedPayments
  };
};

const getAdminSubscriptionsList = async ({ page = 1, limit = 25, tier = 'all', status = 'all', search = '' }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (tier && tier !== 'all') filter.tier = tier;
  if (status && status !== 'all') filter.status = status;

  if (search && search.trim()) {
    const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const matchedUsers = await User.find({
      $or: [{ name: regex }, { username: regex }, { email: regex }]
    })
      .select('_id')
      .lean();
    filter.user = { $in: matchedUsers.map((u) => u._id) };
  }

  const [subscriptions, total] = await Promise.all([
    UserMembership.find(filter)
      .populate('user', 'name username email accountStatus')
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
    UserMembership.countDocuments(filter)
  ]);

  return {
    subscriptions,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

const getAdminSubscriptionLifecycleLogs = async ({ page = 1, limit = 30, eventType = 'all' }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 30));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (eventType && eventType !== 'all') filter.eventType = eventType;

  const [logs, total] = await Promise.all([
    SubscriptionLifecycleLog.find(filter)
      .populate('user', 'name username email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
    SubscriptionLifecycleLog.countDocuments(filter)
  ]);

  return {
    logs,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

const getAdminInvoices = async ({ page = 1, limit = 25, status = 'all' }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (status && status !== 'all') filter.status = status;

  const [invoices, total] = await Promise.all([
    Invoice.find(filter)
      .populate('user', 'name username email')
      .sort({ issuedAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
    Invoice.countDocuments(filter)
  ]);

  return {
    invoices,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(total / parsedLimit) || 1
    }
  };
};

const getAdminEmailJobs = async ({ page = 1, limit = 25 }) => {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
  const skip = (parsedPage - 1) * parsedLimit;

  const [jobs, total] = await Promise.all([
    EmailJob.find().sort({ createdAt: -1 }).skip(skip).limit(parsedLimit).lean(),
    EmailJob.countDocuments()
  ]);

  return {
    jobs,
    pagination: { total, page: parsedPage, limit: parsedLimit, totalPages: Math.ceil(total / parsedLimit) || 1 }
  };
};

module.exports = {
  getDashboardStats,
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
  createReport,
  appendToExistingReport,
  getReports,
  getReportById,
  resolveReport,
  getModerationRecords,
  getAuditLogs,
  getPlatformAnalytics,
  getPlatformSettings,
  updatePlatformSettings,
  getAnnouncements,
  createAnnouncement,
  updateAnnouncement,
  deleteAnnouncement,
  getActiveAnnouncement,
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
};
