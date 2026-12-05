/**
 * Comment Edit History Model
 * Immutable audit history of every edit made to a comment or reply
 */
const mongoose = require('mongoose');

const commentEditHistorySchema = new mongoose.Schema(
  {
    comment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Comment',
      required: true,
      index: true
    },
    editor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    previousText: {
      type: String,
      required: true
    },
    updatedText: {
      type: String,
      required: true
    },
    version: {
      type: Number,
      required: true
    },
    editedAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: false
  }
);

commentEditHistorySchema.index({ comment: 1, version: -1 });

const CommentEditHistory =
  mongoose.models.CommentEditHistory ||
  mongoose.model('CommentEditHistory', commentEditHistorySchema);

module.exports = CommentEditHistory;
