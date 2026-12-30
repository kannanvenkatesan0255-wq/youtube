/**
 * Channel Routes
 * VidTube Platform Architecture - Phase 6 Engagement Engine
 */
const { Router } = require('express');
const mongoose = require('mongoose');
const {
  subscribeToChannel,
  unsubscribeFromChannel,
  getSubscriptionStatus,
  getChannelSubscribers
} = require('../controllers/subscription.controller');
const { validateChannelIdParam } = require('../validators/subscription.validator');
const { requireAuth, optionalAuth } = require('../middleware/auth.middleware');
const Channel = require('../models/Channel');
const Video = require('../models/Video');
const { ApiError } = require('../utils/apiError');
const { ApiResponse } = require('../utils/apiResponse');
const { sanitizeVideoListingList } = require('../services/entitlement.service');

const router = Router();

// Channel Subscription Endpoints
router.post(
  '/:channelId/subscribe',
  requireAuth,
  validateChannelIdParam,
  subscribeToChannel
);

router.delete(
  '/:channelId/subscribe',
  requireAuth,
  validateChannelIdParam,
  unsubscribeFromChannel
);

router.get(
  '/:channelId/subscription-status',
  optionalAuth,
  validateChannelIdParam,
  getSubscriptionStatus
);

router.get(
  '/:channelId/subscribers',
  validateChannelIdParam,
  getChannelSubscribers
);

// Channel Profile Information
router.get('/:channelId', async (req, res, next) => {
  try {
    const { channelId } = req.params;
    let channel = null;

    if (channelId.startsWith('@')) {
      channel = await Channel.findOne({ handle: channelId.toLowerCase() })
        .populate('owner', 'name username avatar publicLocation showLocationPublicly');
    } else if (mongoose.isValidObjectId(channelId)) {
      channel = await Channel.findById(channelId)
        .populate('owner', 'name username avatar publicLocation showLocationPublicly');
    } else {
      channel = await Channel.findOne({ handle: `@${channelId.toLowerCase()}` })
        .populate('owner', 'name username avatar publicLocation showLocationPublicly');
    }

    if (!channel) {
      return next(new ApiError(404, 'Channel not found.'));
    }

    if (channel.status === 'suspended') {
      return next(new ApiError(403, 'This channel has been suspended.'));
    }

    const videos = await Video.find({
      channel: channel._id,
      visibility: 'public',
      processingStatus: 'ready',
      moderationStatus: { $ne: 'removed' }
    })
      .sort({ createdAt: -1 })
      .limit(24)
      .lean();

    const safeVideos = sanitizeVideoListingList(videos);

    const channelObj = channel.toObject();
    if (channelObj.owner) {
      channelObj.owner = {
        _id: channelObj.owner._id,
        name: channelObj.owner.name,
        username: channelObj.owner.username,
        avatar: channelObj.owner.avatar,
        publicLocation:
          channelObj.owner.showLocationPublicly === true && channelObj.owner.publicLocation
            ? channelObj.owner.publicLocation
            : null
      };
    }

    return res.status(200).json(ApiResponse.success({ ...channelObj, videos: safeVideos }));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
