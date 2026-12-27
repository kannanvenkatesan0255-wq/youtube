/**
 * Comment Validation Middleware
 * VidTube Platform Architecture - Advanced Multilingual Commenting & Moderation
 */
const mongoose = require('mongoose');
const { ApiError } = require('../utils/apiError');
const { normalizeLanguageCode, isSupportedLanguage } = require('../services/language.service');
const { COMMENT_CONFIG } = require('../constants/appConstants');

/**
 * Validate Content Target Parameters for Comments
 */
const validateCommentTargetParams = (req, res, next) => {
  const { contentType, contentId } = req.params;
  const errors = [];

  const normalizedType = contentType ? contentType.toLowerCase() : '';
  const validTypes = ['video', 'short'];

  if (!normalizedType || !validTypes.includes(normalizedType)) {
    errors.push(`Invalid contentType "${contentType}". Allowed: video, short.`);
  }

  if (!contentId || !mongoose.Types.ObjectId.isValid(contentId)) {
    errors.push(`Invalid contentId "${contentId}". Must be a valid identifier.`);
  }

  if (errors.length > 0) {
    return next(new ApiError(400, 'Comment target validation failed', errors));
  }

  req.normalizedContentType = normalizedType === 'short' ? 'Short' : 'Video';
  next();
};

/**
 * Validate Comment ID Parameter
 */
const validateCommentIdParam = (req, res, next) => {
  const { commentId } = req.params;

  if (!commentId || !mongoose.Types.ObjectId.isValid(commentId)) {
    return next(new ApiError(400, `Invalid commentId "${commentId}". Must be a valid identifier.`));
  }

  next();
};

/**
 * Validate Comment Creation Payload
 */
const validateCreateComment = (req, res, next) => {
  const raw = req.body.text !== undefined ? req.body.text : req.body.content;

  if (!raw || typeof raw !== 'string' || raw.trim().length === 0) {
    return next(new ApiError(400, 'Comment text cannot be empty.'));
  }

  const trimmed = raw.trim();
  const maxLen = COMMENT_CONFIG.MAX_COMMENT_LENGTH || 2000;
  if (trimmed.length > maxLen) {
    return next(new ApiError(400, `Comment text cannot exceed ${maxLen} characters.`));
  }

  req.body.text = trimmed;
  next();
};

/**
 * Validate Comment Update Payload (supports optimistic concurrency version check)
 */
const validateUpdateComment = (req, res, next) => {
  const raw = req.body.text !== undefined ? req.body.text : req.body.content;

  if (!raw || typeof raw !== 'string' || raw.trim().length === 0) {
    return next(new ApiError(400, 'Updated comment text cannot be empty.'));
  }

  const trimmed = raw.trim();
  const maxLen = COMMENT_CONFIG.MAX_COMMENT_LENGTH || 2000;
  if (trimmed.length > maxLen) {
    return next(new ApiError(400, `Comment text cannot exceed ${maxLen} characters.`));
  }

  if (req.body.version !== undefined && !Number.isInteger(Number(req.body.version))) {
    return next(new ApiError(400, 'Comment version must be an integer.'));
  }

  req.body.text = trimmed;
  next();
};

/**
 * Validate Translation Request Payload
 */
const validateTranslateComment = (req, res, next) => {
  const targetLang = req.body?.targetLanguage || req.query?.targetLanguage || req.user?.preferredLanguage || 'en';
  const normalized = normalizeLanguageCode(String(targetLang));

  if (!isSupportedLanguage(normalized)) {
    return next(new ApiError(400, `Unsupported target language "${targetLang}".`));
  }

  req.targetLanguage = normalized;
  next();
};

module.exports = {
  validateCommentTargetParams,
  validateCommentIdParam,
  validateCreateComment,
  validateUpdateComment,
  validateTranslateComment
};
