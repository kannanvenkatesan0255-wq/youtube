/**
 * Client Socket.IO Real-Time Service
 * VidTube Platform Architecture - Real-Time Comments, Reactions, Moderation & Notifications
 */
import { io } from 'socket.io-client';

let socket = null;

const getSocketUrl = () => {
  return (
    import.meta.env.VITE_SOCKET_URL ||
    (import.meta.env.VITE_API_URL ? import.meta.env.VITE_API_URL.replace(/\/api$/, '') : null) ||
    (import.meta.env.VITE_API_BASE_URL ? import.meta.env.VITE_API_BASE_URL.replace(/\/api$/, '') : null) ||
    'http://localhost:5000'
  );
};

export const socketService = {
  /**
   * Connect socket using current JWT token (or guest for public content rooms)
   */
  connect: (token = null) => {
    if (socket && socket.connected) return socket;

    if (!socket) {
      socket = io(getSocketUrl(), {
        withCredentials: true,
        auth: token ? { token } : undefined,
        transports: ['websocket', 'polling'],
        reconnectionAttempts: 5,
        reconnectionDelay: 2000
      });

      socket.on('connect', () => {
        console.debug('[VidTube Socket] Connected:', socket.id);
      });

      socket.on('connect_error', (err) => {
        console.debug('[VidTube Socket] Connection notice:', err.message);
      });
    }

    return socket;
  },

  disconnect: () => {
    if (socket) {
      socket.disconnect();
      socket = null;
    }
  },

  getSocket: () => socket,

  isConnected: () => Boolean(socket && socket.connected),

  // Notifications
  onNotification: (callback) => {
    if (!socket) return () => {};
    socket.on('new_notification', callback);
    return () => socket?.off('new_notification', callback);
  },

  offNotification: (callback) => {
    if (!socket) return;
    if (callback) socket.off('new_notification', callback);
    else socket.off('new_notification');
  },

  // Content rooms (Video:ID / Short:ID)
  joinContent: (contentKey) => {
    const s = socketService.connect();
    if (s) s.emit('join_content', contentKey);
  },

  leaveContent: (contentKey) => {
    if (socket) socket.emit('leave_content', contentKey);
  },

  joinContentRoom: (contentType, contentId) => {
    if (!contentType || !contentId) return;
    const normalized = contentType.toLowerCase() === 'short' ? 'Short' : 'Video';
    socketService.joinContent(`${normalized}:${contentId}`);
  },

  leaveContentRoom: (contentType, contentId) => {
    if (!contentType || !contentId) return;
    const normalized = contentType.toLowerCase() === 'short' ? 'Short' : 'Video';
    socketService.leaveContent(`${normalized}:${contentId}`);
  },

  // Comment real-time events
  onCommentAdded: (cb) => {
    const s = socketService.connect();
    s?.on('new_comment', cb);
    return () => s?.off('new_comment', cb);
  },

  offCommentAdded: (cb) => {
    if (cb) socket?.off('new_comment', cb);
    else socket?.off('new_comment');
  },

  onReplyAdded: (cb) => {
    const s = socketService.connect();
    s?.on('new_reply', cb);
    return () => s?.off('new_reply', cb);
  },

  onCommentUpdated: (cb) => {
    const s = socketService.connect();
    s?.on('comment_updated', cb);
    return () => s?.off('comment_updated', cb);
  },

  onCommentDeleted: (cb) => {
    const s = socketService.connect();
    s?.on('comment_deleted', cb);
    return () => s?.off('comment_deleted', cb);
  },

  onCommentReactionUpdated: (cb) => {
    const s = socketService.connect();
    s?.on('comment_reaction_updated', cb);
    return () => s?.off('comment_reaction_updated', cb);
  },

  onCommentModerated: (cb) => {
    const s = socketService.connect();
    s?.on('comment_moderated', cb);
    return () => s?.off('comment_moderated', cb);
  }
};

export default socketService;
