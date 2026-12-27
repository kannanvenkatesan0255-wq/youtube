/**
 * Meeting Input Validation Middleware
 */
const mongoose = require('mongoose');
const { ApiError } = require('../utils/apiError');

const validateCreateMeeting = (req, res, next) => {
  const { title, callType, privacy, maxParticipants, scheduledAt, invitedUserIds } = req.body || {};
  const errors = [];

  if (!title || typeof title !== 'string' || title.trim().length < 2) {
    errors.push('Meeting title must be at least 2 characters long.');
  } else if (title.trim().length > 120) {
    errors.push('Meeting title cannot exceed 120 characters.');
  }

  if (callType !== undefined && !['one_to_one', 'group'].includes(callType)) {
    errors.push('callType must be one_to_one or group.');
  }

  if (privacy !== undefined && !['authenticated', 'private', 'invite_only'].includes(privacy)) {
    errors.push('privacy must be authenticated, private, or invite_only.');
  }

  if (maxParticipants !== undefined) {
    const n = Number(maxParticipants);
    if (!Number.isInteger(n) || n < 2 || n > 50) {
      errors.push('maxParticipants must be an integer between 2 and 50.');
    }
  }

  if (scheduledAt !== undefined && scheduledAt !== null && scheduledAt !== '') {
    const d = new Date(scheduledAt);
    if (Number.isNaN(d.getTime())) {
      errors.push('scheduledAt must be a valid ISO date.');
    }
  }

  if (invitedUserIds !== undefined) {
    if (!Array.isArray(invitedUserIds) || invitedUserIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
      errors.push('invitedUserIds must be an array of valid user IDs.');
    }
  }

  if (errors.length > 0) {
    return next(new ApiError(400, 'Meeting validation failed', errors));
  }

  req.body.title = title.trim();
  next();
};

const validateMeetingCodeParam = (req, res, next) => {
  const code = String(req.params.meetingCode || '').trim().toLowerCase();
  if (!/^[a-z0-9-]{6,32}$/.test(code)) {
    return next(new ApiError(400, 'Invalid meeting code format.'));
  }
  req.params.meetingCode = code;
  next();
};

const validateModerationPayload = (req, res, next) => {
  const { action, targetUserId } = req.body || {};
  const allowed = [
    'mute_participant',
    'remove_participant',
    'approve_participant',
    'reject_participant',
    'promote_cohost',
    'demote_cohost',
    'transfer_host',
    'lock_meeting',
    'unlock_meeting',
    'update_permissions',
    'start_recording',
    'stop_recording',
    'end_meeting'
  ];

  if (!action || !allowed.includes(action)) {
    return next(new ApiError(400, 'Invalid moderation action specified.'));
  }

  const requiresTarget = [
    'mute_participant',
    'remove_participant',
    'approve_participant',
    'reject_participant',
    'promote_cohost',
    'demote_cohost',
    'transfer_host'
  ];

  if (requiresTarget.includes(action) && (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId))) {
    return next(new ApiError(400, 'Valid targetUserId is required for this moderation action.'));
  }

  next();
};

module.exports = {
  validateCreateMeeting,
  validateMeetingCodeParam,
  validateModerationPayload
};
