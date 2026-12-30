/**
 * Socket.IO Real-Time Service
 * VidTube Platform Architecture - Engagement, Notifications & WebRTC Meeting Signaling
 * Provides authenticated WebSockets, user-isolated notification rooms, content rooms,
 * and authenticated WebRTC meeting signaling (offer/answer/ICE, media state, chat, moderation).
 */
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { config } = require('../config/env');
const { logger } = require('../utils/logger');
const User = require('../models/User');
const { UserSession } = require('../models/UserSession');
const { Meeting } = require('../models/Meeting');
const { MeetingParticipant } = require('../models/MeetingParticipant');
const { MeetingMessage } = require('../models/MeetingMessage');

let io = null;

const sanitizeSocketText = (str = '', maxLen = 2000) =>
  String(str || '')
    .replace(/<[^>]*>/g, '')
    .trim()
    .slice(0, maxLen);

/**
 * Initialize Socket.IO with HTTP Server
 */
const devSocketOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174'
];

const allowedSocketOrigins = Array.from(
  new Set([
    ...(config.allowedOrigins || []),
    ...(config.isProduction ? [] : devSocketOrigins)
  ])
);

const initSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin || !config.isProduction) {
          return callback(null, true);
        }
        const normalized = origin.trim().replace(/\/+$/, '');
        if (allowedSocketOrigins.includes(normalized)) {
          return callback(null, true);
        }
        return callback(new Error('Socket CORS origin not allowed'));
      },
      credentials: true,
      methods: ['GET', 'POST']
    },
    pingTimeout: 60000,
    pingInterval: 25000
  });

  // Authentication Middleware for Incoming Sockets
  io.use(async (socket, next) => {
    try {
      let token = socket.handshake.auth?.token;

      if (!token && socket.handshake.headers?.authorization) {
        const parts = socket.handshake.headers.authorization.split(' ');
        if (parts.length === 2 && parts[0] === 'Bearer') {
          token = parts[1];
        }
      }

      if (!token && socket.handshake.headers?.cookie) {
        const match = socket.handshake.headers.cookie.match(/accessToken=([^;]+)/);
        if (match) {
          token = match[1];
        }
      }

      if (!token) {
        socket.user = null;
        return next();
      }

      const decoded = jwt.verify(token, config.jwtSecret);
      if (decoded.tokenType === 'pending_otp') {
        socket.user = null;
        return next();
      }

      const user = await User.findById(decoded.id).select('_id username name avatar accountStatus');
      if (!user || user.accountStatus !== 'active') {
        socket.user = null;
        return next();
      }

      if (decoded.sid) {
        const activeSession = await UserSession.findOne({
          sessionId: decoded.sid,
          user: user._id,
          isRevoked: false,
          expiresAt: { $gt: new Date() }
        })
          .select('_id')
          .lean();
        if (!activeSession) {
          socket.user = null;
          return next();
        }
      }

      socket.user = user;
      next();
    } catch (err) {
      logger.debug(`Socket authentication skipped or failed: ${err.message}`);
      socket.user = null;
      next();
    }
  });

  io.on('connection', (socket) => {
    socket.data.activeMeetings = new Set();

    if (socket.user) {
      const userRoom = `user:${socket.user._id}`;
      socket.join(userRoom);
      logger.debug(`Socket connected [${socket.id}] - Joined user room: ${userRoom}`);
    } else {
      logger.debug(`Socket connected [${socket.id}] as guest`);
    }

    // Content-specific rooms (Video:ID / Short:ID / Comment:ID) with visibility authorization
    socket.on('join_content', async (contentKey) => {
      if (
        !contentKey ||
        typeof contentKey !== 'string' ||
        !/^(Video|Short|Comment):[a-f0-9]{24}$/i.test(contentKey)
      ) {
        return;
      }

      try {
        const [kind, id] = contentKey.split(':');
        if (kind === 'Video') {
          const Video = require('../models/Video');
          const v = await Video.findById(id).select('visibility owner moderationStatus').lean();
          if (!v || v.moderationStatus === 'removed') return;
          if (v.visibility === 'private') {
            const isOwnerOrAdmin =
              socket.user &&
              (v.owner?.toString() === socket.user._id.toString() ||
                ['admin', 'super_admin'].includes(socket.user.role));
            if (!isOwnerOrAdmin) return;
          }
        } else if (kind === 'Short') {
          const Short = require('../models/Short');
          const s = await Short.findById(id).select('visibility owner moderationStatus').lean();
          if (!s || s.moderationStatus === 'removed') return;
          if (s.visibility === 'private') {
            const isOwnerOrAdmin =
              socket.user &&
              (s.owner?.toString() === socket.user._id.toString() ||
                ['admin', 'super_admin'].includes(socket.user.role));
            if (!isOwnerOrAdmin) return;
          }
        } else if (kind === 'Comment') {
          const Comment = require('../models/Comment');
          const c = await Comment.findById(id).select('moderationStatus isDeleted').lean();
          if (!c || c.isDeleted || c.moderationStatus === 'removed') return;
        }
        socket.join(`content:${contentKey}`);
      } catch (err) {
        logger.debug(`join_content skipped [${contentKey}]: ${err.message}`);
      }
    });

    socket.on('leave_content', (contentKey) => {
      if (
        contentKey &&
        typeof contentKey === 'string' &&
        /^(Video|Short|Comment):[a-f0-9]{24}$/i.test(contentKey)
      ) {
        socket.leave(`content:${contentKey}`);
      }
    });

    // =========================================================================
    // VIDTUBE REAL-TIME WEBRTC MEETING SIGNALING (STRICTLY AUTHENTICATED)
    // =========================================================================
    const requireAuthMeeting = (ack) => {
      if (!socket.user) {
        ack?.({ ok: false, error: 'Authentication required for meeting signaling.' });
        return false;
      }
      return true;
    };

    socket.on('meeting:join_room', async (payload = {}, ack) => {
      try {
        if (!requireAuthMeeting(ack)) return;
        const code = String(payload?.meetingCode || '').trim().toLowerCase();
        if (!/^[a-z0-9-]{6,32}$/.test(code)) {
          ack?.({ ok: false, error: 'Invalid meeting code.' });
          return;
        }

        const meeting = await Meeting.findOne({ meetingCode: code });
        if (!meeting || meeting.status !== 'active') {
          ack?.({ ok: false, error: 'Meeting is not currently active.' });
          return;
        }

        const participant = await MeetingParticipant.findOne({
          meeting: meeting._id,
          user: socket.user._id
        });
        if (!participant || participant.status !== 'joined') {
          ack?.({ ok: false, error: 'Not admitted to this meeting room.' });
          return;
        }

        const canScreenShare =
          participant.role !== 'participant' || Boolean(meeting.permissions?.allowParticipantScreenShare);

        participant.socketId = socket.id;
        participant.lastHeartbeatAt = new Date();
        if (typeof payload.micMuted === 'boolean') participant.micMuted = payload.micMuted;
        if (typeof payload.cameraOff === 'boolean') participant.cameraOff = payload.cameraOff;
        if (typeof payload.screenSharing === 'boolean') {
          participant.screenSharing = canScreenShare ? payload.screenSharing : false;
        }
        if (typeof payload.handRaised === 'boolean') participant.handRaised = payload.handRaised;
        await participant.save();

        const roomName = `meeting:${code}`;
        socket.join(roomName);
        socket.data.activeMeetings.add(code);

        const joinedParticipants = await MeetingParticipant.find({
          meeting: meeting._id,
          status: 'joined'
        })
          .populate('user', 'name username avatar')
          .sort({ joinedAt: 1 })
          .lean();

        const selfPopulated = joinedParticipants.find(
          (p) => (p.user?._id || p.user).toString() === socket.user._id.toString()
        );

        socket.to(roomName).emit('meeting:peer_joined', {
          meetingCode: code,
          participant: selfPopulated,
          participants: joinedParticipants
        });

        ack?.({
          ok: true,
          meetingCode: code,
          selfUserId: socket.user._id.toString(),
          participants: joinedParticipants
        });
      } catch (err) {
        ack?.({ ok: false, error: 'Failed to join meeting signaling room.' });
      }
    });

    const handleRelaySignal = async (eventName, payload = {}, ack) => {
      try {
        if (!requireAuthMeeting(ack)) return;
        const code = String(payload?.meetingCode || '').trim().toLowerCase();
        const targetUserId = String(payload?.targetUserId || '').trim();

        if (!socket.data.activeMeetings.has(code)) {
          ack?.({ ok: false, error: 'You must join the meeting room first.' });
          return;
        }
        if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
          ack?.({ ok: false, error: 'Invalid target participant ID.' });
          return;
        }

        const meeting = await Meeting.findOne({ meetingCode: code, status: 'active' }).select('_id');
        if (!meeting) {
          ack?.({ ok: false, error: 'Meeting is not active.' });
          return;
        }

        const [senderPart, targetPart] = await Promise.all([
          MeetingParticipant.findOne({
            meeting: meeting._id,
            user: socket.user._id,
            status: 'joined'
          }).lean(),
          MeetingParticipant.findOne({
            meeting: meeting._id,
            user: targetUserId,
            status: 'joined'
          }).lean()
        ]);

        if (!senderPart || !targetPart || !targetPart.socketId) {
          ack?.({ ok: false, error: 'Target participant is not connected.' });
          return;
        }

        io.to(targetPart.socketId).emit(eventName, {
          meetingCode: code,
          fromUserId: socket.user._id.toString(),
          sdp: payload.sdp || undefined,
          candidate: payload.candidate || undefined
        });

        ack?.({ ok: true });
      } catch {
        ack?.({ ok: false, error: 'Signaling relay error.' });
      }
    };

    socket.on('meeting:signal_offer', (payload, ack) =>
      handleRelaySignal('meeting:signal_offer', payload, ack)
    );
    socket.on('meeting:signal_answer', (payload, ack) =>
      handleRelaySignal('meeting:signal_answer', payload, ack)
    );
    socket.on('meeting:ice_candidate', (payload, ack) =>
      handleRelaySignal('meeting:ice_candidate', payload, ack)
    );

    socket.on('meeting:media_state', async (payload = {}, ack) => {
      try {
        if (!requireAuthMeeting(ack)) return;
        const code = String(payload?.meetingCode || '').trim().toLowerCase();
        if (!socket.data.activeMeetings.has(code)) return;

        const meeting = await Meeting.findOne({ meetingCode: code, status: 'active' });
        if (!meeting) return;

        const participant = await MeetingParticipant.findOne({
          meeting: meeting._id,
          user: socket.user._id,
          status: 'joined'
        });
        if (!participant) return;

        const patch = { lastHeartbeatAt: new Date() };
        if (typeof payload.micMuted === 'boolean') {
          patch.micMuted = payload.micMuted;
          if (!payload.micMuted) patch.hostMutedMic = false;
        }
        if (typeof payload.cameraOff === 'boolean') patch.cameraOff = payload.cameraOff;
        if (typeof payload.handRaised === 'boolean') patch.handRaised = payload.handRaised;
        if (typeof payload.isSpeaking === 'boolean') patch.isSpeaking = payload.isSpeaking;
        if (['good', 'fair', 'poor'].includes(payload.connectionQuality)) {
          patch.connectionQuality = payload.connectionQuality;
        }
        if (typeof payload.screenSharing === 'boolean') {
          const allowed =
            participant.role !== 'participant' || Boolean(meeting.permissions?.allowParticipantScreenShare);
          if (payload.screenSharing && !allowed) {
            ack?.({ ok: false, error: 'Screen sharing is disabled for participants by the host.' });
            patch.screenSharing = false;
          } else {
            patch.screenSharing = payload.screenSharing;
          }
        }

        await MeetingParticipant.updateOne({ _id: participant._id }, { $set: patch });

        io.to(`meeting:${code}`).emit('meeting:participant_state', {
          meetingCode: code,
          userId: socket.user._id.toString(),
          ...patch
        });
        ack?.({ ok: true, state: patch });
      } catch {
        ack?.({ ok: false, error: 'Unable to update media state.' });
      }
    });

    socket.on('meeting:chat_send', async (payload = {}, ack) => {
      try {
        if (!requireAuthMeeting(ack)) return;
        const code = String(payload?.meetingCode || '').trim().toLowerCase();
        if (!socket.data.activeMeetings.has(code)) {
          ack?.({ ok: false, error: 'Join the meeting room to send messages.' });
          return;
        }

        const meeting = await Meeting.findOne({ meetingCode: code, status: 'active' });
        if (!meeting) {
          ack?.({ ok: false, error: 'Meeting is not active.' });
          return;
        }

        const participant = await MeetingParticipant.findOne({
          meeting: meeting._id,
          user: socket.user._id,
          status: 'joined'
        });
        if (!participant) {
          ack?.({ ok: false, error: 'Only joined participants can chat.' });
          return;
        }

        if (participant.role === 'participant' && !meeting.permissions?.allowParticipantChat) {
          ack?.({ ok: false, error: 'Chat is disabled by the host.' });
          return;
        }

        const cleanContent = sanitizeSocketText(payload?.content, 2000);
        if (!cleanContent) {
          ack?.({ ok: false, error: 'Message cannot be empty.' });
          return;
        }

        const messageDoc = await MeetingMessage.create({
          meeting: meeting._id,
          sender: socket.user._id,
          senderName: socket.user.name,
          senderUsername: socket.user.username,
          senderAvatar: socket.user.avatar || '',
          type: 'text',
          content: cleanContent
        });

        meeting.lastActivityAt = new Date();
        await meeting.save();

        io.to(`meeting:${code}`).emit('meeting:chat_message', {
          meetingCode: code,
          message: messageDoc
        });
        ack?.({ ok: true, message: messageDoc });
      } catch {
        ack?.({ ok: false, error: 'Failed to send chat message.' });
      }
    });

    socket.on('meeting:reaction', async (payload = {}, ack) => {
      try {
        if (!requireAuthMeeting(ack)) return;
        const code = String(payload?.meetingCode || '').trim().toLowerCase();
        if (!socket.data.activeMeetings.has(code)) return;

        const emoji = sanitizeSocketText(payload?.emoji, 12);
        if (!emoji) return;

        io.to(`meeting:${code}`).emit('meeting:reaction', {
          meetingCode: code,
          userId: socket.user._id.toString(),
          userName: socket.user.name,
          emoji,
          timestamp: Date.now()
        });
        ack?.({ ok: true });
      } catch {}
    });

    socket.on('meeting:heartbeat', async (payload = {}) => {
      if (!socket.user) return;
      const code = String(payload?.meetingCode || '').trim().toLowerCase();
      if (!socket.data.activeMeetings.has(code)) return;

      const meeting = await Meeting.findOne({ meetingCode: code, status: 'active' }).select('_id');
      if (!meeting) return;

      await Promise.all([
        MeetingParticipant.updateOne(
          { meeting: meeting._id, user: socket.user._id, socketId: socket.id },
          { $set: { lastHeartbeatAt: new Date() } }
        ),
        Meeting.updateOne({ _id: meeting._id }, { $set: { lastActivityAt: new Date() } })
      ]).catch(() => {});
    });

    const handleLeaveRoomSocket = async (code) => {
      if (!socket.user || !code) return;
      socket.leave(`meeting:${code}`);
      socket.data.activeMeetings.delete(code);

      const meeting = await Meeting.findOne({ meetingCode: code }).select('_id meetingCode');
      if (!meeting) return;

      // Only clear if this exact socket is still registered on the participant (prevents refresh race!)
      const cleared = await MeetingParticipant.findOneAndUpdate(
        { meeting: meeting._id, user: socket.user._id, socketId: socket.id },
        {
          $set: {
            socketId: '',
            screenSharing: false,
            isSpeaking: false,
            lastHeartbeatAt: new Date()
          }
        },
        { new: true }
      );

      if (cleared) {
        socket.to(`meeting:${code}`).emit('meeting:peer_socket_disconnected', {
          meetingCode: code,
          userId: socket.user._id.toString()
        });
      }
    };

    socket.on('meeting:leave_room', async (payload = {}) => {
      const code = String(payload?.meetingCode || '').trim().toLowerCase();
      await handleLeaveRoomSocket(code);
    });

    socket.on('disconnect', async (reason) => {
      const rooms = Array.from(socket.data.activeMeetings || []);
      for (const code of rooms) {
        await handleLeaveRoomSocket(code).catch(() => {});
      }
      logger.debug(`Socket disconnected [${socket.id}] - Reason: ${reason}`);
    });
  });

  logger.info('Socket.IO real-time notification & meeting signaling engine initialized.');
  return io;
};

const getIO = () => io;

const emitToUser = (userId, event, data) => {
  if (!io || !userId) return;
  const userRoom = `user:${userId.toString()}`;
  io.to(userRoom).emit(event, data);
};

const emitToContent = (contentKey, event, data) => {
  if (!io || !contentKey) return;
  io.to(`content:${contentKey}`).emit(event, data);
};

const emitToMeeting = (meetingCode, event, data) => {
  if (!io || !meetingCode) return;
  io.to(`meeting:${String(meetingCode).trim().toLowerCase()}`).emit(event, data);
};

const emitGlobal = (event, data) => {
  if (!io) return;
  io.emit(event, data);
};

module.exports = {
  initSocket,
  getIO,
  emitToUser,
  emitToContent,
  emitToMeeting,
  emitGlobal
};
