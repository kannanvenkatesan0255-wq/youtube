/**
 * Comments API Service
 * VidTube Platform Architecture - Multilingual Commenting, Anti-Spam & Moderation
 */
import api from './api';

export const commentService = {
  /**
   * Fetch supported languages and public translation/CAPTCHA capabilities
   */
  getLanguagesConfig: () => {
    return api.get('/comments/languages');
  },

  /**
   * Search active users for @username mention autocomplete
   */
  searchMentionUsers: (q, limit = 6) => {
    return api.get('/comments/mentions/search', { params: { q, limit } });
  },

  /**
   * Verify CAPTCHA challenge token on backend
   */
  verifyCaptcha: (captchaToken) => {
    return api.post('/comments/captcha/verify', { captchaToken });
  },

  /**
   * Get paginated comments for Video or Short with sorting
   * @param {string} contentType - 'Video' or 'Short'
   * @param {string} contentId
   * @param {object} params - { page, limit, sort: 'most_relevant' | 'most_liked' | 'newest' | 'oldest' }
   */
  getComments: (contentType, contentId, params = {}) => {
    return api.get(`/comments/${contentType.toLowerCase()}/${contentId}`, { params });
  },

  /**
   * Create top-level comment (accepts string text or { text, captchaToken })
   */
  createComment: (contentType, contentId, payload) => {
    const body = typeof payload === 'string' ? { text: payload } : payload;
    return api.post(`/comments/${contentType.toLowerCase()}/${contentId}`, body);
  },

  /**
   * Reply to an existing comment (accepts string text or { text, captchaToken })
   */
  replyToComment: (commentId, payload) => {
    const body = typeof payload === 'string' ? { text: payload } : payload;
    return api.post(`/comments/${commentId}/replies`, body);
  },

  /**
   * Get replies for a parent comment
   */
  getReplies: (commentId, params = {}) => {
    return api.get(`/comments/${commentId}/replies`, { params });
  },

  /**
   * Compatibility alias used by ShortsCommentsDrawer
   */
  getCommentReplies: (commentId, params = {}) => {
    return api.get(`/comments/${commentId}/replies`, { params });
  },

  /**
   * Update existing comment text (supports { text, version } for concurrency check)
   */
  updateComment: (commentId, payload) => {
    const body = typeof payload === 'string' ? { text: payload } : payload;
    return api.patch(`/comments/${commentId}`, body);
  },

  /**
   * Delete comment (soft delete when replies exist)
   */
  deleteComment: (commentId) => {
    return api.delete(`/comments/${commentId}`);
  },

  /**
   * Translate comment or reply via backend provider
   */
  translateComment: (commentId, targetLanguage, options = {}) => {
    return api.post(`/comments/${commentId}/translate`, {
      targetLanguage,
      ...(options.force ? { force: true } : {})
    });
  },

  /**
   * Retrieve edit history (and moderation history for authorized staff)
   */
  getCommentHistory: (commentId) => {
    return api.get(`/comments/${commentId}/history`);
  },

  /**
   * React (like/dislike) to a comment
   */
  reactToComment: (commentId, reaction) => {
    return api.post(`/comments/${commentId}/reaction`, { reaction });
  },

  /**
   * Remove reaction from a comment
   */
  removeCommentReaction: (commentId) => {
    return api.delete(`/engagement/Comment/${commentId}/reaction`);
  }
};

export default commentService;
