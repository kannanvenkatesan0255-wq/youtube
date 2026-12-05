/**
 * @username Mention Parsing, Validation & Notification Service
 * Extracts valid @username mentions (ignoring emails), verifies active registered users,
 * stores CommentMention records, and dispatches deduplicated notifications.
 */
const User = require('../models/User');
const CommentMention = require('../models/CommentMention');
const Notification = require('../models/Notification');
const { NOTIFICATION_TYPES } = require('../constants/appConstants');
const { createNotification } = require('./notification.service');

/**
 * Extract candidate @username tokens while avoiding email addresses and ordinary text
 */
const extractMentionTokens = (text) => {
  if (!text || typeof text !== 'string') return [];

  const regex = /(^|[\s([{"'])@([a-zA-Z0-9_]{3,30})\b/g;
  const found = new Map();
  let match;

  while ((match = regex.exec(text)) !== null) {
    const username = match[2].toLowerCase();
    const prefixLen = match[1] ? match[1].length : 0;
    const startIndex = match.index + prefixLen;
    const endIndex = startIndex + username.length + 1;

    if (!found.has(username)) {
      found.set(username, { username, startIndex, endIndex });
    }
  }

  return Array.from(found.values());
};

/**
 * Validate mentioned usernames against registered active users, save CommentMention links,
 * and dispatch deduplicated mention notifications respecting user notification preferences.
 */
const processCommentMentions = async ({
  commentId,
  text,
  actorUser,
  actorChannelId = null,
  contentType = 'Video',
  contentId
}) => {
  const tokens = extractMentionTokens(text);
  if (tokens.length === 0) return [];

  const candidateUsernames = tokens.map((t) => t.username);
  const validUsers = await User.find({
    username: { $in: candidateUsernames },
    accountStatus: 'active'
  })
    .select('_id username name notificationPreferences')
    .lean();

  if (validUsers.length === 0) return [];

  const userMap = new Map(validUsers.map((u) => [u.username.toLowerCase(), u]));
  const verifiedMentions = [];

  for (const tok of tokens) {
    const mentionedUser = userMap.get(tok.username);
    if (!mentionedUser) continue;

    verifiedMentions.push({
      user: mentionedUser._id,
      username: mentionedUser.username
    });

    const isSelfMention = mentionedUser._id.toString() === actorUser._id.toString();

    // Upsert CommentMention without duplicating
    const existingMention = await CommentMention.findOne({
      comment: commentId,
      mentionedUser: mentionedUser._id
    }).lean();

    if (!existingMention) {
      const prefersMentions = mentionedUser.notificationPreferences?.commentMentions !== false;
      const shouldNotify = !isSelfMention && prefersMentions;

      await CommentMention.create({
        comment: commentId,
        mentionedUser: mentionedUser._id,
        mentionedBy: actorUser._id,
        username: mentionedUser.username,
        startIndex: tok.startIndex,
        endIndex: tok.endIndex,
        notificationSent: shouldNotify
      }).catch(() => {});

      if (shouldNotify) {
        // Double check Notification uniqueness for same mention event
        const dupNotif = await Notification.findOne({
          recipient: mentionedUser._id,
          type: NOTIFICATION_TYPES.COMMENT_MENTION,
          comment: commentId
        }).lean();

        if (!dupNotif) {
          const linkBase = contentType === 'Short' ? `/shorts/${contentId}` : `/watch/${contentId}`;
          await createNotification({
            recipient: mentionedUser._id,
            sender: actorUser._id,
            channel: actorChannelId,
            type: NOTIFICATION_TYPES.COMMENT_MENTION,
            contentType,
            contentId,
            video: contentType === 'Video' ? contentId : null,
            short: contentType === 'Short' ? contentId : null,
            comment: commentId,
            message: `${actorUser.name || actorUser.username} mentioned you in a comment: "${text.slice(0, 50)}${text.length > 50 ? '...' : ''}"`,
            link: `${linkBase}?commentId=${commentId}`
          });
        }
      }
    }
  }

  return verifiedMentions;
};

module.exports = {
  extractMentionTokens,
  processCommentMentions
};
