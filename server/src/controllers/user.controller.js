/**
 * User Account & Profile Controller
 * VidTube Platform Architecture - Phase 2
 */
const User = require('../models/User');
const Channel = require('../models/Channel');
const { ApiError } = require('../utils/apiError');
const { ApiResponse } = require('../utils/apiResponse');
const { logger } = require('../utils/logger');

/**
 * @route   GET /api/users/profile
 * @desc    Fetch authenticated user's profile and channel
 * @access  Private
 */
const getProfile = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).populate('channel');
    return res.status(200).json(
      ApiResponse.success({ user, channel: user.channel })
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PATCH /api/users/profile
 * @desc    Update permitted profile fields (Name, Username)
 * @access  Private
 */
const updateProfile = async (req, res, next) => {
  try {
    const {
      name,
      username,
      preferredLanguage,
      publicLocation,
      showLocationPublicly,
      notificationPreferences,
      autoplayNext
    } = req.body;
    const user = await User.findById(req.user._id);

    if (!user) {
      return next(new ApiError(404, 'User not found.'));
    }

    // Check if new username is already taken by another account
    if (username && username !== user.username) {
      const existing = await User.findOne({ username });
      if (existing) {
        return next(new ApiError(409, 'Username is already taken by another creator.'));
      }
      user.username = username;
    }

    if (name) {
      user.name = name;
    }

    if (preferredLanguage !== undefined) {
      user.preferredLanguage = preferredLanguage;
    }

    if (publicLocation !== undefined) {
      user.publicLocation = publicLocation;
    }

    if (showLocationPublicly !== undefined) {
      user.showLocationPublicly = showLocationPublicly;
    }

    if (typeof autoplayNext === 'boolean') {
      user.autoplayNext = autoplayNext;
    }

    if (notificationPreferences && typeof notificationPreferences === 'object') {
      user.notificationPreferences = {
        commentReplies:
          typeof notificationPreferences.commentReplies === 'boolean'
            ? notificationPreferences.commentReplies
            : user.notificationPreferences?.commentReplies ?? true,
        commentMentions:
          typeof notificationPreferences.commentMentions === 'boolean'
            ? notificationPreferences.commentMentions
            : user.notificationPreferences?.commentMentions ?? true,
        commentLikes:
          typeof notificationPreferences.commentLikes === 'boolean'
            ? notificationPreferences.commentLikes
            : user.notificationPreferences?.commentLikes ?? true
      };
    }

    await user.save();

    // Also synchronize Channel name and handle
    if (user.channel) {
      await Channel.findByIdAndUpdate(user.channel, {
        ...(name && { name }),
        ...(username && { handle: `@${username}` })
      });
    }

    const updatedUser = await User.findById(user._id).populate('channel');

    logger.info(`Profile updated for user: ${user.username}`);

    return res.status(200).json(
      ApiResponse.success(
        { user: updatedUser, channel: updatedUser.channel },
        'Profile updated successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/users/change-password
 * @desc    Change password after verifying current password
 * @access  Private
 */
const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    const user = await User.findById(req.user._id).select('+passwordHash');

    if (!user) {
      return next(new ApiError(404, 'User not found.'));
    }

    // Verify current password if user already has a local passwordHash; allow Google-only accounts to set an initial password
    if (user.passwordHash) {
      if (!currentPassword) {
        return next(new ApiError(400, 'Current password is required.'));
      }
      const isMatch = await user.isPasswordCorrect(currentPassword);
      if (!isMatch) {
        return next(new ApiError(400, 'Current password entered is incorrect.'));
      }
    }

    // Set new password (pre-save hook hashes it)
    user.passwordHash = newPassword;
    await user.save();

    // Revoke other active sessions upon password change while preserving current session
    const { UserSession } = require('../models/UserSession');
    await UserSession.updateMany(
      {
        user: user._id,
        isRevoked: false,
        ...(req.sessionId ? { sessionId: { $ne: req.sessionId } } : {})
      },
      { $set: { isRevoked: true, revokedAt: new Date(), revokedReason: 'Password changed' } }
    );

    logger.info(`Password changed for user: ${user.username}`);

    return res.status(200).json(
      ApiResponse.success(null, 'Password changed successfully.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PATCH /api/users/avatar
 * @desc    Update user profile picture URL
 * @access  Private
 */
const updateAvatar = async (req, res, next) => {
  try {
    const { avatarUrl } = req.body;

    if (!avatarUrl || typeof avatarUrl !== 'string' || !avatarUrl.startsWith('http')) {
      return next(new ApiError(400, 'A valid image URL is required.'));
    }

    const user = await User.findById(req.user._id);
    user.avatar = avatarUrl.trim();
    await user.save();

    // Also update channel avatar
    if (user.channel) {
      await Channel.findByIdAndUpdate(user.channel, { avatar: avatarUrl.trim() });
    }

    const updatedUser = await User.findById(user._id).populate('channel');

    logger.info(`Avatar updated for user: ${user.username}`);

    return res.status(200).json(
      ApiResponse.success(
        { user: updatedUser, channel: updatedUser.channel },
        'Profile picture updated successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PATCH /api/users/theme
 * @desc    Update theme mode (auto/manual) and/or manual themePreference (light/dark)
 * @access  Private
 */
const updateThemePreference = async (req, res, next) => {
  try {
    const { themeMode, themePreference } = req.body;
    const { computeIstTheme } = require('../services/theme.service');
    const user = await User.findById(req.user._id).populate('channel');

    if (!user) {
      return next(new ApiError(404, 'User not found.'));
    }

    if (themeMode === 'auto') {
      user.themeMode = 'auto';
      // Optional immediate preference stay untouched or preserve until next login as required;
      // also return current IST preview so frontend knows what next login will compute.
    } else if (themeMode === 'manual' || themePreference !== undefined) {
      user.themeMode = 'manual';
      if (themePreference) {
        user.themePreference = themePreference;
      }
    }

    await user.save();
    const istPreview = computeIstTheme();

    return res.status(200).json(
      ApiResponse.success(
        {
          user,
          theme: {
            themeMode: user.themeMode,
            themePreference: user.themePreference,
            lastAutomaticThemeUpdate: user.lastAutomaticThemeUpdate,
            istPreviewTheme: istPreview.theme,
            timezone: 'Asia/Kolkata'
          }
        },
        user.themeMode === 'auto'
          ? 'Automatic IST theme mode enabled. Theme will recalculate automatically on your next login.'
          : `Theme preference saved as ${user.themePreference} (manual mode).`
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PATCH /api/users/security-contact
 * @desc    Update verified phone fallback setting or preferred OTP channel
 * @access  Private
 */
const updateSecurityContact = async (req, res, next) => {
  try {
    const { preferredOtpChannel, phoneNumber } = req.body;
    const user = await User.findById(req.user._id).populate('channel');

    if (!user) {
      return next(new ApiError(404, 'User not found.'));
    }

    if (phoneNumber !== undefined) {
      const cleaned = String(phoneNumber || '').trim();
      if (cleaned && !/^\+?[1-9]\d{7,15}$/.test(cleaned)) {
        return next(new ApiError(400, 'Please enter a valid international phone number (e.g. +919876543210).'));
      }
      if (cleaned !== user.phoneNumber) {
        user.phoneNumber = cleaned;
        // Never blindly mark an unverified user-supplied mobile number as verified
        user.isPhoneVerified = false;
      }
    }

    if (preferredOtpChannel !== undefined) {
      if (!['email', 'sms'].includes(preferredOtpChannel)) {
        return next(new ApiError(400, 'preferredOtpChannel must be email or sms.'));
      }
      if (preferredOtpChannel === 'sms' && (!user.phoneNumber || !user.isPhoneVerified)) {
        return next(new ApiError(400, 'Verify a mobile number before setting SMS as your primary OTP method.'));
      }
      user.preferredOtpChannel = preferredOtpChannel;
    }

    await user.save();

    return res.status(200).json(
      ApiResponse.success({ user }, 'Security contact preferences updated.')
    );
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getProfile,
  updateProfile,
  changePassword,
  updateAvatar,
  updateThemePreference,
  updateSecurityContact
};
