/**
 * Comment Mention Model
 * Tracks validated @username mentions inside comments and replies
 */
const mongoose = require('mongoose');

const commentMentionSchema = new mongoose.Schema(
  {
    comment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Comment',
      required: true,
      index: true
    },
    mentionedUser: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    mentionedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    username: {
      type: String,
      required: true,
      lowercase: true,
      trim: true
    },
    startIndex: {
      type: Number,
      default: 0
    },
    endIndex: {
      type: Number,
      default: 0
    },
    notificationSent: {
      type: Boolean,
      default: false
    }
  },
  {
    timestamps: true
  }
);

commentMentionSchema.index({ comment: 1, mentionedUser: 1 }, { unique: true });

const CommentMention =
  mongoose.models.CommentMention ||
  mongoose.model('CommentMention', commentMentionSchema);

module.exports = CommentMention;
