/**
 * Real-Time Video Meetings Controller
 * Enforces strict server-side JWT authorization, privacy, invitation validation,
 * participant caps, host/co-host moderation, private file sharing, and consented recordings.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { config } = require('../config/env');
const { ApiError } = require('../utils/apiError');
const { ApiResponse } = require('../utils/apiResponse');
const { emitToMeeting, emitToUser, getIO } = require('../services/socket.service');
const { Meeting } = require('../models/Meeting');
const { MeetingParticipant } = require('../models/MeetingParticipant');
const { MeetingMessage } = require('../models/MeetingMessage');
const { MeetingRecording } = require('../models/MeetingRecording');
const {
  ATTACHMENTS_DIR,
  RECORDINGS_DIR,
  sanitizeText,
  normalizeMeetingCode,
  buildIceServersForUser,
  resolveParticipantRole,
  isUserAuthorizedForPrivateRoom,
  formatMeetingPayload,
  createMeeting,
  joinMeeting,
  performModerationAction,
  leaveMeeting
} = require('../services/meeting.service');

/**
 * Helper to fetch full joined/waiting participant snapshot
 */
const getMeetingParticipantsSnapshot = async (meetingId) => {
  const [joined, waiting] = await Promise.all([
    MeetingParticipant.find({ meeting: meetingId, status: 'joined' })
      .populate('user', 'name username avatar')
      .sort({ joinedAt: 1 })
      .lean(),
    MeetingParticipant.find({ meeting: meetingId, status: 'waiting' })
      .populate('user', 'name username avatar')
      .sort({ createdAt: 1 })
      .lean()
  ]);
  return { joined, waiting };
};

/**
 * @route   POST /api/meetings
 * @desc    Create a new 1:1 or group video meeting
 * @access  Private
 */
const createMeetingHandler = async (req, res, next) => {
  try {
    const meeting = await createMeeting({
      hostUser: req.user,
      title: req.body.title,
      description: req.body.description,
      callType: req.body.callType,
      privacy: req.body.privacy,
      maxParticipants: req.body.maxParticipants,
      scheduledAt: req.body.scheduledAt,
      waitingRoomEnabled: req.body.waitingRoomEnabled,
      invitedUserIds: req.body.invitedUserIds,
      permissions: req.body.permissions
    });

    const payload = formatMeetingPayload(meeting, req.user._id);
    return res.status(201).json(
      ApiResponse.created(
        {
          meeting: payload,
          shareLink: `${config.clientUrl}/meet/${payload.meetingCode}${
            payload.privacy !== 'authenticated' && payload.inviteToken
              ? `?invite=${payload.inviteToken}`
              : ''
          }`
        },
        'Meeting room created successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/meetings/my-meetings
 * @desc    Retrieve meetings hosted, joined, or invited for current authenticated user
 * @access  Private
 */
const getMyMeetingsHandler = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const participantLinks = await MeetingParticipant.find({ user: userId })
      .select('meeting role status')
      .lean();
    const participatedMeetingIds = participantLinks.map((p) => p.meeting);

    const meetings = await Meeting.find({
      $or: [
        { host: userId },
        { coHosts: userId },
        { invitedUsers: userId },
        { _id: { $in: participatedMeetingIds } }
      ]
    })
      .select('+inviteToken')
      .populate('host', 'name username avatar')
      .sort({ updatedAt: -1 })
      .limit(40);

    const formatted = await Promise.all(
      meetings.map(async (m) => {
        const activeCount = await MeetingParticipant.countDocuments({
          meeting: m._id,
          status: 'joined'
        });
        const base = formatMeetingPayload(m, userId);
        return {
          ...base,
          activeParticipantsCount: activeCount
        };
      })
    );

    return res.status(200).json(
      ApiResponse.success({ meetings: formatted }, 'Meeting history retrieved.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/meetings/:meetingCode
 * @desc    Retrieve authorized meeting preview / metadata before joining
 * @access  Private
 */
const getMeetingDetailsHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const inviteToken = String(req.query.invite || '').trim();

    const meeting = await Meeting.findOne({ meetingCode: code })
      .select('+inviteToken')
      .populate('host', 'name username avatar')
      .populate('coHosts', 'name username avatar');

    if (!meeting) {
      return next(new ApiError(404, 'Meeting room not found.'));
    }

    const hostId = meeting.host._id || meeting.host;
    const participantRecord = await MeetingParticipant.findOne({
      meeting: meeting._id,
      user: req.user._id
    }).lean();

    const authorizedPrivate = isUserAuthorizedForPrivateRoom(
      {
        host: hostId,
        coHosts: (meeting.coHosts || []).map((c) => c._id || c),
        invitedUsers: meeting.invitedUsers || [],
        inviteToken: meeting.inviteToken
      },
      req.user._id,
      inviteToken
    );

    // Protect private meeting metadata from uninvited users unless waiting room allows admission requests
    if (
      (meeting.privacy === 'invite_only' ||
        (meeting.privacy === 'private' && !meeting.waitingRoomEnabled)) &&
      !authorizedPrivate &&
      participantRecord?.status !== 'joined'
    ) {
      return next(
        new ApiError(403, 'This is a private meeting. You need an invitation link from the host.')
      );
    }

    const activeCount = await MeetingParticipant.countDocuments({
      meeting: meeting._id,
      status: 'joined'
    });

    const role = resolveParticipantRole(
      { host: hostId, coHosts: (meeting.coHosts || []).map((c) => c._id || c) },
      req.user._id
    );

    return res.status(200).json(
      ApiResponse.success(
        {
          meeting: formatMeetingPayload(meeting, req.user._id),
          activeParticipantsCount: activeCount,
          myRole: role,
          myStatus: participantRecord?.status || 'none',
          iceConfig: buildIceServersForUser(req.user._id)
        },
        'Meeting details retrieved.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/meetings/:meetingCode/validate-invite
 * @desc    Validate an invite token for a meeting room
 * @access  Private
 */
const validateInviteHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const inviteToken = String(req.body?.inviteToken || req.query?.invite || '').trim();

    const meeting = await Meeting.findOne({ meetingCode: code }).select('+inviteToken');
    if (!meeting) {
      return next(new ApiError(404, 'Meeting room not found.'));
    }

    const valid = isUserAuthorizedForPrivateRoom(meeting, req.user._id, inviteToken);
    if (!valid && meeting.privacy !== 'authenticated') {
      return next(new ApiError(403, 'Invalid or unauthorized meeting invitation token.'));
    }

    return res.status(200).json(
      ApiResponse.success({ valid: true, meetingCode: meeting.meetingCode }, 'Invitation validated.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/meetings/:meetingCode/ice-servers
 * @desc    Return STUN and ephemeral TURN config strictly to authorized active/joining users
 * @access  Private
 */
const getIceServersHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code }).select('+inviteToken');
    if (!meeting) {
      return next(new ApiError(404, 'Meeting room not found.'));
    }

    const inviteToken = String(req.query.invite || '').trim();
    const participant = await MeetingParticipant.findOne({
      meeting: meeting._id,
      user: req.user._id
    }).lean();

    const allowed =
      participant?.status === 'joined' ||
      meeting.privacy === 'authenticated' ||
      isUserAuthorizedForPrivateRoom(meeting, req.user._id, inviteToken);

    if (!allowed) {
      return next(new ApiError(403, 'Not authorized to request ICE servers for this meeting.'));
    }

    return res.status(200).json(
      ApiResponse.success(buildIceServersForUser(req.user._id), 'ICE server configuration retrieved.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/meetings/:meetingCode/join
 * @desc    Authorize and join a meeting room (or enter waiting room)
 * @access  Private
 */
const joinMeetingHandler = async (req, res, next) => {
  try {
    const result = await joinMeeting({
      meetingCode: req.params.meetingCode,
      user: req.user,
      inviteToken: req.body?.inviteToken || req.query?.invite || ''
    });

    const snapshot = await getMeetingParticipantsSnapshot(result.meeting._id);

    if (result.participant.status === 'waiting') {
      const hostId = result.meeting.host._id || result.meeting.host;
      emitToUser(hostId, 'meeting:waiting_update', {
        meetingCode: result.meeting.meetingCode,
        waiting: snapshot.waiting
      });
      emitToMeeting(result.meeting.meetingCode, 'meeting:waiting_update', {
        meetingCode: result.meeting.meetingCode,
        waiting: snapshot.waiting
      });
    } else {
      emitToMeeting(result.meeting.meetingCode, 'meeting:participants_sync', {
        meetingCode: result.meeting.meetingCode,
        participants: snapshot.joined
      });
    }

    return res.status(200).json(
      ApiResponse.success(
        {
          ...result,
          participants: snapshot.joined,
          waitingList: result.participant.role === 'host' || result.participant.role === 'co_host'
            ? snapshot.waiting
            : []
        },
        result.participant.status === 'waiting'
          ? 'Waiting for host approval to enter this meeting.'
          : 'Joined meeting successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/meetings/:meetingCode/leave
 * @desc    Leave meeting room gracefully
 * @access  Private
 */
const leaveMeetingHandler = async (req, res, next) => {
  try {
    const { meeting } = await leaveMeeting({
      meetingCode: req.params.meetingCode,
      userId: req.user._id
    });

    const snapshot = await getMeetingParticipantsSnapshot(meeting._id);
    emitToMeeting(meeting.meetingCode, 'meeting:peer_left', {
      meetingCode: meeting.meetingCode,
      userId: req.user._id.toString(),
      participants: snapshot.joined
    });

    return res.status(200).json(ApiResponse.success(null, 'Left meeting room.'));
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/meetings/:meetingCode/end
 * @desc    Host-only end meeting immediately for all participants
 * @access  Private (Host only)
 */
const endMeetingHandler = async (req, res, next) => {
  try {
    const result = await performModerationAction({
      meetingCode: req.params.meetingCode,
      actorUserId: req.user._id,
      action: 'end_meeting'
    });

    emitToMeeting(result.meeting.meetingCode, 'meeting:ended', {
      meetingCode: result.meeting.meetingCode,
      endedBy: req.user._id.toString(),
      reason: 'Meeting ended by host'
    });

    return res.status(200).json(
      ApiResponse.success({ meeting: formatMeetingPayload(result.meeting, req.user._id) }, 'Meeting ended for all participants.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/meetings/:meetingCode/participants
 * @desc    List joined & waiting participants strictly for active room members
 * @access  Private
 */
const getParticipantsHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      return next(new ApiError(404, 'Meeting room not found.'));
    }

    const me = await MeetingParticipant.findOne({ meeting: meeting._id, user: req.user._id });
    if (!me || !['joined', 'waiting'].includes(me.status)) {
      return next(new ApiError(403, 'You are not an authorized participant of this meeting.'));
    }

    const snapshot = await getMeetingParticipantsSnapshot(meeting._id);
    const isMod = me.role === 'host' || me.role === 'co_host';

    return res.status(200).json(
      ApiResponse.success(
        {
          participants: snapshot.joined,
          waitingList: isMod ? snapshot.waiting : []
        },
        'Meeting participants retrieved.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PATCH /api/meetings/:meetingCode/permissions
 * @desc    Host updates meeting lock, waiting room, chat, screen share, or co-host permissions
 * @access  Private (Host only)
 */
const updatePermissionsHandler = async (req, res, next) => {
  try {
    const result = await performModerationAction({
      meetingCode: req.params.meetingCode,
      actorUserId: req.user._id,
      action: 'update_permissions',
      permissionsPatch: req.body
    });

    const payload = formatMeetingPayload(result.meeting, req.user._id);
    const snapshot = await getMeetingParticipantsSnapshot(result.meeting._id);

    emitToMeeting(result.meeting.meetingCode, 'meeting:permissions_updated', {
      meetingCode: result.meeting.meetingCode,
      isLocked: result.meeting.isLocked,
      waitingRoomEnabled: result.meeting.waitingRoomEnabled,
      permissions: result.meeting.permissions,
      participants: snapshot.joined
    });

    return res.status(200).json(
      ApiResponse.success({ meeting: payload }, 'Meeting permissions updated.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/meetings/:meetingCode/moderation
 * @desc    Server-enforced host/co-host moderation actions
 * @access  Private (Host / Permitted Co-Host)
 */
const moderationHandler = async (req, res, next) => {
  try {
    const { action, targetUserId, permissionsPatch } = req.body;
    const result = await performModerationAction({
      meetingCode: req.params.meetingCode,
      actorUserId: req.user._id,
      action,
      targetUserId,
      permissionsPatch
    });

    const snapshot = await getMeetingParticipantsSnapshot(result.meeting._id);
    const roomCode = result.meeting.meetingCode;

    if (action === 'mute_participant' && targetUserId) {
      emitToUser(targetUserId, 'meeting:force_muted', { meetingCode: roomCode });
    } else if (action === 'remove_participant' && targetUserId) {
      emitToUser(targetUserId, 'meeting:removed', {
        meetingCode: roomCode,
        reason: 'Removed by meeting host/moderator'
      });
      const ioInst = getIO();
      if (ioInst) {
        const sockets = await ioInst.in(`meeting:${roomCode}`).fetchSockets();
        sockets.forEach((s) => {
          if (s.user && s.user._id.toString() === targetUserId.toString()) {
            s.leave(`meeting:${roomCode}`);
            s.data?.activeMeetings?.delete(roomCode);
          }
        });
      }
      emitToMeeting(roomCode, 'meeting:peer_left', {
        meetingCode: roomCode,
        userId: targetUserId.toString(),
        participants: snapshot.joined
      });
    } else if (action === 'approve_participant' && targetUserId) {
      emitToUser(targetUserId, 'meeting:admitted', { meetingCode: roomCode });
    } else if (action === 'reject_participant' && targetUserId) {
      emitToUser(targetUserId, 'meeting:rejected', { meetingCode: roomCode });
    } else if (action === 'end_meeting') {
      emitToMeeting(roomCode, 'meeting:ended', {
        meetingCode: roomCode,
        endedBy: req.user._id.toString()
      });
      const ioInst = getIO();
      if (ioInst) {
        const sockets = await ioInst.in(`meeting:${roomCode}`).fetchSockets();
        sockets.forEach((s) => {
          s.leave(`meeting:${roomCode}`);
          s.data?.activeMeetings?.delete(roomCode);
        });
      }
    } else if (action === 'start_recording' || action === 'stop_recording') {
      emitToMeeting(roomCode, 'meeting:recording_state', {
        meetingCode: roomCode,
        recordingState: result.meeting.recordingState
      });
    }

    emitToMeeting(roomCode, 'meeting:participants_sync', {
      meetingCode: roomCode,
      participants: snapshot.joined,
      waiting: snapshot.waiting,
      isLocked: result.meeting.isLocked,
      permissions: result.meeting.permissions,
      hostId: (result.meeting.host._id || result.meeting.host).toString()
    });

    if (result.systemMessage) {
      emitToMeeting(roomCode, 'meeting:chat_message', {
        meetingCode: roomCode,
        message: result.systemMessage
      });
    }

    return res.status(200).json(
      ApiResponse.success(
        {
          meeting: formatMeetingPayload(result.meeting, req.user._id),
          participants: snapshot.joined,
          waitingList: snapshot.waiting
        },
        'Moderation action applied.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/meetings/:meetingCode/messages
 * @desc    Retrieve in-call chat messages strictly for active meeting participants
 * @access  Private
 */
const getMessagesHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      return next(new ApiError(404, 'Meeting room not found.'));
    }

    const participant = await MeetingParticipant.findOne({
      meeting: meeting._id,
      user: req.user._id
    });
    if (!participant || participant.status !== 'joined') {
      return next(new ApiError(403, 'Only active meeting participants can read meeting chat.'));
    }

    const messages = await MeetingMessage.find({ meeting: meeting._id })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();

    return res.status(200).json(
      ApiResponse.success({ messages }, 'Meeting messages retrieved.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/meetings/:meetingCode/messages
 * @desc    Send sanitized text or authorized attachment message in meeting chat
 * @access  Private
 */
const postMessageHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      return next(new ApiError(404, 'Meeting room not found.'));
    }
    if (meeting.status === 'ended') {
      return next(new ApiError(410, 'Cannot send messages in an ended meeting.'));
    }

    const participant = await MeetingParticipant.findOne({
      meeting: meeting._id,
      user: req.user._id
    });
    if (!participant || participant.status !== 'joined') {
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return next(new ApiError(403, 'Only active joined participants can send chat messages.'));
    }

    if (participant.role === 'participant' && !meeting.permissions?.allowParticipantChat) {
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return next(new ApiError(403, 'Chat is currently disabled for participants by the host.'));
    }

    const text = sanitizeText(req.body?.content || '');
    const file = req.file;
    if (!text && !file) {
      return next(new ApiError(400, 'Message text or valid file attachment is required.'));
    }

    const msgDoc = await MeetingMessage.create({
      meeting: meeting._id,
      sender: req.user._id,
      senderName: req.user.name,
      senderUsername: req.user.username,
      senderAvatar: req.user.avatar || '',
      type: file ? 'file' : 'text',
      content: text || (file ? `Shared file: ${file.originalname}` : ''),
      ...(file
        ? {
            attachment: {
              originalName: path.basename(file.originalname).slice(0, 140),
              storedName: path.basename(file.filename),
              mimeType: file.mimetype,
              sizeBytes: file.size
            }
          }
        : {})
    });

    meeting.lastActivityAt = new Date();
    await meeting.save();

    emitToMeeting(meeting.meetingCode, 'meeting:chat_message', {
      meetingCode: meeting.meetingCode,
      message: msgDoc
    });

    return res.status(201).json(
      ApiResponse.created({ message: msgDoc }, 'Message sent.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/meetings/:meetingCode/files/:messageId
 * @desc    Authorized private download of meeting chat file attachments
 * @access  Private (Joined Participants / Host only)
 */
const downloadChatFileHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      return next(new ApiError(404, 'Meeting not found.'));
    }

    const participant = await MeetingParticipant.findOne({
      meeting: meeting._id,
      user: req.user._id
    });
    if (!participant || !['joined', 'left'].includes(participant.status) || participant.status === 'kicked') {
      return next(new ApiError(403, 'You are not authorized to access files from this meeting.'));
    }
    // Strict: rejected/kicked or unrelated users never access private files; active participants only unless host
    if (participant.status !== 'joined' && meeting.host.toString() !== req.user._id.toString()) {
      return next(new ApiError(403, 'Only active meeting participants or host may download shared files.'));
    }

    const msg = await MeetingMessage.findOne({
      _id: req.params.messageId,
      meeting: meeting._id,
      type: 'file'
    });
    if (!msg || !msg.attachment?.storedName) {
      return next(new ApiError(404, 'File attachment not found.'));
    }

    const safeFile = path.basename(msg.attachment.storedName);
    const fullPath = path.join(ATTACHMENTS_DIR, safeFile);
    if (!fs.existsSync(fullPath)) {
      return next(new ApiError(404, 'Attachment file no longer exists on server.'));
    }

    res.setHeader('Content-Type', msg.attachment.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${msg.attachment.originalName.replace(/"/g, '')}"`
    );
    return fs.createReadStream(fullPath).pipe(res);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/meetings/:meetingCode/recording/consent
 * @desc    Submit explicit participant recording consent (accept / decline)
 * @access  Private
 */
const submitRecordingConsentHandler = async (req, res, next) => {
  try {
    const { consent } = req.body;
    if (!['accepted', 'declined'].includes(consent)) {
      return next(new ApiError(400, 'consent must be accepted or declined.'));
    }

    const code = normalizeMeetingCode(req.params.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      return next(new ApiError(404, 'Meeting not found.'));
    }

    const participant = await MeetingParticipant.findOneAndUpdate(
      { meeting: meeting._id, user: req.user._id, status: 'joined' },
      { $set: { recordingConsent: consent } },
      { new: true }
    );
    if (!participant) {
      return next(new ApiError(403, 'Only active meeting participants can record consent.'));
    }

    emitToMeeting(meeting.meetingCode, 'meeting:recording_consent', {
      meetingCode: meeting.meetingCode,
      userId: req.user._id.toString(),
      consent
    });

    return res.status(200).json(
      ApiResponse.success({ consent: participant.recordingConsent }, 'Recording consent updated.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/meetings/:meetingCode/recordings
 * @desc    Host uploads consented local meeting recording to private storage
 * @access  Private (Host only)
 */
const uploadRecordingHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return next(new ApiError(404, 'Meeting not found.'));
    }

    if (meeting.host.toString() !== req.user._id.toString()) {
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return next(new ApiError(403, 'Only the meeting host can save meeting recordings.'));
    }

    if (!req.file) {
      return next(new ApiError(400, 'Recording media file is required.'));
    }

    const acceptedParticipants = await MeetingParticipant.find({
      meeting: meeting._id,
      recordingConsent: 'accepted'
    }).select('user');

    if (acceptedParticipants.length === 0) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return next(new ApiError(403, 'Recording cannot be saved without recorded participant consent.'));
    }

    const retentionUntil = new Date(
      Date.now() + config.meetings.recordingRetentionDays * 24 * 60 * 60 * 1000
    );

    const recording = await MeetingRecording.create({
      meeting: meeting._id,
      host: req.user._id,
      authorizedUsers: [req.user._id],
      title: sanitizeText(req.body?.title || `${meeting.title} Recording`).slice(0, 140),
      storedFileName: path.basename(req.file.filename),
      mimeType: req.file.mimetype || 'video/webm',
      sizeBytes: req.file.size,
      durationSeconds: Math.max(0, parseInt(req.body?.durationSeconds, 10) || 0),
      consentCount: acceptedParticipants.length,
      retentionUntil
    });

    return res.status(201).json(
      ApiResponse.created({ recording }, 'Consented meeting recording archived privately.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/meetings/:meetingCode/recordings
 * @desc    List authorized private recordings for a meeting
 * @access  Private (Host / Authorized users only)
 */
const listRecordingsHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      return next(new ApiError(404, 'Meeting not found.'));
    }

    const isHost = meeting.host.toString() === req.user._id.toString();
    const filter = {
      meeting: meeting._id,
      deletedAt: null,
      ...(isHost ? {} : { authorizedUsers: req.user._id })
    };

    const recordings = await MeetingRecording.find(filter).sort({ createdAt: -1 }).lean();
    if (!isHost && recordings.length === 0) {
      return next(new ApiError(403, 'You are not authorized to view recordings for this meeting.'));
    }

    return res.status(200).json(ApiResponse.success({ recordings }, 'Recordings retrieved.'));
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/meetings/:meetingCode/recordings/:recordingId/download
 * @desc    Private authorized recording download (never exposes public URL)
 * @access  Private (Host / Authorized only)
 */
const downloadRecordingHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      return next(new ApiError(404, 'Meeting not found.'));
    }

    const recording = await MeetingRecording.findOne({
      _id: req.params.recordingId,
      meeting: meeting._id,
      deletedAt: null
    });
    if (!recording) {
      return next(new ApiError(404, 'Recording not found or deleted.'));
    }

    const uid = req.user._id.toString();
    const isAuthorized =
      recording.host.toString() === uid ||
      recording.authorizedUsers.some((u) => u.toString() === uid);

    if (!isAuthorized) {
      return next(new ApiError(403, 'Only the host or explicitly authorized participants may access this recording.'));
    }

    const fullPath = path.join(RECORDINGS_DIR, path.basename(recording.storedFileName));
    if (!fs.existsSync(fullPath)) {
      return next(new ApiError(404, 'Recording media file no longer exists on server.'));
    }

    res.setHeader('Content-Type', recording.mimeType || 'video/webm');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${recording.title.replace(/[^a-zA-Z0-9._ -]/g, '_')}.webm"`
    );
    return fs.createReadStream(fullPath).pipe(res);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   DELETE /api/meetings/:meetingCode/recordings/:recordingId
 * @desc    Host-only recording deletion & cleanup
 * @access  Private (Host only)
 */
const deleteRecordingHandler = async (req, res, next) => {
  try {
    const code = normalizeMeetingCode(req.params.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      return next(new ApiError(404, 'Meeting not found.'));
    }

    const recording = await MeetingRecording.findOne({
      _id: req.params.recordingId,
      meeting: meeting._id,
      deletedAt: null
    });
    if (!recording) {
      return next(new ApiError(404, 'Recording not found.'));
    }

    if (recording.host.toString() !== req.user._id.toString()) {
      return next(new ApiError(403, 'Only the meeting host can delete recordings.'));
    }

    const fullPath = path.join(RECORDINGS_DIR, path.basename(recording.storedFileName));
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }

    recording.deletedAt = new Date();
    await recording.save();

    return res.status(200).json(ApiResponse.success(null, 'Recording deleted permanently.'));
  } catch (error) {
    next(error);
  }
};

module.exports = {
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
};
