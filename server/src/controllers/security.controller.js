/**
 * Account Security Dashboard Controller
 * Exposes login history, trusted devices, active sessions, and security activity logs
 */
const { config } = require('../config/env');
const { ApiError } = require('../utils/apiError');
const { ApiResponse } = require('../utils/apiResponse');
const { clearTokenCookies } = require('../utils/token');
const { LoginActivity } = require('../models/LoginActivity');
const { TrustedDevice } = require('../models/TrustedDevice');
const { UserSession } = require('../models/UserSession');
const { TRUST_COOKIE_NAME, hashValue } = require('../services/security.service');
const { computeIstTheme } = require('../services/theme.service');
const { getSmsProviderStatus, maskPhoneNumber } = require('../services/sms.service');

/**
 * @route   GET /api/security/overview
 * @desc    Security summary, current IST theme info, contact methods, and counts
 * @access  Private
 */
const getSecurityOverview = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const [
      activeSessionsCount,
      trustedDevicesCount,
      failedLogins30d,
      otpChallenges30d,
      lastLogin,
      lastFailedLogin
    ] = await Promise.all([
      UserSession.countDocuments({ user: userId, isRevoked: false, expiresAt: { $gt: now } }),
      TrustedDevice.countDocuments({ user: userId, isRevoked: false, expiresAt: { $gt: now } }),
      LoginActivity.countDocuments({
        user: userId,
        status: { $in: ['failed', 'otp_failed', 'blocked'] },
        loginAt: { $gte: thirtyDaysAgo }
      }),
      LoginActivity.countDocuments({
        user: userId,
        otpStatus: { $in: ['pending', 'verified', 'failed', 'expired'] },
        loginAt: { $gte: thirtyDaysAgo }
      }),
      LoginActivity.findOne({ user: userId, status: { $in: ['success', 'otp_verified'] } })
        .sort({ loginAt: -1 })
        .lean(),
      LoginActivity.findOne({ user: userId, status: { $in: ['failed', 'otp_failed'] } })
        .sort({ loginAt: -1 })
        .lean()
    ]);

    const istStatus = computeIstTheme();
    const smsStatus = getSmsProviderStatus();

    return res.status(200).json(
      ApiResponse.success(
        {
          metrics: {
            activeSessionsCount,
            trustedDevicesCount,
            failedLogins30d,
            otpChallenges30d
          },
          theme: {
            themePreference: req.user.themePreference || 'dark',
            themeMode: req.user.themeMode || 'auto',
            lastAutomaticThemeUpdate: req.user.lastAutomaticThemeUpdate || null,
            currentIstTheme: istStatus.theme,
            istHour: istStatus.istHour,
            istMinute: istStatus.istMinute,
            timezone: istStatus.timezone
          },
          verificationContacts: {
            email: req.user.email,
            isEmailVerified: Boolean(req.user.isEmailVerified),
            phoneNumberMasked: req.user.phoneNumber ? maskPhoneNumber(req.user.phoneNumber) : '',
            isPhoneVerified: Boolean(req.user.isPhoneVerified),
            preferredOtpChannel: req.user.preferredOtpChannel || 'email',
            smsProvider: smsStatus
          },
          lastSuccessfulLogin: lastLogin,
          lastFailedAttempt: lastFailedLogin,
          currentSessionId: req.sessionId || null,
          trustedDeviceTtlDays: config.security.trustedDeviceTtlDays,
          locationDisclaimer:
            'City, state, and country shown in security logs are approximate estimates derived from your public IP address — not exact GPS coordinates.'
        },
        'Security overview retrieved.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/security/login-history
 * @desc    Paginated login history for the signed-in user
 * @access  Private
 */
const getLoginHistory = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 15));
    const statusFilter = req.query.status;

    const query = { user: req.user._id };
    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'security_events') {
        query.status = { $in: ['failed', 'otp_required', 'otp_failed', 'otp_verified', 'blocked'] };
      } else {
        query.status = statusFilter;
      }
    }

    const [items, total] = await Promise.all([
      LoginActivity.find(query)
        .sort({ loginAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      LoginActivity.countDocuments(query)
    ]);

    return res.status(200).json(
      ApiResponse.success(
        {
          items,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit))
          }
        },
        'Login history retrieved.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/security/trusted-devices
 * @desc    List active & recently revoked trusted devices for current user
 * @access  Private
 */
const getTrustedDevices = async (req, res, next) => {
  try {
    const cookieToken = req.cookies?.[TRUST_COOKIE_NAME] || '';
    const currentHash = cookieToken
      ? hashValue(config.security.deviceTrustSecret, cookieToken)
      : null;

    const devices = await TrustedDevice.find({ user: req.user._id })
      .select('+tokenHash')
      .sort({ isRevoked: 1, lastActiveAt: -1 })
      .lean();

    const formatted = devices.map((d) => {
      const isCurrent = Boolean(currentHash && d.tokenHash === currentHash);
      const isExpired = new Date(d.expiresAt) <= new Date();
      return {
        _id: d._id,
        deviceName: d.deviceName,
        browserName: d.browserName,
        browserVersion: d.browserVersion,
        os: d.os,
        deviceType: d.deviceType,
        deviceModel: d.deviceModel,
        ipAddress: d.ipAddress,
        location: d.location,
        trustedAt: d.trustedAt,
        lastActiveAt: d.lastActiveAt,
        expiresAt: d.expiresAt,
        isRevoked: d.isRevoked,
        revokedAt: d.revokedAt,
        isExpired,
        isCurrent
      };
    });

    return res.status(200).json(
      ApiResponse.success({ devices: formatted }, 'Trusted devices retrieved.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   DELETE /api/security/trusted-devices/:deviceId
 * @desc    Revoke a single trusted device (strictly scoped to authenticated user)
 * @access  Private
 */
const revokeTrustedDevice = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const device = await TrustedDevice.findOne({ _id: deviceId, user: req.user._id }).select(
      '+tokenHash'
    );

    if (!device) {
      return next(new ApiError(404, 'Trusted device not found for your account.'));
    }

    if (!device.isRevoked) {
      device.isRevoked = true;
      device.revokedAt = new Date();
      await device.save();
    }

    const cookieToken = req.cookies?.[TRUST_COOKIE_NAME] || '';
    if (
      cookieToken &&
      hashValue(config.security.deviceTrustSecret, cookieToken) === device.tokenHash
    ) {
      res.clearCookie(TRUST_COOKIE_NAME, {
        httpOnly: true,
        secure: config.isProduction,
        sameSite: config.isProduction ? 'none' : 'lax',
        path: '/api/auth'
      });
    }

    return res.status(200).json(
      ApiResponse.success({ deviceId: device._id, isRevoked: true }, 'Trusted device revoked.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   DELETE /api/security/trusted-devices
 * @desc    Revoke all trusted devices for authenticated user
 * @access  Private
 */
const revokeAllTrustedDevices = async (req, res, next) => {
  try {
    const result = await TrustedDevice.updateMany(
      { user: req.user._id, isRevoked: false },
      { $set: { isRevoked: true, revokedAt: new Date() } }
    );

    res.clearCookie(TRUST_COOKIE_NAME, {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: config.isProduction ? 'none' : 'lax',
      path: '/api/auth'
    });

    return res.status(200).json(
      ApiResponse.success(
        { revokedCount: result.modifiedCount || 0 },
        'All trusted devices have been revoked.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/security/sessions
 * @desc    List active sessions for the current user
 * @access  Private
 */
const getActiveSessions = async (req, res, next) => {
  try {
    const now = new Date();
    const sessions = await UserSession.find({
      user: req.user._id,
      isRevoked: false,
      expiresAt: { $gt: now }
    })
      .sort({ lastActiveAt: -1 })
      .lean();

    const formatted = sessions.map((s) => ({
      ...s,
      isCurrent: Boolean(req.sessionId && s.sessionId === req.sessionId)
    }));

    return res.status(200).json(
      ApiResponse.success(
        { sessions: formatted, currentSessionId: req.sessionId || null },
        'Active sessions retrieved.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   DELETE /api/security/sessions/:sessionId
 * @desc    Revoke a specific active session (immediately rejects its JWT)
 * @access  Private
 */
const revokeSingleSession = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const session = await UserSession.findOne({ sessionId, user: req.user._id });

    if (!session) {
      return next(new ApiError(404, 'Active session not found for your account.'));
    }

    if (!session.isRevoked) {
      session.isRevoked = true;
      session.revokedAt = new Date();
      session.revokedReason = 'Revoked by user from Security Dashboard';
      await session.save();
    }

    const isCurrent = Boolean(req.sessionId && session.sessionId === req.sessionId);
    if (isCurrent) {
      req.user.refreshToken = undefined;
      await req.user.save({ validateBeforeSave: false });
      clearTokenCookies(res);
    }

    return res.status(200).json(
      ApiResponse.success(
        { sessionId: session.sessionId, revoked: true, isCurrent },
        isCurrent ? 'Current session signed out.' : 'Session revoked successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/security/sessions/revoke-others
 * @desc    Sign out from all other devices while keeping the current session active
 * @access  Private
 */
const revokeOtherSessions = async (req, res, next) => {
  try {
    const filter = {
      user: req.user._id,
      isRevoked: false
    };
    if (req.sessionId) {
      filter.sessionId = { $ne: req.sessionId };
    }

    const result = await UserSession.updateMany(filter, {
      $set: {
        isRevoked: true,
        revokedAt: new Date(),
        revokedReason: 'Signed out all other devices by user'
      }
    });

    return res.status(200).json(
      ApiResponse.success(
        { revokedCount: result.modifiedCount || 0 },
        'Signed out from all other devices successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getSecurityOverview,
  getLoginHistory,
  getTrustedDevices,
  revokeTrustedDevice,
  revokeAllTrustedDevices,
  getActiveSessions,
  revokeSingleSession,
  revokeOtherSessions
};
