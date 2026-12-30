/**
 * Like / Dislike Model
 * VidTube Platform Architecture
 */
const mongoose = require('mongoose');
const { LIKE_TYPES } = require('../constants/appConstants');

const likeSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    video: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Video',
      index: true
    },
    short: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Short',
      index: true
    },
    comment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Comment',
      index: true
    },
    contentId: {
      type: mongoose.Schema.Types.ObjectId,
      index: true
    },
    contentType: {
      type: String,
      enum: ['Video', 'Short', 'Comment', 'video', 'short', 'comment'],
      index: true
    },
    type: {
      type: String,
      enum: Object.values(LIKE_TYPES),
      default: LIKE_TYPES.LIKE,
      required: true
    }
  },
  {
    timestamps: true
  }
);

// Partial unique indexes prevent duplicate reactions without colliding when optional target fields are omitted
likeSchema.index(
  { user: 1, video: 1 },
  { unique: true, partialFilterExpression: { video: { $type: 'objectId' } } }
);
likeSchema.index(
  { user: 1, short: 1 },
  { unique: true, partialFilterExpression: { short: { $type: 'objectId' } } }
);
likeSchema.index(
  { user: 1, comment: 1 },
  { unique: true, partialFilterExpression: { comment: { $type: 'objectId' } } }
);
likeSchema.index(
  { user: 1, contentId: 1, contentType: 1 },
  {
    unique: true,
    partialFilterExpression: {
      contentId: { $type: 'objectId' },
      contentType: { $type: 'string' }
    }
  }
);

const Like = mongoose.models.Like || mongoose.model('Like', likeSchema);
module.exports = Like;

