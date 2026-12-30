/**
 * Authentication Controller
 * VidTube Platform Architecture - Phase 2
 */
const crypto = require('crypto');
const User = require('../models/User');
const Channel = require('../models/Channel');
const { ApiError } = require('../utils/apiError');
const { ApiResponse } = require('../utils/apiResponse');
const {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  setTokenCookies,
  clearTokenCookies
} = require('../utils/token');
const { sendPasswordResetEmail } = require('../services/email.service');
const { verifyGoogleIdToken, generateUniqueUsername } = require('../services/googleAuth.service');
const { applyLoginThemePreference } = require('../services/theme.service');
const {
  hashValue,
  buildDeviceContext,
  evaluateLoginRisk,
  recordLoginActivity,
  issueTrustedDevice,
  createUserSessionAndTokens,
  createOtpChallenge,
  verifyPendingToken,
  dispatchOtpForChallenge,
  verifyOtpForChallenge
} = require('../services/security.service');
const { PendingLoginVerification } = require('../models/PendingLoginVerification');
const { UserSession } = require('../models/UserSession');
const { config } = require('../config/env');
const { logger } = require('../utils/logger');

/**
 * @route   POST /api/auth/register
 * @desc    Register a new user and auto-create default channel
 * @access  Public
 */
const register = async (req, res, next) => {
  try {
    const { name, username, email, password } = req.body;

    // Check if email already registered
    const existingEmail = await User.findOne({ email });
    if (existingEmail) {
      return next(new ApiError(409, 'An account with this email address already exists.'));
    }

    // Check if username already taken
    const existingUsername = await User.findOne({ username });
    if (existingUsername) {
      return next(new ApiError(409, 'Username is already taken. Please choose another.'));
    }

    const deviceContext = await buildDeviceContext(req);

    // 1. Create User with Smart IST login theme calculation
    const user = new User({
      name,
      username,
      email,
      passwordHash: password,
      themeMode: 'auto'
    });
    const themeMeta = applyLoginThemePreference(user);

    await user.save();

    // 2. Automatically create default Channel for the new user
    const channel = new Channel({
      name: user.name,
      handle: `@${user.username}`,
      owner: user._id,
      description: `Welcome to ${user.name}'s official VidTube channel!`,
      avatar: user.avatar || ''
    });

    await channel.save();

    // Link channel to user
    user.channel = channel._id;

    // 3. Create tracked session, baseline trusted device, and tokens
    const { sessionId, accessToken, refreshToken } = await createUserSessionAndTokens({
      user,
      authMethod: 'password',
      deviceContext
    });
    await issueTrustedDevice({ res, userId: user._id, deviceContext });
    await recordLoginActivity({
      userId: user._id,
      identifierAttempted: email,
      deviceContext,
      status: 'success',
      authMethod: 'password',
      otpStatus: 'not_required',
      deviceTrustStatus: 'newly_trusted',
      sessionId
    });

    // Set secure HttpOnly cookies
    setTokenCookies(res, accessToken, refreshToken);

    logger.success(`User registered: ${user.username} (${user.email}) with channel ${channel.handle}`);

    return res.status(201).json(
      ApiResponse.created(
        {
          user,
          channel,
          accessToken,
          theme: themeMeta
        },
        'Account and channel successfully created.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/login
 * @desc    Authenticate user & return JWT tokens
 * @access  Public
 */
const login = async (req, res, next) => {
  try {
    const { identifier, password, preferredOtpChannel } = req.body;
    const deviceContext = await buildDeviceContext(req);

    // Query user by email OR username (case insensitive)
    const user = await User.findOne({
      $or: [
        { email: identifier.toLowerCase() },
        { username: identifier.toLowerCase() }
      ]
    })
      .select('+passwordHash +refreshToken')
      .populate('channel');

    if (!user) {
      await recordLoginActivity({
        userId: null,
        identifierAttempted: identifier,
        deviceContext,
        status: 'failed',
        authMethod: 'password',
        failureReason: 'Unknown account identifier'
      });
      return next(new ApiError(401, 'Invalid email/username or password.'));
    }

    if (!user.passwordHash) {
      await recordLoginActivity({
        userId: user._id,
        identifierAttempted: identifier,
        deviceContext,
        status: 'failed',
        authMethod: 'password',
        failureReason: 'Google-only account password login attempted'
      });
      return next(
        new ApiError(
          401,
          'This account uses Google Sign-In. Please click "Continue with Google" or use Forgot Password to set a password.'
        )
      );
    }

    // Verify bcrypt password
    const isPasswordMatch = await user.isPasswordCorrect(password);
    if (!isPasswordMatch) {
      await recordLoginActivity({
        userId: user._id,
        identifierAttempted: identifier,
        deviceContext,
        status: 'failed',
        authMethod: 'password',
        failureReason: 'Invalid password'
      });
      return next(new ApiError(401, 'Invalid email/username or password.'));
    }

    // Check account status
    if (user.accountStatus !== 'active') {
      await recordLoginActivity({
        userId: user._id,
        identifierAttempted: identifier,
        deviceContext,
        status: 'blocked',
        authMethod: 'password',
        failureReason: `Account is ${user.accountStatus}`
      });
      return next(
        new ApiError(403, `Your account has been ${user.accountStatus}. Please contact support.`)
      );
    }

    // Risk-based device & approximate location evaluation
    const risk = await evaluateLoginRisk({ user, deviceContext, req });
    if (risk.requiresOtp) {
      const challengePayload = await createOtpChallenge({
        user,
        authMethod: 'password',
        deviceContext,
        riskSignals: risk.riskSignals,
        preferredChannel: preferredOtpChannel
      });

      await recordLoginActivity({
        userId: user._id,
        identifierAttempted: identifier,
        deviceContext,
        status: 'otp_required',
        authMethod: 'password',
        otpStatus: 'pending',
        deviceTrustStatus: risk.deviceTrustStatus,
        riskSignals: risk.riskSignals
      });

      return res.status(200).json(
        ApiResponse.success(
          challengePayload,
          'Additional verification required for unrecognized device or location.'
        )
      );
    }

    // Apply Smart IST theme rule (manual stays manual; auto updates based on Asia/Kolkata clock)
    const themeMeta = applyLoginThemePreference(user);

    // Establish initial baseline trust if first login, otherwise preserve trust
    if (risk.establishBaseline) {
      await issueTrustedDevice({ res, userId: user._id, deviceContext });
    }

    // Create active UserSession and issue sid-scoped JWTs
    const { sessionId, accessToken, refreshToken } = await createUserSessionAndTokens({
      user,
      authMethod: 'password',
      deviceContext
    });

    await recordLoginActivity({
      userId: user._id,
      identifierAttempted: identifier,
      deviceContext,
      status: 'success',
      authMethod: 'password',
      otpStatus: 'not_required',
      deviceTrustStatus: risk.deviceTrustStatus,
      sessionId
    });

    // Set secure HttpOnly cookies
    setTokenCookies(res, accessToken, refreshToken);

    logger.info(`User logged in: ${user.username}`);

    return res.status(200).json(
      ApiResponse.success(
        {
          user,
          channel: user.channel,
          accessToken,
          theme: themeMeta
        },
        'Logged in successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/logout
 * @desc    Clear session & invalidate refresh token
 * @access  Public / Authenticated
 */
const logout = async (req, res, next) => {
  try {
    let targetUserId = req.user?._id || null;
    let targetSessionId = req.sessionId || null;

    if (!targetSessionId) {
      const bearer =
        req.headers?.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.split(' ')[1]
          : null;
      const accessRaw = req.cookies?.accessToken || bearer;
      const refreshRaw = req.cookies?.refreshToken;

      if (accessRaw) {
        try {
          const decoded = verifyAccessToken(accessRaw);
          targetUserId = targetUserId || decoded.id;
          targetSessionId = targetSessionId || decoded.sid;
        } catch {
          // ignore invalid/expired token
        }
      }
      if (!targetSessionId && refreshRaw) {
        try {
          const decodedRef = verifyRefreshToken(refreshRaw);
          targetUserId = targetUserId || decodedRef.id;
          targetSessionId = targetSessionId || decodedRef.sid;
        } catch {
          // ignore invalid/expired token
        }
      }
    }

    if (targetSessionId) {
      await UserSession.updateOne(
        { sessionId: targetSessionId },
        { $set: { isRevoked: true, revokedAt: new Date(), revokedReason: 'User signed out' } }
      );
    }

    if (targetUserId) {
      await User.findByIdAndUpdate(targetUserId, { $unset: { refreshToken: 1 } });
    }

    // Clear client auth cookies (keep device trust cookie intact)
    clearTokenCookies(res);

    return res.status(200).json(
      ApiResponse.success(null, 'Logged out successfully.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/auth/me
 * @desc    Get currently authenticated user & channel profile
 * @access  Private
 */
const getMe = async (req, res, next) => {
  try {
    return res.status(200).json(
      ApiResponse.success(
        {
          user: req.user,
          channel: req.user.channel
        },
        'Session validated.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/refresh
 * @desc    Generate new access token using refresh token
 * @access  Public (via Refresh Token)
 */
const refreshToken = async (req, res, next) => {
  try {
    const token = req.cookies?.refreshToken || req.body?.refreshToken;

    if (!token) {
      return next(new ApiError(401, 'Refresh token is required.'));
    }

    // Verify token
    let decoded;
    try {
      decoded = verifyRefreshToken(token);
    } catch (err) {
      clearTokenCookies(res);
      return next(new ApiError(401, 'Refresh token is expired or invalid. Please sign in again.'));
    }

    if (decoded.tokenType === 'pending_otp') {
      clearTokenCookies(res);
      return next(new ApiError(401, 'Pending verification token cannot refresh session.'));
    }

    // Find user
    const user = await User.findById(decoded.id).select('+refreshToken').populate('channel');

    if (!user) {
      clearTokenCookies(res);
      return next(new ApiError(401, 'Refresh token has been revoked or invalidated.'));
    }

    if (decoded.sid) {
      const session = await UserSession.findOne({
        sessionId: decoded.sid,
        user: user._id
      }).select('+refreshTokenHash');

      const incomingHash = hashValue(config.jwtRefreshSecret, token);
      if (
        !session ||
        session.isRevoked ||
        session.expiresAt <= new Date() ||
        session.refreshTokenHash !== incomingHash
      ) {
        clearTokenCookies(res);
        return next(new ApiError(401, 'Session has been revoked or expired. Please sign in again.'));
      }

      if (user.accountStatus !== 'active') {
        clearTokenCookies(res);
        return next(new ApiError(403, `Account is ${user.accountStatus}.`));
      }

      const newAccessToken = generateAccessToken(user, decoded.sid);
      const newRefreshToken = generateRefreshToken(user, decoded.sid);
      session.refreshTokenHash = hashValue(config.jwtRefreshSecret, newRefreshToken);
      session.lastActiveAt = new Date();
      await session.save();

      user.refreshToken = newRefreshToken;
      await user.save();

      setTokenCookies(res, newAccessToken, newRefreshToken);

      return res.status(200).json(
        ApiResponse.success(
          {
            accessToken: newAccessToken,
            user,
            channel: user.channel
          },
          'Session token refreshed.'
        )
      );
    }

    // Legacy tokens without sid
    if (user.refreshToken !== token) {
      clearTokenCookies(res);
      return next(new ApiError(401, 'Refresh token has been revoked or invalidated.'));
    }

    if (user.accountStatus !== 'active') {
      clearTokenCookies(res);
      return next(new ApiError(403, `Account is ${user.accountStatus}.`));
    }

    // Rotate tokens
    const newAccessToken = generateAccessToken(user);
    const newRefreshToken = generateRefreshToken(user);

    user.refreshToken = newRefreshToken;
    await user.save();

    setTokenCookies(res, newAccessToken, newRefreshToken);

    return res.status(200).json(
      ApiResponse.success(
        {
          accessToken: newAccessToken,
          user,
          channel: user.channel
        },
        'Session token refreshed.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/forgot-password
 * @desc    Initiate password recovery workflow
 * @access  Public
 */
const forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body;

    const user = await User.findOne({ email });

    if (user && user.accountStatus === 'active') {
      // Generate cryptographically secure reset token
      const resetToken = user.createPasswordResetToken();
      await user.save({ validateBeforeSave: false });

      // Send email (or log link if SMTP not configured)
      await sendPasswordResetEmail(user.email, resetToken, user.name);
    }

    // Always return generic success message to prevent user enumeration
    return res.status(200).json(
      ApiResponse.success(
        null,
        'If an account exists with that email address, a password reset link has been sent.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/reset-password
 * @desc    Reset password using valid reset token
 * @access  Public
 */
const resetPassword = async (req, res, next) => {
  try {
    const { token, password } = req.body;

    if (!token) {
      return next(new ApiError(400, 'Password reset token is required.'));
    }

    // Hash the token from request to compare against stored hash
    const hashedToken = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    // Find user with matching token and valid expiration
    const user = await User.findOne({
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: Date.now() }
    }).select('+passwordHash');

    if (!user) {
      return next(
        new ApiError(400, 'Password reset link is invalid or has expired. Please request a new one.')
      );
    }

    if (user.accountStatus !== 'active') {
      return next(
        new ApiError(403, `Account is currently ${user.accountStatus}. Please contact support.`)
      );
    }

    // Update password (pre-save hook will hash it)
    user.passwordHash = password;
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    user.refreshToken = undefined; // Invalidate all prior sessions

    await user.save();

    // Revoke all tracked sessions across devices upon password reset
    await UserSession.updateMany(
      { user: user._id, isRevoked: false },
      { $set: { isRevoked: true, revokedAt: new Date(), revokedReason: 'Password reset completed' } }
    );

    const deviceContext = await buildDeviceContext(req);
    const themeMeta = applyLoginThemePreference(user);
    const { accessToken, refreshToken } = await createUserSessionAndTokens({
      user,
      authMethod: 'password',
      deviceContext
    });

    setTokenCookies(res, accessToken, refreshToken);

    logger.success(`Password successfully reset for user: ${user.username}`);

    return res.status(200).json(
      ApiResponse.success(
        {
          user,
          accessToken,
          theme: themeMeta
        },
        'Your password has been reset successfully. You are now signed in.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/auth/google/config
 * @desc    Return public Google Client ID configuration status (no secrets exposed)
 * @access  Public
 */
const getGoogleAuthConfig = async (_req, res) => {
  return res.status(200).json(
    ApiResponse.success(
      {
        configured: config.google.isConfigured,
        clientId: config.google.clientId || null
      },
      'Google Sign-In configuration retrieved.'
    )
  );
};

/**
 * @route   POST /api/auth/google
 * @desc    Verify Google ID token and authenticate or provision VidTube user
 * @access  Public
 */
const googleLogin = async (req, res, next) => {
  try {
    const token = req.body.credential || req.body.idToken;
    const preferredOtpChannel = req.body.preferredOtpChannel;
    const deviceContext = await buildDeviceContext(req);
    const verified = await verifyGoogleIdToken(token);

    // 1. Lookup existing Google-linked account by verified Google sub ID
    let user = await User.findOne({ googleId: verified.googleId })
      .select('+refreshToken')
      .populate('channel');

    let isNewUser = false;

    if (!user) {
      // 2. Check if another account already owns this verified email
      const emailOwner = await User.findOne({ email: verified.email })
        .select('+refreshToken')
        .populate('channel');

      if (emailOwner) {
        // Security requirement: never silently link an email/password account without user verification
        if (!emailOwner.googleId) {
          await recordLoginActivity({
            userId: emailOwner._id,
            identifierAttempted: verified.email,
            deviceContext,
            status: 'failed',
            authMethod: 'google',
            failureReason: 'Unlinked local account conflict'
          });
          return next(
            new ApiError(
              409,
              'An account with this email already exists using email/password sign-in. Sign in with your password first to securely link Google.',
              [{ code: 'ACCOUNT_CONFLICT' }]
            )
          );
        }
        user = emailOwner;
      } else {
        // 3. Create new verified Google user + default Channel safely against concurrent race duplicates
        isNewUser = true;
        const username = await generateUniqueUsername({
          name: verified.name,
          email: verified.email
        });

        try {
          user = new User({
            name: verified.name,
            username,
            email: verified.email,
            authProvider: 'google',
            googleId: verified.googleId,
            avatar: verified.picture || '',
            isEmailVerified: true,
            themeMode: 'auto'
          });
          applyLoginThemePreference(user);
          await user.save();

          const channel = new Channel({
            name: user.name,
            handle: `@${user.username}`,
            owner: user._id,
            description: `Welcome to ${user.name}'s official VidTube channel!`,
            avatar: user.avatar || ''
          });
          await channel.save();

          user.channel = channel._id;
          await user.save();
          user = await User.findById(user._id).select('+refreshToken').populate('channel');
        } catch (err) {
          if (err.code === 11000) {
            user = await User.findOne({ googleId: verified.googleId })
              .select('+refreshToken')
              .populate('channel');
            if (!user) {
              return next(
                new ApiError(
                  409,
                  'An account with this email already exists. Please try signing in again.'
                )
              );
            }
            isNewUser = false;
          } else {
            throw err;
          }
        }
      }
    }

    if (user.accountStatus !== 'active') {
      await recordLoginActivity({
        userId: user._id,
        identifierAttempted: verified.email,
        deviceContext,
        status: 'blocked',
        authMethod: 'google',
        failureReason: `Account is ${user.accountStatus}`
      });
      return next(
        new ApiError(403, `Your account has been ${user.accountStatus}. Please contact support.`)
      );
    }

    // Backfill avatar from Google profile only if user has not set a custom avatar yet
    if (!user.avatar && verified.picture) {
      user.avatar = verified.picture;
      if (user.channel && !user.channel.avatar) {
        await Channel.findByIdAndUpdate(user.channel._id, { $set: { avatar: verified.picture } });
      }
    }

    // Enforce additional OTP verification for existing Google accounts on risky devices/locations
    // Google Sign-In alone MUST NOT bypass OTP when flagged!
    if (!isNewUser) {
      const risk = await evaluateLoginRisk({ user, deviceContext, req });
      if (risk.requiresOtp) {
        const challengePayload = await createOtpChallenge({
          user,
          authMethod: 'google',
          deviceContext,
          riskSignals: risk.riskSignals,
          preferredChannel: preferredOtpChannel
        });

        await recordLoginActivity({
          userId: user._id,
          identifierAttempted: verified.email,
          deviceContext,
          status: 'otp_required',
          authMethod: 'google',
          otpStatus: 'pending',
          deviceTrustStatus: risk.deviceTrustStatus,
          riskSignals: risk.riskSignals
        });

        return res.status(200).json(
          ApiResponse.success(
            challengePayload,
            'Additional verification required for unrecognized device or location.'
          )
        );
      }

      if (risk.establishBaseline) {
        await issueTrustedDevice({ res, userId: user._id, deviceContext });
      }
    } else {
      await issueTrustedDevice({ res, userId: user._id, deviceContext });
    }

    const themeMeta = applyLoginThemePreference(user);
    const { sessionId, accessToken, refreshToken } = await createUserSessionAndTokens({
      user,
      authMethod: 'google',
      deviceContext
    });

    await recordLoginActivity({
      userId: user._id,
      identifierAttempted: verified.email,
      deviceContext,
      status: 'success',
      authMethod: 'google',
      otpStatus: 'not_required',
      deviceTrustStatus: isNewUser ? 'newly_trusted' : 'trusted',
      sessionId
    });

    setTokenCookies(res, accessToken, refreshToken);

    logger.success(
      `${isNewUser ? 'Registered' : 'Authenticated'} Google user: ${user.username} (${user.email})`
    );

    return res.status(isNewUser ? 201 : 200).json(
      ApiResponse.success(
        {
          user,
          channel: user.channel,
          accessToken,
          isNewUser,
          theme: themeMeta
        },
        isNewUser ? 'Account created with Google.' : 'Signed in with Google successfully.'
      )
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/google/link
 * @desc    Explicitly link Google account for an already authenticated email/password user
 * @access  Private
 */
const linkGoogleAccount = async (req, res, next) => {
  try {
    const token = req.body.credential || req.body.idToken;
    const verified = await verifyGoogleIdToken(token);

    if (verified.email !== req.user.email.toLowerCase()) {
      return next(
        new ApiError(
          403,
          'Verified Google email does not match your signed-in VidTube account email.'
        )
      );
    }

    const existingGoogleOwner = await User.findOne({ googleId: verified.googleId }).lean();
    if (existingGoogleOwner && existingGoogleOwner._id.toString() !== req.user._id.toString()) {
      return next(
        new ApiError(409, 'This Google account is already linked to another VidTube user.')
      );
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      {
        $set: {
          googleId: verified.googleId,
          isEmailVerified: true,
          ...(verified.picture && !req.user.avatar ? { avatar: verified.picture } : {})
        }
      },
      { new: true }
    ).populate('channel');

    return res.status(200).json(
      ApiResponse.success({ user, channel: user.channel }, 'Google account linked securely.')
    );
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/otp/send
 * @route   POST /api/auth/otp/resend
 * @desc    Send or resend OTP over chosen verified contact channel for a pending challenge
 * @access  Public (requires signed pendingVerificationToken)
 */
const sendLoginOtp = async (req, res, next) => {
  try {
    const { pendingToken, channel = 'email', isResend = true } = req.body;
    const decoded = verifyPendingToken(pendingToken);

    const [challenge, user] = await Promise.all([
      PendingLoginVerification.findOne({
        challengeId: decoded.challengeId,
        user: decoded.id
      }).select('+otpHash'),
      User.findById(decoded.id)
    ]);

    if (!challenge || !user) {
      return next(new ApiError(401, 'Verification session not found or expired. Please sign in again.'));
    }

    if (user.accountStatus !== 'active') {
      return next(new ApiError(403, `Your account has been ${user.accountStatus}.`));
    }

    const result = await dispatchOtpForChallenge({
      challenge,
      user,
      channel,
      isResend: Boolean(isResend)
    });

    return res.status(200).json(
      ApiResponse.success(result, `Verification code sent to ${result.maskedDestination}.`)
    );
  } catch (error) {
    if (error.retryAfterSeconds) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
    }
    next(error);
  }
};

/**
 * @route   POST /api/auth/otp/verify
 * @desc    Verify OTP challenge, issue session JWTs, optionally trust device, apply IST theme
 * @access  Public (requires signed pendingVerificationToken)
 */
const verifyLoginOtp = async (req, res, next) => {
  try {
    const { pendingToken, otp, trustDevice = true } = req.body;
    const { user, challenge, snapshotContext } = await verifyOtpForChallenge({
      pendingToken,
      otp,
      userLoader: (id) => User.findById(id).select('+refreshToken').populate('channel')
    });

    const themeMeta = applyLoginThemePreference(user);

    let deviceTrustStatus = 'untrusted';
    if (trustDevice !== false) {
      await issueTrustedDevice({
        res,
        userId: user._id,
        deviceContext: snapshotContext
      });
      deviceTrustStatus = 'newly_trusted';
    }

    const { sessionId, accessToken, refreshToken } = await createUserSessionAndTokens({
      user,
      authMethod: challenge.authMethod,
      deviceContext: snapshotContext
    });

    await recordLoginActivity({
      userId: user._id,
      identifierAttempted: user.email,
      deviceContext: snapshotContext,
      status: 'otp_verified',
      authMethod: challenge.authMethod,
      otpStatus: 'verified',
      deviceTrustStatus,
      riskSignals: challenge.riskSignals,
      sessionId
    });

    setTokenCookies(res, accessToken, refreshToken);

    return res.status(200).json(
      ApiResponse.success(
        {
          user,
          channel: user.channel,
          accessToken,
          theme: themeMeta,
          otpVerified: true,
          deviceTrusted: trustDevice !== false
        },
        'Identity verified successfully. Signed in.'
      )
    );
  } catch (error) {
    next(error);
  }
};

module.exports = {
  register,
  login,
  logout,
  getMe,
  refreshToken,
  forgotPassword,
  resetPassword,
  getGoogleAuthConfig,
  googleLogin,
  linkGoogleAccount,
  sendLoginOtp,
  verifyLoginOtp
};
