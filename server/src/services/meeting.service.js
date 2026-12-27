/**
 * Real-Time Meeting & WebRTC Service
 * Handles unpredictable room codes, invite verification, ICE/STUN/TURN credentials,
 * role-based moderation enforcement, chat sanitization, private files, recordings,
 * and automatic abandoned room cleanup.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { config } = require('../config/env');
const { ApiError } = require('../utils/apiError');
const { NOTIFICATION_TYPES } = require('../constants/appConstants');
const { createNotification } = require('./notification.service');
const { Meeting } = require('../models/Meeting');
const { MeetingParticipant } = require('../models/MeetingParticipant');
const { MeetingMessage } = require('../models/MeetingMessage');
const { MeetingRecording } = require('../models/MeetingRecording');

const ROOM_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const PRIVATE_STORAGE_ROOT = path.resolve(__dirname, '../../storage/meetings');
const ATTACHMENTS_DIR = path.join(PRIVATE_STORAGE_ROOT, 'attachments');
const RECORDINGS_DIR = path.join(PRIVATE_STORAGE_ROOT, 'recordings');

const ensureStorageDirs = () => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });
  fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
};

/**
 * Generate unpredictable room identifier formatted as xxxx-xxxx-xxxx
 */
const generateMeetingCode = () => {
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i += 1) {
    chars += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
};

const generateInviteToken = () => crypto.randomBytes(24).toString('hex');

const sanitizeText = (text = '') =>
  String(text || '')
    .replace(/<[^>]*>/g, '')
    .trim()
    .slice(0, 2000);

const normalizeMeetingCode = (raw = '') => String(raw || '').trim().toLowerCase();

/**
 * Build STUN/TURN ICE server list exclusively for authenticated authorized participants
 */
const buildIceServersForUser = (userId) => {
  const iceServers = [];

  if (config.meetings.stunUrls.length > 0) {
    iceServers.push({ urls: config.meetings.stunUrls });
  }

  if (config.meetings.turnUrls.length > 0) {
    if (config.meetings.turnSharedSecret) {
      const expiry = Math.floor(Date.now() / 1000) + config.meetings.turnCredentialTtlSeconds;
      const username = `${expiry}:${userId.toString()}`;
      const credential = crypto
        .createHmac('sha1', config.meetings.turnSharedSecret)
        .update(username)
        .digest('base64');

      iceServers.push({
        urls: config.meetings.turnUrls,
        username,
        credential
      });
    } else if (config.meetings.turnUsername && config.meetings.turnCredential) {
      iceServers.push({
        urls: config.meetings.turnUrls,
        username: config.meetings.turnUsername,
        credential: config.meetings.turnCredential
      });
    }
  }

  return {
    iceServers,
    mediaArchitecture: config.meetings.hasSfuConfigured ? 'sfu_livekit' : 'p2p_mesh',
    hasTurnConfigured: config.meetings.hasTurnConfigured,
    recommendedMeshLimit: config.meetings.recommendedMeshLimit,
    transportSecurity: 'DTLS-SRTP',
    optionalInsertableE2EESupported: true
  };
};

/**
 * Determine authoritative server-side meeting role
 */
const resolveParticipantRole = (meeting, userId) => {
  const uid = userId.toString();
  const hostId = (meeting.host?._id || meeting.host || '').toString();
  if (hostId === uid) return 'host';
  if (
    Array.isArray(meeting.coHosts) &&
    meeting.coHosts.some((c) => (c?._id || c || '').toString() === uid)
  ) {
    return 'co_host';
  }
  return 'participant';
};

/**
 * Check whether user is invited/authorized for private or invite-only room details
 */
const isUserAuthorizedForPrivateRoom = (meeting, userId, inviteTokenParam = '') => {
  const uid = userId.toString();
  const hostId = (meeting.host?._id || meeting.host || '').toString();
  if (hostId === uid) return true;
  if (
    Array.isArray(meeting.coHosts) &&
    meeting.coHosts.some((c) => (c?._id || c || '').toString() === uid)
  ) {
    return true;
  }
  if (
    Array.isArray(meeting.invitedUsers) &&
    meeting.invitedUsers.some((u) => (u?._id || u || '').toString() === uid)
  ) {
    return true;
  }
  if (inviteTokenParam && meeting.inviteToken) {
    const a = Buffer.from(String(inviteTokenParam));
    const b = Buffer.from(String(meeting.inviteToken));
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
};

/**
 * Format safe meeting summary for API responses (inviteToken only exposed to Host/Co-host)
 */
const formatMeetingPayload = (meetingDoc, viewerId = null) => {
  const obj = meetingDoc.toObject ? meetingDoc.toObject() : { ...meetingDoc };
  const role = viewerId ? resolveParticipantRole(meetingDoc, viewerId) : 'participant';
  const canSeeInvite = role === 'host' || role === 'co_host';
  if (!canSeeInvite) {
    delete obj.inviteToken;
  }
  return obj;
};

/**
 * Create a new 1:1 or group VidTube meeting
 */
const createMeeting = async ({
  hostUser,
  title,
  description = '',
  callType = 'group',
  privacy = 'authenticated',
  maxParticipants,
  scheduledAt = null,
  waitingRoomEnabled = false,
  invitedUserIds = [],
  permissions = {}
}) => {
  let meetingCode = '';
  for (let i = 0; i < 5; i += 1) {
    const candidate = generateMeetingCode();
    const exists = await Meeting.exists({ meetingCode: candidate });
    if (!exists) {
      meetingCode = candidate;
      break;
    }
  }
  if (!meetingCode) {
    meetingCode = generateMeetingCode() + crypto.randomBytes(2).toString('hex');
  }

  const cap = callType === 'one_to_one'
    ? 2
    : Math.min(
        config.meetings.hardMaxMeshParticipants,
        Math.max(2, parseInt(maxParticipants, 10) || config.meetings.defaultMaxParticipants)
      );

  const uniqueInvites = Array.from(
    new Set(
      (Array.isArray(invitedUserIds) ? invitedUserIds : [])
        .map((id) => id.toString())
        .filter((id) => id !== hostUser._id.toString())
    )
  );

  const scheduledDate = scheduledAt ? new Date(scheduledAt) : null;
  const initialStatus =
    scheduledDate && scheduledDate.getTime() > Date.now() + 60 * 1000 ? 'scheduled' : 'active';

  const meeting = await Meeting.create({
    meetingCode,
    inviteToken: generateInviteToken(),
    title: sanitizeText(title).slice(0, 120),
    description: sanitizeText(description).slice(0, 1000),
    host: hostUser._id,
    callType,
    privacy,
    invitedUsers: uniqueInvites,
    maxParticipants: cap,
    status: initialStatus,
    scheduledAt: scheduledDate,
    startedAt: initialStatus === 'active' ? new Date() : null,
    waitingRoomEnabled: Boolean(waitingRoomEnabled),
    permissions: {
      allowParticipantScreenShare:
        typeof permissions.allowParticipantScreenShare === 'boolean'
          ? permissions.allowParticipantScreenShare
          : true,
      allowParticipantChat:
        typeof permissions.allowParticipantChat === 'boolean'
          ? permissions.allowParticipantChat
          : true,
      allowCoHostModeration:
        typeof permissions.allowCoHostModeration === 'boolean'
          ? permissions.allowCoHostModeration
          : true,
      allowCoHostManageRoles:
        typeof permissions.allowCoHostManageRoles === 'boolean'
          ? permissions.allowCoHostManageRoles
          : false
    },
    lastActivityAt: new Date()
  });

  await MeetingParticipant.create({
    meeting: meeting._id,
    user: hostUser._id,
    role: 'host',
    status: 'left', // Transitions cleanly to 'joined' when host enters Meet room
    lastHeartbeatAt: new Date()
  });

  // Dispatch in-app invitations via existing notification engine
  for (const inviteeId of uniqueInvites) {
    createNotification({
      recipient: inviteeId,
      sender: hostUser._id,
      type: NOTIFICATION_TYPES.MEETING_INVITE,
      contentType: 'system',
      contentId: meeting._id,
      message: `${hostUser.name} invited you to join VidTube Meet: "${meeting.title}"`,
      link: `/meet/${meeting.meetingCode}?invite=${meeting.inviteToken}`
    }).catch(() => {});
  }

  return Meeting.findById(meeting._id)
    .select('+inviteToken')
    .populate('host', 'name username avatar')
    .populate('coHosts', 'name username avatar');
};

/**
 * Authorize & join user into meeting room (enforcing privacy, invite token, lock, capacity & waiting room)
 */
const joinMeeting = async ({ meetingCode, user, inviteToken = '' }) => {
  const code = normalizeMeetingCode(meetingCode);
  const meeting = await Meeting.findOne({ meetingCode: code })
    .select('+inviteToken')
    .populate('host', 'name username avatar')
    .populate('coHosts', 'name username avatar');

  if (!meeting) {
    throw new ApiError(404, 'Meeting room not found. Please check the room code or link.');
  }

  if (meeting.status === 'ended') {
    throw new ApiError(410, 'This meeting has already ended.');
  }

  const hostId = meeting.host._id ? meeting.host._id : meeting.host;
  const isHost = hostId.toString() === user._id.toString();
  const existingRecord = await MeetingParticipant.findOne({
    meeting: meeting._id,
    user: user._id
  });

  if (existingRecord?.status === 'kicked' && !isHost) {
    throw new ApiError(403, 'You were removed from this meeting by the host.');
  }
  if (existingRecord?.status === 'rejected' && !isHost) {
    throw new ApiError(403, 'Your request to join this meeting was declined by the host.');
  }

  const role = resolveParticipantRole(
    { host: hostId, coHosts: (meeting.coHosts || []).map((c) => c._id || c) },
    user._id
  );

  const authorizedPrivate = isUserAuthorizedForPrivateRoom(
    {
      host: hostId,
      coHosts: (meeting.coHosts || []).map((c) => c._id || c),
      invitedUsers: meeting.invitedUsers || [],
      inviteToken: meeting.inviteToken
    },
    user._id,
    inviteToken
  );

  // Invite-only / Private checks
  if (meeting.privacy === 'invite_only' && !authorizedPrivate) {
    throw new ApiError(403, 'This meeting is invite-only. A valid invitation is required.');
  }
  if (meeting.privacy === 'private' && !authorizedPrivate && !meeting.waitingRoomEnabled) {
    throw new ApiError(403, 'This meeting is private. A valid invite link or host invitation is required.');
  }

  // Room Lock check (host & co-hosts can re-enter; already-joined reconnecting user can restore)
  if (meeting.isLocked && role === 'participant' && existingRecord?.status !== 'joined') {
    throw new ApiError(423, 'This meeting is currently locked by the host.');
  }

  // Capacity check (excluding user themselves if already counted as joined/reconnecting)
  const activeCount = await MeetingParticipant.countDocuments({
    meeting: meeting._id,
    status: 'joined',
    user: { $ne: user._id }
  });
  if (activeCount >= meeting.maxParticipants && !isHost) {
    throw new ApiError(409, `Meeting room is full (maximum ${meeting.maxParticipants} participants reached).`);
  }

  // Activate scheduled meeting when host enters (or authorized user joins)
  if (meeting.status === 'scheduled' && (isHost || authorizedPrivate)) {
    meeting.status = 'active';
    meeting.startedAt = meeting.startedAt || new Date();
  }
  meeting.lastActivityAt = new Date();
  await meeting.save();

  // Determine joined vs waiting room status
  let targetStatus = 'joined';
  if (
    meeting.waitingRoomEnabled &&
    role === 'participant' &&
    existingRecord?.status !== 'joined' &&
    !authorizedPrivate
  ) {
    targetStatus = 'waiting';
  }

  const participant = await MeetingParticipant.findOneAndUpdate(
    { meeting: meeting._id, user: user._id },
    {
      $set: {
        role,
        status: targetStatus,
        leftAt: null,
        lastHeartbeatAt: new Date(),
        ...(existingRecord?.status !== 'joined' ? { joinedAt: new Date() } : {})
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).populate('user', 'name username avatar');

  return {
    meeting: formatMeetingPayload(meeting, user._id),
    participant,
    iceConfig: buildIceServersForUser(user._id)
  };
};

/**
 * Enforce strict backend role verification for all host & co-host moderation actions
 */
const assertModerationAuthority = ({ meeting, actorParticipant, action, targetParticipant = null }) => {
  if (!actorParticipant || actorParticipant.status !== 'joined') {
    throw new ApiError(403, 'Only active meeting participants can perform meeting actions.');
  }

  const actorRole = actorParticipant.role;
  const targetRole = targetParticipant?.role || 'participant';

  const HOST_ONLY_ACTIONS = [
    'promote_cohost',
    'demote_cohost',
    'transfer_host',
    'update_permissions',
    'lock_meeting',
    'unlock_meeting',
    'start_recording',
    'stop_recording',
    'end_meeting'
  ];

  if (HOST_ONLY_ACTIONS.includes(action)) {
    if (actorRole !== 'host') {
      throw new ApiError(403, 'Only the meeting host is authorized to perform this action.');
    }
    return;
  }

  // Participant moderation actions (mute / remove / approve / reject)
  if (actorRole === 'host') {
    if (targetParticipant && targetRole === 'host' && ['remove_participant'].includes(action)) {
      throw new ApiError(400, 'Host cannot remove themselves from the meeting.');
    }
    return;
  }

  if (actorRole === 'co_host') {
    if (!meeting.permissions?.allowCoHostModeration) {
      throw new ApiError(403, 'Co-host moderation is disabled by the meeting host.');
    }
    if (targetParticipant && (targetRole === 'host' || targetRole === 'co_host')) {
      throw new ApiError(403, 'Co-hosts cannot moderate the host or other co-hosts.');
    }
    return;
  }

  throw new ApiError(403, 'You do not have host or co-host permissions for this action.');
};

/**
 * Execute server-side moderation action safely
 */
const performModerationAction = async ({
  meetingCode,
  actorUserId,
  action,
  targetUserId = null,
  permissionsPatch = null
}) => {
  const code = normalizeMeetingCode(meetingCode);
  const meeting = await Meeting.findOne({ meetingCode: code }).select('+inviteToken');
  if (!meeting) {
    throw new ApiError(404, 'Meeting room not found.');
  }
  if (meeting.status === 'ended') {
    throw new ApiError(410, 'Meeting has already ended.');
  }

  const actorParticipant = await MeetingParticipant.findOne({
    meeting: meeting._id,
    user: actorUserId
  });
  const targetParticipant = targetUserId
    ? await MeetingParticipant.findOne({ meeting: meeting._id, user: targetUserId }).populate(
        'user',
        'name username avatar'
      )
    : null;

  assertModerationAuthority({ meeting, actorParticipant, action, targetParticipant });

  let systemMessageText = '';
  const updates = {};

  switch (action) {
    case 'mute_participant': {
      if (!targetParticipant || targetParticipant.status !== 'joined') {
        throw new ApiError(404, 'Target participant is not active in this meeting.');
      }
      targetParticipant.micMuted = true;
      targetParticipant.hostMutedMic = true;
      targetParticipant.isSpeaking = false;
      await targetParticipant.save();
      systemMessageText = `${targetParticipant.user?.name || 'Participant'} was muted by moderator.`;
      break;
    }

    case 'remove_participant': {
      if (!targetParticipant) {
        throw new ApiError(404, 'Target participant not found in this meeting.');
      }
      targetParticipant.status = 'kicked';
      targetParticipant.leftAt = new Date();
      targetParticipant.socketId = '';
      targetParticipant.screenSharing = false;
      await targetParticipant.save();
      systemMessageText = `${targetParticipant.user?.name || 'Participant'} was removed from the meeting.`;
      break;
    }

    case 'approve_participant': {
      if (!targetParticipant || targetParticipant.status !== 'waiting') {
        throw new ApiError(404, 'Target user is not in the waiting room.');
      }
      const activeCount = await MeetingParticipant.countDocuments({
        meeting: meeting._id,
        status: 'joined'
      });
      if (activeCount >= meeting.maxParticipants) {
        throw new ApiError(409, 'Cannot admit participant because the meeting room is full.');
      }
      targetParticipant.status = 'joined';
      targetParticipant.joinedAt = new Date();
      await targetParticipant.save();
      systemMessageText = `${targetParticipant.user?.name || 'Participant'} was admitted to the meeting.`;
      break;
    }

    case 'reject_participant': {
      if (!targetParticipant || targetParticipant.status !== 'waiting') {
        throw new ApiError(404, 'Target user is not in the waiting room.');
      }
      targetParticipant.status = 'rejected';
      targetParticipant.leftAt = new Date();
      await targetParticipant.save();
      break;
    }

    case 'promote_cohost': {
      if (!targetParticipant || targetParticipant.status !== 'joined') {
        throw new ApiError(404, 'Target participant must be active to be made co-host.');
      }
      targetParticipant.role = 'co_host';
      await targetParticipant.save();
      await Meeting.updateOne(
        { _id: meeting._id },
        { $addToSet: { coHosts: targetParticipant.user._id || targetParticipant.user } }
      );
      systemMessageText = `${targetParticipant.user?.name || 'Participant'} is now a co-host.`;
      break;
    }

    case 'demote_cohost': {
      if (!targetParticipant) {
        throw new ApiError(404, 'Target participant not found.');
      }
      targetParticipant.role = 'participant';
      await targetParticipant.save();
      await Meeting.updateOne(
        { _id: meeting._id },
        { $pull: { coHosts: targetParticipant.user._id || targetParticipant.user } }
      );
      systemMessageText = `${targetParticipant.user?.name || 'Participant'} co-host role removed.`;
      break;
    }

    case 'transfer_host': {
      if (!targetParticipant || targetParticipant.status !== 'joined') {
        throw new ApiError(404, 'Target participant must be active to receive host privileges.');
      }
      const newHostId = targetParticipant.user._id || targetParticipant.user;
      meeting.host = newHostId;
      meeting.coHosts = (meeting.coHosts || []).filter((id) => id.toString() !== newHostId.toString());
      await meeting.save();

      actorParticipant.role = 'participant';
      await actorParticipant.save();

      targetParticipant.role = 'host';
      await targetParticipant.save();
      systemMessageText = `${targetParticipant.user?.name || 'Participant'} is now the meeting host.`;
      break;
    }

    case 'lock_meeting':
      meeting.isLocked = true;
      await meeting.save();
      systemMessageText = 'Meeting locked by host.';
      break;

    case 'unlock_meeting':
      meeting.isLocked = false;
      await meeting.save();
      systemMessageText = 'Meeting unlocked by host.';
      break;

    case 'update_permissions': {
      if (permissionsPatch && typeof permissionsPatch === 'object') {
        const p = meeting.permissions;
        if (typeof permissionsPatch.allowParticipantScreenShare === 'boolean') {
          p.allowParticipantScreenShare = permissionsPatch.allowParticipantScreenShare;
        }
        if (typeof permissionsPatch.allowParticipantChat === 'boolean') {
          p.allowParticipantChat = permissionsPatch.allowParticipantChat;
        }
        if (typeof permissionsPatch.allowCoHostModeration === 'boolean') {
          p.allowCoHostModeration = permissionsPatch.allowCoHostModeration;
        }
        if (typeof permissionsPatch.waitingRoomEnabled === 'boolean') {
          meeting.waitingRoomEnabled = permissionsPatch.waitingRoomEnabled;
        }
        if (typeof permissionsPatch.isLocked === 'boolean') {
          meeting.isLocked = permissionsPatch.isLocked;
        }
        await meeting.save();

        // If participant screen share was disabled, stop active non-host/non-cohost shares
        if (permissionsPatch.allowParticipantScreenShare === false) {
          await MeetingParticipant.updateMany(
            { meeting: meeting._id, role: 'participant', screenSharing: true },
            { $set: { screenSharing: false } }
          );
        }
      }
      break;
    }

    case 'start_recording': {
      meeting.recordingState = {
        isRecording: true,
        startedBy: actorUserId,
        startedAt: new Date(),
        consentRequired: true
      };
      await meeting.save();
      await MeetingParticipant.updateMany(
        { meeting: meeting._id, status: 'joined' },
        { $set: { recordingConsent: 'pending' } }
      );
      await MeetingParticipant.updateOne(
        { _id: actorParticipant._id },
        { $set: { recordingConsent: 'accepted' } }
      );
      systemMessageText = 'Host initiated recording. Participant consent is required.';
      break;
    }

    case 'stop_recording': {
      meeting.recordingState.isRecording = false;
      await meeting.save();
      systemMessageText = 'Meeting recording stopped.';
      break;
    }

    case 'end_meeting': {
      meeting.status = 'ended';
      meeting.endedAt = new Date();
      meeting.endedBy = actorUserId;
      meeting.endReason = 'Ended by host';
      meeting.recordingState.isRecording = false;
      await meeting.save();
      await MeetingParticipant.updateMany(
        { meeting: meeting._id, status: { $in: ['joined', 'waiting'] } },
        { $set: { status: 'left', leftAt: new Date(), socketId: '', screenSharing: false } }
      );
      updates.ended = true;
      break;
    }

    default:
      throw new ApiError(400, `Unsupported moderation action "${action}".`);
  }

  let systemMessage = null;
  if (systemMessageText) {
    systemMessage = await MeetingMessage.create({
      meeting: meeting._id,
      sender: actorUserId,
      senderName: 'VidTube Meet',
      type: 'system',
      content: systemMessageText
    });
  }

  const refreshed = await Meeting.findById(meeting._id)
    .select('+inviteToken')
    .populate('host', 'name username avatar')
    .populate('coHosts', 'name username avatar');

  return {
    meeting: refreshed,
    targetParticipant,
    systemMessage,
    updates
  };
};

/**
 * Leave meeting cleanly; auto-end if no participants remain after host leaves & grace window or cleanup
 */
const leaveMeeting = async ({ meetingCode, userId }) => {
  const code = normalizeMeetingCode(meetingCode);
  const meeting = await Meeting.findOne({ meetingCode: code });
  if (!meeting) {
    throw new ApiError(404, 'Meeting room not found.');
  }

  const participant = await MeetingParticipant.findOneAndUpdate(
    { meeting: meeting._id, user: userId },
    {
      $set: {
        status: 'left',
        leftAt: new Date(),
        socketId: '',
        screenSharing: false,
        isSpeaking: false,
        handRaised: false
      }
    },
    { new: true }
  );

  // If host leaves and another co-host/participant remains active, allow host rejoin or transfer;
  // update lastActivityAt cleanly so automatic inactivity sweeper cleans abandoned rooms.
  meeting.lastActivityAt = new Date();
  await meeting.save();

  return { meeting, participant };
};

/**
 * Clean up inactive abandoned meeting rooms & stale participant records safely
 */
const cleanupInactiveMeetings = async () => {
  const cutoff = new Date(Date.now() - config.meetings.inactivityCleanupMinutes * 60 * 1000);
  const staleHeartbeat = new Date(Date.now() - 5 * 60 * 1000);

  // Clear orphaned joined participants whose sockets dropped long ago without grace refresh
  await MeetingParticipant.updateMany(
    {
      status: 'joined',
      socketId: '',
      lastHeartbeatAt: { $lt: staleHeartbeat }
    },
    {
      $set: {
        status: 'left',
        leftAt: new Date(),
        screenSharing: false,
        isSpeaking: false
      }
    }
  );

  const staleMeetings = await Meeting.find({
    status: 'active',
    lastActivityAt: { $lt: cutoff }
  }).select('_id');

  let endedCount = 0;
  for (const m of staleMeetings) {
    const stillJoined = await MeetingParticipant.countDocuments({ meeting: m._id, status: 'joined' });
    if (stillJoined === 0) {
      await Meeting.updateOne(
        { _id: m._id },
        { $set: { status: 'ended', endedAt: new Date(), endReason: 'Automatic inactivity cleanup' } }
      );
      endedCount += 1;
    }
  }

  // Soft-clean expired meeting recordings
  const expiredRecordings = await MeetingRecording.find({
    deletedAt: null,
    retentionUntil: { $lt: new Date() }
  });
  for (const rec of expiredRecordings) {
    const fullPath = path.join(RECORDINGS_DIR, rec.storedFileName);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    rec.deletedAt = new Date();
    await rec.save();
  }

  return { endedCount };
};

let cleanupTimer = null;
const startMeetingCleanupScheduler = () => {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(() => {
    cleanupInactiveMeetings().catch(() => {});
  }, config.meetings.cleanupIntervalMs);
  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }
};

const stopMeetingCleanupScheduler = () => {
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
};

module.exports = {
  ATTACHMENTS_DIR,
  RECORDINGS_DIR,
  ensureStorageDirs,
  generateMeetingCode,
  generateInviteToken,
  sanitizeText,
  normalizeMeetingCode,
  buildIceServersForUser,
  resolveParticipantRole,
  isUserAuthorizedForPrivateRoom,
  formatMeetingPayload,
  createMeeting,
  joinMeeting,
  assertModerationAuthority,
  performModerationAction,
  leaveMeeting,
  cleanupInactiveMeetings,
  startMeetingCleanupScheduler,
  stopMeetingCleanupScheduler
};
