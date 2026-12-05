/**
 * Comment Routes
 * VidTube Platform Architecture - Advanced Multilingual Commenting, Anti-Spam & Moderation
 */
const { Router } = require('express');
const {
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
  getCommentHistory
} = require('../controllers/comment.controller');
const {
  setReaction,
  getUserReaction
} = require('../controllers/engagement.controller');
const {
  validateCommentTargetParams,
  validateCommentIdParam,
  validateCreateComment,
  validateUpdateComment,
  validateTranslateComment
} = require('../validators/comment.validator');
const {
  validateReactionPayload
} = require('../validators/engagement.validator');
const { requireAuth, optionalAuth } = require('../middleware/auth.middleware');
const {
  commentCreateLimiter,
  commentReplyLimiter,
  commentEditLimiter,
  commentTranslateLimiter,
  mentionSearchLimiter
} = require('../middleware/rateLimiter');

const router = Router();

// 0. Utility & Config Endpoints (Must precede generic :commentId or :contentType/:contentId routes)
router.get('/languages', optionalAuth, getLanguagesConfig);
router.get('/mentions/search', requireAuth, mentionSearchLimiter, searchMentionUsers);
router.post('/captcha/verify', requireAuth, verifyCommentCaptcha);

// 1. Translation & History for Existing Comments
router.post(
  '/:commentId/translate',
  optionalAuth,
  commentTranslateLimiter,
  validateCommentIdParam,
  validateTranslateComment,
  translateComment
);

router.get(
  '/:commentId/history',
  requireAuth,
  validateCommentIdParam,
  getCommentHistory
);

// 2. Replies to Comments
router.post(
  '/:commentId/replies',
  requireAuth,
  commentReplyLimiter,
  validateCommentIdParam,
  validateCreateComment,
  replyToComment
);

router.get(
  '/:commentId/replies',
  optionalAuth,
  validateCommentIdParam,
  getCommentReplies
);

// 3. Direct Comment Reactions
router.post(
  ['/:commentId/reaction', '/:commentId/react'],
  requireAuth,
  validateCommentIdParam,
  validateReactionPayload,
  (req, res, next) => {
    req.params.contentType = 'comment';
    req.params.contentId = req.params.commentId;
    req.normalizedContentType = 'Comment';
    return setReaction(req, res, next);
  }
);

router.get(
  ['/:commentId/reaction', '/:commentId/react'],
  optionalAuth,
  validateCommentIdParam,
  (req, res, next) => {
    req.params.contentType = 'comment';
    req.params.contentId = req.params.commentId;
    req.normalizedContentType = 'Comment';
    return getUserReaction(req, res, next);
  }
);

// 4. Edit & Delete Existing Comments
router.patch(
  '/:commentId',
  requireAuth,
  commentEditLimiter,
  validateCommentIdParam,
  validateUpdateComment,
  updateComment
);

router.delete(
  '/:commentId',
  requireAuth,
  validateCommentIdParam,
  deleteComment
);

// 5. Target-Specific Comments (Videos and Shorts)
router.get(
  '/:contentType/:contentId',
  optionalAuth,
  validateCommentTargetParams,
  getComments
);

router.post(
  '/:contentType/:contentId',
  requireAuth,
  commentCreateLimiter,
  validateCommentTargetParams,
  validateCreateComment,
  createComment
);

module.exports = router;
