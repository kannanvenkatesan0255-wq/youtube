/**
 * Comment Controller
 * VidTube Platform Architecture - Advanced Multilingual Commenting, Anti-Spam & Moderation
 */
const mongoose = require('mongoose');
const Comment = require('../models/Comment');
const Video = require('../models/Video');
const Short = require('../models/Short');
const Channel = require('../models/Channel');
const User = require('../models/User');
const Like = require('../models/Like');
const CommentEditHistory = require('../models/CommentEditHistory');
const ModerationRecord = require('../models/ModerationRecord');
const PlatformSetting = require('../models/PlatformSetting');
const { ApiError } = require('../utils/apiError');
const { ApiResponse } = require('../utils/apiResponse');
const {
  NOTIFICATION_TYPES,
  USER_ROLES,
  COMMENT_CONFIG
} = require('../constants/appConstants');
const { config } = require('../config/env');
const { createNotification } = require('../services/notification.service');
const { emitToContent } = require('../services/socket.service');
const { recordEvent } = require('../services/analytics.service');
const { detectLanguage, detectLanguageDetailed, getSupportedLanguages } = require('../services/language.service');
const { translateText, invalidateTranslationCacheForText } = require('../services/translation.service');
const { evaluateCommentSafety, logAutomatedSafetyEvent } = require('../services/contentSafety.service');
const { getCaptchaStatus, recordSuspiciousAttempt, verifyCaptchaToken } = require('../services/captcha.service');
const { processCommentMentions } = require('../services/mention.service');
const { logger } = require('../utils/logger');

/**
 * Fetch configured edit/delete windows (minutes) from PlatformSetting or env config
 */
const getCommentTimeLimits = async () => {
  const settings = await PlatformSetting.findOne({ key: 'platform_config' })
    .select('commentEditLimitMinutes commentDeleteLimitMinutes')
    .lean()
    .catch(() => null);

  return {
    editLimitMinutes:
      settings?.commentEditLimitMinutes ||
      config.comments.editLimitMinutes ||
      COMMENT_CONFIG.DEFAULT_EDIT_WINDOW_MINUTES,
    deleteLimitMinutes:
      settings?.commentDeleteLimitMinutes ||
      config.comments.deleteLimitMinutes ||
      COMMENT_CONFIG.DEFAULT_DELETE_WINDOW_MINUTES
  };
};

/**
 * Sanitize comment object before returning publicly:
 * - Protects private user location unless showLocationPublicly === true
 * - Masks soft-deleted or moderator-removed comments safely while preserving thread structure
 * - Computes time-limited edit/delete permissions
 */
const sanitizeCommentForOutput = (c, currentUser = null, limits = null) => {
  const editMins = limits?.editLimitMinutes || COMMENT_CONFIG.DEFAULT_EDIT_WINDOW_MINUTES;
  const deleteMins = limits?.deleteLimitMinutes || COMMENT_CONFIG.DEFAULT_DELETE_WINDOW_MINUTES;
  const createdMs = new Date(c.createdAt).getTime();
  const ageMs = Date.now() - createdMs;

  const isPrivileged =
    currentUser &&
    [USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN, USER_ROLES.MODERATOR].includes(currentUser.role);

  const authorDoc = c.user && typeof c.user === 'object' ? c.user : null;
  const authorId = authorDoc?._id || c.user;
  const isAuthor = Boolean(currentUser && authorId && String(authorId) === String(currentUser._id));

  // Privacy-safe user projection: never expose email, password, or non-public location
  let safeUser = null;
  if (authorDoc) {
    const publicLoc =
      authorDoc.showLocationPublicly === true && authorDoc.publicLocation
        ? authorDoc.publicLocation
        : null;

    safeUser = {
      _id: authorDoc._id,
      name:
        authorDoc.accountStatus === 'suspended' || authorDoc.accountStatus === 'banned'
          ? `${authorDoc.name || authorDoc.username} (Unavailable)`
          : authorDoc.name,
      username: authorDoc.username,
      avatar: authorDoc.avatar || '',
      accountStatus: authorDoc.accountStatus || 'active',
      publicLocation: publicLoc
    };
  }

  let displayContent = c.content;
  const isDeleted = Boolean(c.isDeleted);
  const isRemovedByModerator = c.moderationStatus === 'removed';

  if (isDeleted) {
    displayContent = 'This comment has been deleted.';
  } else if (isRemovedByModerator) {
    displayContent = '[This comment was removed by a moderator.]';
  }

  const editWindowExpiresAt = new Date(createdMs + editMins * 60 * 1000).toISOString();
  const deleteWindowExpiresAt = new Date(createdMs + deleteMins * 60 * 1000).toISOString();

  const canEdit =
    !isDeleted &&
    !isRemovedByModerator &&
    ((isAuthor && ageMs <= editMins * 60 * 1000) || isPrivileged);

  const canDelete =
    !isDeleted &&
    ((isAuthor && ageMs <= deleteMins * 60 * 1000) || isPrivileged);

  const langMeta =
    !isDeleted && !isRemovedByModerator
      ? detectLanguageDetailed(displayContent)
      : { hasTranslatableText: false, isMixed: false, isUncertain: false, isThanglish: false };

  // Build sanitized response keeping all expected legacy fields
  return {
    _id: c._id,
    content: displayContent,
    text: displayContent,
    originalContent: isDeleted || isRemovedByModerator ? undefined : displayContent,
    detectedLanguage: c.detectedLanguage || 'en',
    hasTranslatableText: langMeta.hasTranslatableText,
    isMixedLanguage: langMeta.isMixed,
    isUncertainLanguage: langMeta.isUncertain,
    isThanglish: langMeta.isThanglish,
    contentType: c.contentType,
    contentId: c.contentId,
    video: c.video,
    short: c.short,
    user: isDeleted ? null : safeUser || c.user,
    channel: isDeleted ? null : c.channel || null,
    parentComment: c.parentComment || null,
    repliesCount: c.repliesCount || 0,
    likesCount: c.likesCount || 0,
    dislikesCount: c.dislikesCount || 0,
    isEdited: isDeleted || isRemovedByModerator ? false : Boolean(c.isEdited),
    editedAt: c.editedAt || null,
    version: c.version || 1,
    isDeleted,
    deletedAt: c.deletedAt || null,
    isRemovedByModerator,
    isPinned: Boolean(c.isPinned),
    moderationStatus: c.moderationStatus || 'clean',
    // Never expose internal moderationReason to ordinary viewers for deleted/removed notes unless admin
    moderationReason: isPrivileged ? c.moderationReason || '' : undefined,
    mentions: isDeleted || isRemovedByModerator ? [] : c.mentions || [],
    userReaction: c.userReaction || null,
    canEdit,
    canDelete,
    editWindowExpiresAt,
    deleteWindowExpiresAt,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt
  };
};

/**
 * Helper to fetch target Video or Short and verify visibility
 */
const getTargetContent = async (contentType, contentId, user) => {
  const Model = contentType === 'Short' ? Short : Video;
  const doc = await Model.findById(contentId);

  if (!doc) {
    throw new ApiError(404, `${contentType} not found.`);
  }

  if (doc.visibility === 'private') {
    const isOwner =
      user &&
      (doc.owner.equals(user._id) ||
        [USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN].includes(user.role));
    if (!isOwner) {
      throw new ApiError(403, `Cannot view or comment on private ${contentType}.`);
    }
  }

  return { Model, doc };
};

/**
 * Shared comment reaction hydration
 */
const attachUserReactions = async (comments, user) => {
  if (!user || !comments.length) return;
  const commentIds = comments.map((c) => c._id);
  const userLikes = await Like.find({
    user: user._id,
    $or: [{ comment: { $in: commentIds } }, { contentId: { $in: commentIds }, contentType: 'Comment' }]
  }).lean();

  const reactionMap = new Map();
  userLikes.forEach((l) => {
    const id = (l.comment || l.contentId).toString();
    reactionMap.set(id, l.type);
  });

  comments.forEach((c) => {
    c.userReaction = reactionMap.get(c._id.toString()) || null;
  });
};

/**
 * Check posting eligibility (user commenting restriction & CAPTCHA gate)
 */
const enforceCommentingEligibility = async (req) => {
  const user = req.user;

  if (user.commentRestrictedUntil && new Date(user.commentRestrictedUntil) > new Date()) {
    const untilIso = new Date(user.commentRestrictedUntil).toISOString();
    throw new ApiError(
      403,
      `Your commenting privileges are temporarily restricted until ${new Date(
        user.commentRestrictedUntil
      ).toLocaleString()}.${user.commentRestrictionReason ? ` Reason: ${user.commentRestrictionReason}` : ''}`,
      [],
      'COMMENTING_RESTRICTED',
      { restrictedUntil: untilIso, reason: user.commentRestrictionReason || '' }
    );
  }

  // Enforce CAPTCHA challenge if suspicious attempts crossed threshold
  const captchaState = await getCaptchaStatus(user._id, req.ip);
  if (captchaState.required) {
    const captchaToken = req.body.captchaToken;
    if (!captchaToken) {
      throw new ApiError(
        403,
        'Security verification (CAPTCHA) is required due to repeated suspicious commenting activity.',
        [],
        'CAPTCHA_REQUIRED',
        { captchaRequired: true, ...captchaState }
      );
    }

    await verifyCaptchaToken({
      token: captchaToken,
      ip: req.ip,
      userId: user._id
    });
  }
};

/**
 * @route   GET /api/comments/languages
 * @desc    Return supported languages & public translation/CAPTCHA capabilities
 * @access  Public
 */
const getLanguagesConfig = async (req, res, next) => {
  try {
    const captchaState = req.user
      ? await getCaptchaStatus(req.user._id, req.ip)
      : await getCaptchaStatus(null, req.ip);

    return res.status(200).json(
      ApiResponse.success({
        languages: getSupportedLanguages(),
        defaultLanguage: config.translation.defaultLanguage,
        translation: {
          provider: config.translation.provider,
          configured:
            config.translation.provider === 'mymemory' ||
            Boolean(config.translation.apiKey) ||
            Boolean(config.translation.libreTranslateUrl)
        },
        captcha: {
          provider: config.captcha.provider,
          siteKey: config.captcha.siteKey || '',
          configured: config.captcha.isConfigured,
          required: captchaState.required
        }
      })
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/comments/mentions/search
 * @desc    Search active registered users for @username mention autocomplete
 * @access  Private (Authenticated users)
 */
const searchMentionUsers = async (req, res, next) => {
  try {
    const q = (req.query.q || '').trim().replace(/^@/, '');
    const limit = Math.min(10, Math.max(1, parseInt(req.query.limit, 10) || 6));

    const filter = {
      accountStatus: 'active'
    };

    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { username: new RegExp(`^${escaped}`, 'i') },
        { name: new RegExp(escaped, 'i') }
      ];
    }

    const users = await User.find(filter)
      .sort({ username: 1 })
      .limit(limit)
      .select('_id name username avatar isVerified')
      .lean();

    return res.status(200).json(
      ApiResponse.success({ users }, 'Mention candidates retrieved.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/comments/captcha/verify
 * @desc    Standalone endpoint to verify a CAPTCHA token and clear challenge state
 * @access  Private
 */
const verifyCommentCaptcha = async (req, res, next) => {
  try {
    const result = await verifyCaptchaToken({
      token: req.body?.captchaToken || req.body?.token,
      ip: req.ip,
      userId: req.user?._id
    });

    return res.status(200).json(ApiResponse.success(result, 'CAPTCHA verified successfully.'));
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/comments/:contentType/:contentId
 * @desc    Get top-level comments for a Video or Short with sorting & pagination
 * @access  Public / Optional Auth
 */
const getComments = async (req, res, next) => {
  try {
    const { contentId } = req.params;
    const contentType = req.normalizedContentType; // 'Video' or 'Short'
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;
    const rawSort = (req.query.sort || req.query.sortBy || 'most_relevant').toLowerCase();

    await getTargetContent(contentType, contentId, req.user);

    const objectContentId = new mongoose.Types.ObjectId(contentId);

    // Public listing rule:
    // - Exclude deleted comments with 0 replies
    // - Exclude moderator-removed comments with 0 replies
    // - Keep deleted/removed parent comments ONLY if repliesCount > 0 so conversation thread stays intact
    const matchFilter = {
      $and: [
        {
          $or: [
            { contentId: objectContentId, contentType, parentComment: null },
            { [contentType.toLowerCase()]: objectContentId, parentComment: null }
          ]
        },
        {
          $or: [{ isDeleted: { $ne: true } }, { repliesCount: { $gt: 0 } }]
        },
        {
          $or: [{ moderationStatus: { $ne: 'removed' } }, { repliesCount: { $gt: 0 } }]
        }
      ]
    };

    const limits = await getCommentTimeLimits();
    let comments = [];
    let totalTopLevel = 0;

    if (rawSort === 'most_relevant') {
      // Transparent relevance formula (never uses dislikes alone; balances likes, replies, recency & substance)
      const nowMs = Date.now();
      const [aggResult, countResult] = await Promise.all([
        Comment.aggregate([
          { $match: matchFilter },
          {
            $addFields: {
              __ageHours: {
                $divide: [{ $subtract: [new Date(nowMs), '$createdAt'] }, 3600000]
              },
              __lenBonus: {
                $cond: [{ $gte: [{ $strLenCP: { $ifNull: ['$content', ''] } }, 30] }, 1.5, 0]
              },
              __tombstonePenalty: {
                $cond: [
                  {
                    $or: [
                      { $eq: ['$isDeleted', true] },
                      { $eq: ['$moderationStatus', 'removed'] }
                    ]
                  },
                  -1000,
                  0
                ]
              }
            }
          },
          {
            $addFields: {
              relevanceScore: {
                $add: [
                  { $multiply: [{ $ifNull: ['$likesCount', 0] }, 3] },
                  { $multiply: [{ $ifNull: ['$repliesCount', 0] }, 5] },
                  { $divide: [10, { $add: [1, { $divide: [{ $max: [0, '$__ageHours'] }, 24] }] }] },
                  '$__lenBonus',
                  '$__tombstonePenalty'
                ]
              }
            }
          },
          { $sort: { isPinned: -1, relevanceScore: -1, createdAt: -1, _id: -1 } },
          { $skip: skip },
          { $limit: limit }
        ]),
        Comment.countDocuments(matchFilter)
      ]);

      comments = await Comment.populate(aggResult, [
        { path: 'user', select: 'name username avatar publicLocation showLocationPublicly accountStatus' },
        { path: 'channel', select: 'name handle avatar isVerified' }
      ]);
      totalTopLevel = countResult;
    } else {
      let sortOrder;
      if (rawSort === 'newest') {
        sortOrder = { isPinned: -1, createdAt: -1, _id: -1 };
      } else if (rawSort === 'oldest') {
        sortOrder = { isPinned: -1, createdAt: 1, _id: 1 };
      } else {
        // 'most_liked' | 'top'
        sortOrder = { isPinned: -1, likesCount: -1, createdAt: -1, _id: -1 };
      }

      const [docs, totalCount] = await Promise.all([
        Comment.find(matchFilter)
          .sort(sortOrder)
          .skip(skip)
          .limit(limit)
          .populate('user', 'name username avatar publicLocation showLocationPublicly accountStatus')
          .populate('channel', 'name handle avatar isVerified')
          .lean(),
        Comment.countDocuments(matchFilter)
      ]);

      comments = docs;
      totalTopLevel = totalCount;
    }

    await attachUserReactions(comments, req.user);

    const sanitizedComments = comments.map((c) => sanitizeCommentForOutput(c, req.user, limits));

    return res.status(200).json(
      ApiResponse.success(
        {
          comments: sanitizedComments,
          sort: rawSort,
          pagination: {
            page,
            limit,
            total: totalTopLevel,
            pages: Math.ceil(totalTopLevel / limit) || 1
          }
        },
        'Comments retrieved successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/comments/:contentType/:contentId
 * @desc    Create top-level comment on Video or Short (with safety, language, CAPTCHA & mention processing)
 * @access  Private
 */
const createComment = async (req, res, next) => {
  try {
    const { contentId } = req.params;
    const contentType = req.normalizedContentType;
    const { text } = req.body;
    const userId = req.user._id;

    const { Model, doc } = await getTargetContent(contentType, contentId, req.user);

    // 1. Check temporary commenting restriction & CAPTCHA requirement
    await enforceCommentingEligibility(req);

    // 2. Run automated profanity, spam, duplicate & malicious link checks
    const safety = await evaluateCommentSafety({ text, userId, contentId });
    if (!safety.allowed) {
      const challengeInfo = await recordSuspiciousAttempt({
        userId,
        ip: req.ip,
        reason: safety.reason
      });

      await logAutomatedSafetyEvent({
        targetType: 'Comment',
        userId,
        actionType: 'auto_blocked',
        reason: safety.reason,
        metadata: {
          contentType,
          contentId,
          flags: safety.flags,
          spamScore: safety.spamScore
        }
      });

      return next(
        new ApiError(
          challengeInfo.captchaRequired ? 403 : 400,
          challengeInfo.captchaRequired
            ? `${safety.reason} Please complete CAPTCHA verification to continue.`
            : safety.reason,
          safety.flags,
          challengeInfo.captchaRequired ? 'CAPTCHA_REQUIRED' : 'SAFETY_BLOCKED',
          {
            flags: safety.flags,
            captchaRequired: challengeInfo.captchaRequired,
            provider: config.captcha.provider,
            siteKey: config.captcha.siteKey || '',
            configured: config.captcha.isConfigured
          }
        )
      );
    }

    // 3. Detect original language
    const detectedLanguage = detectLanguage(text);
    const userChannel = await Channel.findOne({ owner: userId }).select('_id');

    const moderationStatus = safety.action === 'flag' ? 'flagged' : 'clean';

    const comment = await Comment.create({
      content: text,
      originalContent: text,
      detectedLanguage,
      user: userId,
      channel: userChannel ? userChannel._id : null,
      contentType,
      contentId,
      [contentType.toLowerCase()]: contentId,
      parentComment: null,
      repliesCount: 0,
      likesCount: 0,
      dislikesCount: 0,
      isEdited: false,
      version: 1,
      moderationStatus,
      moderationFlags: safety.flags,
      spamScore: safety.spamScore,
      moderationReason: safety.reason
    });

    if (moderationStatus === 'flagged') {
      await logAutomatedSafetyEvent({
        targetType: 'Comment',
        targetId: comment._id,
        commentId: comment._id,
        userId,
        actionType: 'auto_flagged',
        previousStatus: 'clean',
        newStatus: 'flagged',
        reason: safety.reason,
        metadata: { flags: safety.flags, spamScore: safety.spamScore }
      });
    }

    // 4. Process & store verified @mentions + dispatch mention notifications
    const verifiedMentions = await processCommentMentions({
      commentId: comment._id,
      text,
      actorUser: req.user,
      actorChannelId: userChannel?._id || null,
      contentType,
      contentId
    });

    if (verifiedMentions.length > 0) {
      comment.mentions = verifiedMentions;
      await comment.save();
    }

    // 5. Increment commentsCount on target content atomically & record analytics
    await Model.findByIdAndUpdate(contentId, { $inc: { commentsCount: 1 } });

    if (doc.channel) {
      recordEvent({
        channelId: doc.channel,
        contentType,
        contentId,
        eventType: 'comment',
        value: 1,
        viewer: userId
      });
    }

    const populated = await Comment.findById(comment._id)
      .populate('user', 'name username avatar publicLocation showLocationPublicly accountStatus')
      .populate('channel', 'name handle avatar isVerified')
      .lean();

    const limits = await getCommentTimeLimits();
    const safeComment = sanitizeCommentForOutput(populated, req.user, limits);

    // Notify content owner if not self
    createNotification({
      recipient: doc.owner,
      sender: userId,
      channel: userChannel ? userChannel._id : null,
      type: NOTIFICATION_TYPES.NEW_COMMENT,
      contentType,
      contentId,
      video: contentType === 'Video' ? contentId : null,
      short: contentType === 'Short' ? contentId : null,
      comment: comment._id,
      message: `${req.user.name || req.user.username} commented on your ${contentType.toLowerCase()}: "${text.slice(0, 50)}${text.length > 50 ? '...' : ''}"`,
      link: contentType === 'Short' ? `/shorts/${contentId}?commentId=${comment._id}` : `/watch/${contentId}?commentId=${comment._id}`
    });

    // Broadcast live comment via Socket.IO
    emitToContent(`${contentType}:${contentId}`, 'new_comment', safeComment);

    logger.info(`Comment created [${comment._id}] (${detectedLanguage}) on ${contentType} [${contentId}] by ${req.user.username}`);

    const payload = { comment: safeComment, ...safeComment };
    return res.status(201).json(ApiResponse.created(payload, 'Comment posted successfully.'));
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/comments/:commentId/replies
 * @desc    Reply to an eligible comment (1-level nesting max)
 * @access  Private
 */
const replyToComment = async (req, res, next) => {
  try {
    const { commentId } = req.params;
    const { text } = req.body;
    const userId = req.user._id;

    const parent = await Comment.findById(commentId);
    if (!parent) {
      return next(new ApiError(404, 'Parent comment not found.'));
    }

    // Collapse to 1-level depth: if parent is a reply, validate root parent too
    const rootParentId = parent.parentComment ? parent.parentComment : parent._id;
    const rootParent = parent.parentComment ? await Comment.findById(rootParentId) : parent;

    if (
      !rootParent ||
      rootParent.isDeleted ||
      parent.isDeleted ||
      rootParent.moderationStatus === 'removed' ||
      parent.moderationStatus === 'removed' ||
      rootParent.moderationStatus === 'restricted'
    ) {
      return next(
        new ApiError(400, 'Replies cannot be added to a deleted or removed comment.')
      );
    }

    const contentType = parent.contentType || 'Video';
    const contentId = parent.contentId || parent.video || parent.short;
    const TargetModel = contentType === 'Short' ? Short : Video;

    await getTargetContent(contentType, contentId, req.user);

    // 1. Check eligibility & CAPTCHA
    await enforceCommentingEligibility(req);

    // 2. Safety & duplicate checks
    const safety = await evaluateCommentSafety({ text, userId, contentId });
    if (!safety.allowed) {
      const challengeInfo = await recordSuspiciousAttempt({
        userId,
        ip: req.ip,
        reason: safety.reason
      });

      await logAutomatedSafetyEvent({
        targetType: 'Comment',
        userId,
        actionType: 'auto_blocked_reply',
        reason: safety.reason,
        metadata: { parentCommentId: rootParentId, flags: safety.flags }
      });

      return next(
        new ApiError(
          challengeInfo.captchaRequired ? 403 : 400,
          challengeInfo.captchaRequired
            ? `${safety.reason} Please complete CAPTCHA verification to continue.`
            : safety.reason,
          safety.flags,
          challengeInfo.captchaRequired ? 'CAPTCHA_REQUIRED' : 'SAFETY_BLOCKED',
          {
            flags: safety.flags,
            captchaRequired: challengeInfo.captchaRequired,
            provider: config.captcha.provider,
            siteKey: config.captcha.siteKey || '',
            configured: config.captcha.isConfigured
          }
        )
      );
    }

    const detectedLanguage = detectLanguage(text);
    const userChannel = await Channel.findOne({ owner: userId }).select('_id');
    const moderationStatus = safety.action === 'flag' ? 'flagged' : 'clean';

    const reply = await Comment.create({
      content: text,
      originalContent: text,
      detectedLanguage,
      user: userId,
      channel: userChannel ? userChannel._id : null,
      contentType,
      contentId,
      [contentType.toLowerCase()]: contentId,
      parentComment: rootParentId,
      repliesCount: 0,
      likesCount: 0,
      dislikesCount: 0,
      isEdited: false,
      version: 1,
      moderationStatus,
      moderationFlags: safety.flags,
      spamScore: safety.spamScore,
      moderationReason: safety.reason
    });

    if (moderationStatus === 'flagged') {
      await logAutomatedSafetyEvent({
        targetType: 'Comment',
        targetId: reply._id,
        commentId: reply._id,
        userId,
        actionType: 'auto_flagged',
        previousStatus: 'clean',
        newStatus: 'flagged',
        reason: safety.reason,
        metadata: { flags: safety.flags, spamScore: safety.spamScore }
      });
    }

    const verifiedMentions = await processCommentMentions({
      commentId: reply._id,
      text,
      actorUser: req.user,
      actorChannelId: userChannel?._id || null,
      contentType,
      contentId
    });

    if (verifiedMentions.length > 0) {
      reply.mentions = verifiedMentions;
      await reply.save();
    }

    await Promise.all([
      Comment.findByIdAndUpdate(rootParentId, { $inc: { repliesCount: 1 } }),
      TargetModel.findByIdAndUpdate(contentId, { $inc: { commentsCount: 1 } })
    ]);

    const populatedReply = await Comment.findById(reply._id)
      .populate('user', 'name username avatar publicLocation showLocationPublicly accountStatus')
      .populate('channel', 'name handle avatar isVerified')
      .lean();

    const limits = await getCommentTimeLimits();
    const safeReply = sanitizeCommentForOutput(populatedReply, req.user, limits);

    // Notify replied comment author (respecting notificationPreferences)
    createNotification({
      recipient: parent.user,
      sender: userId,
      channel: userChannel ? userChannel._id : null,
      type: NOTIFICATION_TYPES.COMMENT_REPLY,
      contentType,
      contentId,
      video: contentType === 'Video' ? contentId : null,
      short: contentType === 'Short' ? contentId : null,
      comment: reply._id,
      message: `${req.user.name || req.user.username} replied to your comment: "${text.slice(0, 50)}${text.length > 50 ? '...' : ''}"`,
      link: contentType === 'Short' ? `/shorts/${contentId}?commentId=${reply._id}` : `/watch/${contentId}?commentId=${reply._id}`
    });

    emitToContent(`${contentType}:${contentId}`, 'new_reply', {
      rootParentId,
      reply: safeReply
    });

    logger.info(`Reply created [${reply._id}] on comment [${rootParentId}] by ${req.user.username}`);

    const payload = { comment: safeReply, ...safeReply };
    return res.status(201).json(ApiResponse.created(payload, 'Reply posted successfully.'));
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/comments/:commentId/replies
 * @desc    Get replies for a parent comment (supports pagination and sorting)
 * @access  Public / Optional Auth
 */
const getCommentReplies = async (req, res, next) => {
  try {
    const { commentId } = req.params;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;
    const rawSort = (req.query.sort || req.query.sortBy || 'oldest').toLowerCase();

    const parent = await Comment.findById(commentId);
    if (!parent) {
      return next(new ApiError(404, 'Parent comment not found.'));
    }

    const sortOrder =
      rawSort === 'newest'
        ? { createdAt: -1, _id: -1 }
        : rawSort === 'most_liked' || rawSort === 'top'
        ? { likesCount: -1, createdAt: 1, _id: 1 }
        : { createdAt: 1, _id: 1 };

    const query = {
      parentComment: commentId,
      isDeleted: { $ne: true },
      moderationStatus: { $ne: 'removed' }
    };

    const [replies, totalReplies, limits] = await Promise.all([
      Comment.find(query)
        .sort(sortOrder)
        .skip(skip)
        .limit(limit)
        .populate('user', 'name username avatar publicLocation showLocationPublicly accountStatus')
        .populate('channel', 'name handle avatar isVerified')
        .lean(),
      Comment.countDocuments(query),
      getCommentTimeLimits()
    ]);

    await attachUserReactions(replies, req.user);

    const safeReplies = replies.map((r) => sanitizeCommentForOutput(r, req.user, limits));

    return res.status(200).json(
      ApiResponse.success(
        {
          replies: safeReplies,
          pagination: {
            page,
            limit,
            total: totalReplies,
            pages: Math.ceil(totalReplies / limit) || 1
          }
        },
        'Replies retrieved successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PATCH /api/comments/:commentId
 * @desc    Edit existing comment text (enforces backend edit time limit, optimistic concurrency, edit history)
 * @access  Private (Author only, or Admin)
 */
const updateComment = async (req, res, next) => {
  try {
    const { commentId } = req.params;
    const { text, version, expectedVersion } = req.body;
    const userId = req.user._id;

    const existing = await Comment.findById(commentId);
    if (!existing) {
      return next(new ApiError(404, 'Comment not found.'));
    }

    if (existing.isDeleted || existing.moderationStatus === 'removed') {
      return next(new ApiError(400, 'Deleted or removed comments cannot be edited.'));
    }

    const isPrivileged = [USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN].includes(req.user.role);
    const isAuthor = existing.user.equals(userId);

    if (!isAuthor && !isPrivileged) {
      return next(new ApiError(403, 'Forbidden. You can only edit your own comments.'));
    }

    // Backend time limit enforcement (never trust UI alone)
    const limits = await getCommentTimeLimits();
    const elapsedMs = Date.now() - new Date(existing.createdAt).getTime();
    const maxEditMs = limits.editLimitMinutes * 60 * 1000;

    if (!isPrivileged && elapsedMs > maxEditMs) {
      return next(
        new ApiError(
          403,
          `Comment editing window (${limits.editLimitMinutes} minutes) has expired.`,
          [],
          'EDIT_TIME_EXPIRED',
          { editLimitMinutes: limits.editLimitMinutes }
        )
      );
    }

    // Optimistic Concurrency Control: reject stale version edits
    const targetVersion =
      expectedVersion !== undefined
        ? Number(expectedVersion)
        : version !== undefined
        ? Number(version)
        : existing.version || 1;

    // Evaluate safety on updated content
    const safety = await evaluateCommentSafety({
      text,
      userId,
      contentId: existing.contentId,
      isEdit: true,
      existingCommentId: commentId
    });

    if (!safety.allowed) {
      await recordSuspiciousAttempt({ userId, ip: req.ip, reason: safety.reason });
      await logAutomatedSafetyEvent({
        targetType: 'Comment',
        targetId: existing._id,
        commentId: existing._id,
        userId,
        actionType: 'auto_blocked_edit',
        reason: safety.reason,
        metadata: { flags: safety.flags }
      });
      return next(new ApiError(400, safety.reason, safety.flags));
    }

    const newLang = detectLanguage(text);
    const newVersion = (existing.version || 1) + 1;
    const previousText = existing.content;
    const editedAt = new Date();

    const updatedDoc = await Comment.findOneAndUpdate(
      { _id: commentId, version: targetVersion, isDeleted: { $ne: true } },
      {
        $set: {
          content: text,
          detectedLanguage: newLang,
          isEdited: true,
          editedAt,
          version: newVersion,
          ...(safety.action === 'flag'
            ? {
                moderationStatus: 'flagged',
                moderationReason: safety.reason,
                moderationFlags: Array.from(new Set([...(existing.moderationFlags || []), ...safety.flags]))
              }
            : {})
        }
      },
      { new: true }
    );

    if (!updatedDoc) {
      const latestRaw = await Comment.findById(commentId)
        .populate('user', 'name username avatar publicLocation showLocationPublicly accountStatus')
        .populate('channel', 'name handle avatar isVerified')
        .lean();

      const latestSafe = latestRaw ? sanitizeCommentForOutput(latestRaw, req.user, limits) : null;
      return next(
        new ApiError(
          409,
          'This comment was modified by another request. Please reload the latest version before saving.',
          [],
          'EDIT_CONFLICT',
          { latestComment: latestSafe }
        )
      );
    }

    // Invalidate stale TranslationCache for old wording if no other active comment shares it
    if (previousText.trim() !== text.trim()) {
      const stillInUse = await Comment.exists({
        content: previousText,
        isDeleted: { $ne: true },
        _id: { $ne: commentId }
      });
      if (!stillInUse) {
        await invalidateTranslationCacheForText(previousText);
      }
    }

    // Record immutable edit history
    await CommentEditHistory.create({
      comment: existing._id,
      editor: userId,
      previousText,
      updatedText: text,
      version: newVersion,
      editedAt
    });

    // Update mentions & notify any newly mentioned users without duplicate notifications
    const userChannel = await Channel.findOne({ owner: userId }).select('_id');
    const verifiedMentions = await processCommentMentions({
      commentId: updatedDoc._id,
      text,
      actorUser: req.user,
      actorChannelId: userChannel?._id || null,
      contentType: updatedDoc.contentType || 'Video',
      contentId: updatedDoc.contentId || updatedDoc.video || updatedDoc.short
    });

    if (verifiedMentions.length !== (updatedDoc.mentions || []).length) {
      await Comment.findByIdAndUpdate(updatedDoc._id, { mentions: verifiedMentions });
    }

    const populated = await Comment.findById(updatedDoc._id)
      .populate('user', 'name username avatar publicLocation showLocationPublicly accountStatus')
      .populate('channel', 'name handle avatar isVerified')
      .lean();

    await attachUserReactions([populated], req.user);
    const safeComment = sanitizeCommentForOutput(populated, req.user, limits);

    const contentType = updatedDoc.contentType || 'Video';
    const contentId = updatedDoc.contentId || updatedDoc.video || updatedDoc.short;
    emitToContent(`${contentType}:${contentId}`, 'comment_updated', safeComment);

    const payload = { comment: safeComment, ...safeComment };
    return res.status(200).json(ApiResponse.success(payload, 'Comment updated successfully.'));
  } catch (error) {
    next(error);
  }
};

/**
 * @route   DELETE /api/comments/:commentId
 * @desc    Delete comment with time limit check and soft-delete preservation when replies exist
 * @access  Private (Author within time window, Content Owner, Moderator, or Admin)
 */
const deleteComment = async (req, res, next) => {
  try {
    const { commentId } = req.params;
    const userId = req.user._id;

    const comment = await Comment.findById(commentId);
    if (!comment) {
      return next(new ApiError(404, 'Comment not found.'));
    }

    if (comment.isDeleted) {
      return res.status(200).json(
        ApiResponse.success({ deletedCommentId: commentId, softDeleted: true }, 'Comment already deleted.')
      );
    }

    const contentType = comment.contentType || 'Video';
    const contentId = comment.contentId || comment.video || comment.short;
    const TargetModel = contentType === 'Short' ? Short : Video;
    const targetContent = await TargetModel.findById(contentId);

    const isAuthor = comment.user.equals(userId);
    const isContentOwner = targetContent && targetContent.owner.equals(userId);
    const isPrivileged = [
      USER_ROLES.ADMIN,
      USER_ROLES.SUPER_ADMIN,
      USER_ROLES.MODERATOR
    ].includes(req.user.role);

    if (!isAuthor && !isContentOwner && !isPrivileged) {
      return next(new ApiError(403, 'Forbidden. You do not have permission to delete this comment.'));
    }

    // Time limit applies to regular author self-deletion unless content owner or moderator/admin
    if (isAuthor && !isContentOwner && !isPrivileged) {
      const limits = await getCommentTimeLimits();
      const elapsedMs = Date.now() - new Date(comment.createdAt).getTime();
      if (elapsedMs > limits.deleteLimitMinutes * 60 * 1000) {
        return next(
          new ApiError(
            403,
            `Comment deletion window (${limits.deleteLimitMinutes} minutes) has expired.`,
            [],
            'DELETE_TIME_EXPIRED',
            { deleteLimitMinutes: limits.deleteLimitMinutes }
          )
        );
      }
    }

    const activeRepliesCount = comment.parentComment
      ? 0
      : await Comment.countDocuments({
          parentComment: commentId,
          isDeleted: { $ne: true },
          moderationStatus: { $ne: 'removed' }
        });

    // Always preserve soft-delete + history record; if child replies exist, keep parent placeholder visible
    const now = new Date();
    comment.isDeleted = true;
    comment.deletedAt = now;
    comment.deletedBy = userId;
    await comment.save();

    await ModerationRecord.create({
      targetType: 'Comment',
      targetId: comment._id,
      comment: comment._id,
      user: userId,
      actionType: activeRepliesCount > 0 ? 'soft_delete_with_replies' : 'soft_delete',
      previousStatus: comment.moderationStatus,
      newStatus: 'deleted',
      reason: isAuthor ? 'Deleted by author' : isContentOwner ? 'Deleted by content owner' : 'Deleted by moderator',
      source: isPrivileged ? 'manual' : 'automated',
      moderator: isPrivileged ? userId : null
    }).catch(() => {});

    if (comment.parentComment) {
      // Reply deleted: decrement active replies count on parent & total comments count on Video/Short
      await Promise.all([
        Comment.findByIdAndUpdate(comment.parentComment, { $inc: { repliesCount: -1 } }),
        TargetModel.findByIdAndUpdate(contentId, { $inc: { commentsCount: -1 } })
      ]);
    } else {
      // Top-level deleted: keep child replies intact! Decrement video's total comment count by 1
      await TargetModel.findByIdAndUpdate(contentId, { $inc: { commentsCount: -1 } });
    }

    const checkTarget = await TargetModel.findById(contentId);
    if (checkTarget && checkTarget.commentsCount < 0) {
      await TargetModel.findByIdAndUpdate(contentId, { commentsCount: 0 });
    }

    emitToContent(`${contentType}:${contentId}`, 'comment_deleted', {
      commentId,
      parentComment: comment.parentComment || null,
      softDeletedWithReplies: activeRepliesCount > 0,
      placeholder: activeRepliesCount > 0 ? 'This comment has been deleted.' : null
    });

    return res.status(200).json(
      ApiResponse.success(
        {
          deletedCommentId: commentId,
          softDeleted: true,
          preservedReplies: activeRepliesCount > 0,
          repliesCount: activeRepliesCount
        },
        activeRepliesCount > 0
          ? 'Comment deleted. Existing replies remain visible for conversation context.'
          : 'Comment deleted successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/comments/:commentId/translate
 * @desc    Translate comment or reply into user's preferred language or specified targetLanguage
 * @access  Public / Optional Auth
 */
const translateComment = async (req, res, next) => {
  try {
    const { commentId } = req.params;
    const targetLanguage = req.targetLanguage;
    const force = Boolean(req.body?.force || req.query?.force === 'true' || req.query?.force === '1');

    const comment = await Comment.findById(commentId).lean();
    if (!comment) {
      return next(new ApiError(404, 'Comment not found.'));
    }

    if (comment.isDeleted || comment.moderationStatus === 'removed') {
      return next(new ApiError(400, 'Deleted or removed comments cannot be translated.'));
    }

    // Enforce target Video / Short visibility so private video comments cannot leak via /translate
    const targetType = comment.contentType || (comment.short ? 'Short' : 'Video');
    const targetId = comment.contentId || comment.video || comment.short;
    if (targetId) {
      await getTargetContent(targetType, targetId, req.user);
    }

    const result = await translateText({
      text: comment.content,
      sourceLanguage: comment.detectedLanguage || 'auto',
      targetLanguage,
      force
    });

    return res.status(200).json(
      ApiResponse.success(
        {
          commentId: comment._id,
          ...result
        },
        result.cached ? 'Translation retrieved from cache.' : 'Comment translated successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/comments/:commentId/history
 * @desc    Retrieve edit history (author & moderators) and moderation records (moderators/admins only)
 * @access  Private (Author for edits; Moderator/Admin for full moderation history)
 */
const getCommentHistory = async (req, res, next) => {
  try {
    const { commentId } = req.params;
    const comment = await Comment.findById(commentId).lean();
    if (!comment) {
      return next(new ApiError(404, 'Comment not found.'));
    }

    const isPrivileged = [
      USER_ROLES.ADMIN,
      USER_ROLES.SUPER_ADMIN,
      USER_ROLES.MODERATOR
    ].includes(req.user.role);
    const isAuthor = String(comment.user) === String(req.user._id);

    if (!isAuthor && !isPrivileged) {
      return next(new ApiError(403, 'Forbidden. You do not have permission to view this comment history.'));
    }

    const editHistory = await CommentEditHistory.find({ comment: commentId })
      .sort({ version: -1 })
      .populate('editor', 'name username')
      .lean();

    let moderationRecords = [];
    if (isPrivileged) {
      moderationRecords = await ModerationRecord.find({ comment: commentId })
        .sort({ createdAt: -1 })
        .populate('moderator', 'name username role')
        .lean();
    }

    return res.status(200).json(
      ApiResponse.success({
        commentId,
        editHistory,
        ...(isPrivileged ? { moderationRecords } : {})
      })
    );
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getLanguagesConfig,
  searchMentionUsers,
  verifyCommentCaptcha,
  getComments,
  createComment,
  replyToComment,
  getCommentReplies,
  updateComment,
  deleteComment,
  translateComment,
  getCommentHistory,
  sanitizeCommentForOutput
};
