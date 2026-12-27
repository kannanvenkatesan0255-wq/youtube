/**
 * Real-Time Video Meetings Routes
 * All routes require verified VidTube JWT authentication.
 */
const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const { Router } = require('express');
const { config } = require('../config/env');
const { ApiError } = require('../utils/apiError');
const { authenticate } = require('../middleware/auth.middleware');
const { meetingCreateLimiter, meetingJoinLimiter } = require('../middleware/rateLimiter');
const {
  validateCreateMeeting,
  validateMeetingCodeParam,
  validateModerationPayload
} = require('../validators/meeting.validator');
const {
  ATTACHMENTS_DIR,
  RECORDINGS_DIR,
  ensureStorageDirs
} = require('../services/meeting.service');
const {
  createMeetingHandler,
  getMyMeetingsHandler,
  getMeetingDetailsHandler,
  validateInviteHandler,
  getIceServersHandler,
  joinMeetingHandler,
  leaveMeetingHandler,
  endMeetingHandler,
  getParticipantsHandler,
  updatePermissionsHandler,
  moderationHandler,
  getMessagesHandler,
  postMessageHandler,
  downloadChatFileHandler,
  submitRecordingConsentHandler,
  uploadRecordingHandler,
  listRecordingsHandler,
  downloadRecordingHandler,
  deleteRecordingHandler
} = require('../controllers/meeting.controller');

ensureStorageDirs();

const ALLOWED_CHAT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/zip'
]);

const attachmentUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, ATTACHMENTS_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
      cb(null, `${crypto.randomUUID()}${ext}`);
    }
  }),
  limits: {
    fileSize: config.meetings.maxAttachmentSizeMB * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_CHAT_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new ApiError(
          400,
          'Unsupported attachment file type. Allowed: images, PDF, TXT, CSV, ZIP.'
        )
      );
    }
  }
});

const recordingUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, RECORDINGS_DIR),
    filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.webm`)
  }),
  limits: {
    fileSize: config.meetings.maxRecordingSizeMB * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    if ((file.mimetype || '').startsWith('video/') || (file.mimetype || '').startsWith('audio/')) {
      cb(null, true);
    } else {
      cb(new ApiError(400, 'Recording file must be a valid WebM/video/audio media stream.'));
    }
  }
});

const router = Router();

router.use(authenticate);

// Meeting lifecycle & discovery
router.post('/', meetingCreateLimiter, validateCreateMeeting, createMeetingHandler);
router.get('/my-meetings', getMyMeetingsHandler);
router.get('/:meetingCode', validateMeetingCodeParam, getMeetingDetailsHandler);
router.post('/:meetingCode/validate-invite', validateMeetingCodeParam, validateInviteHandler);
router.get('/:meetingCode/ice-servers', validateMeetingCodeParam, getIceServersHandler);
router.post('/:meetingCode/join', meetingJoinLimiter, validateMeetingCodeParam, joinMeetingHandler);
router.post('/:meetingCode/leave', validateMeetingCodeParam, leaveMeetingHandler);
router.post('/:meetingCode/end', validateMeetingCodeParam, endMeetingHandler);

// Participants, permissions & host/co-host moderation
router.get('/:meetingCode/participants', validateMeetingCodeParam, getParticipantsHandler);
router.patch('/:meetingCode/permissions', validateMeetingCodeParam, updatePermissionsHandler);
router.post('/:meetingCode/moderation', validateMeetingCodeParam, validateModerationPayload, moderationHandler);

// Chat & authorized attachment sharing
router.get('/:meetingCode/messages', validateMeetingCodeParam, getMessagesHandler);
router.post(
  '/:meetingCode/messages',
  validateMeetingCodeParam,
  attachmentUpload.single('file'),
  postMessageHandler
);
router.get('/:meetingCode/files/:messageId', validateMeetingCodeParam, downloadChatFileHandler);

// Recording consent & host-controlled private recordings
router.post('/:meetingCode/recording/consent', validateMeetingCodeParam, submitRecordingConsentHandler);
router.get('/:meetingCode/recordings', validateMeetingCodeParam, listRecordingsHandler);
router.post(
  '/:meetingCode/recordings',
  validateMeetingCodeParam,
  recordingUpload.single('recording'),
  uploadRecordingHandler
);
router.get('/:meetingCode/recordings/:recordingId/download', validateMeetingCodeParam, downloadRecordingHandler);
router.delete('/:meetingCode/recordings/:recordingId', validateMeetingCodeParam, deleteRecordingHandler);

module.exports = router;
