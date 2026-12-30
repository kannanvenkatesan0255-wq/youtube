/**
 * Authentication Input Validation Middleware
 * VidTube Platform Architecture - Phase 2
 */
const { ApiError } = require('../utils/apiError');

// Strong password regex: min 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 special character
const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#^()_+\-=[\]{};':"\\|,.<>/?])[A-Za-z\d@$!%*?&#^()_+\-=[\]{};':"\\|,.<>/?]{8,}$/;
const EMAIL_REGEX = /^\S+@\S+\.\S+$/;
const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,30}$/;

const validateRegister = (req, res, next) => {
  const { name, username, email, password, confirmPassword } = req.body;
  const errors = [];

  if (!name || typeof name !== 'string' || name.trim().length < 2) {
    errors.push('Full name must be at least 2 characters long.');
  }

  if (!username || typeof username !== 'string' || !USERNAME_REGEX.test(username.trim())) {
    errors.push('Username must be 3-30 characters long and contain only letters, numbers, and underscores.');
  }

  if (!email || typeof email !== 'string' || !EMAIL_REGEX.test(email.trim().toLowerCase())) {
    errors.push('Please enter a valid email address.');
  }

  if (!password || typeof password !== 'string') {
    errors.push('Password is required.');
  } else if (!PASSWORD_REGEX.test(password)) {
    errors.push('Password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character.');
  }

  if (password !== confirmPassword) {
    errors.push('Passwords do not match.');
  }

  if (errors.length > 0) {
    return next(new ApiError(400, 'Validation failed', errors));
  }

  // Sanitized values
  req.body.name = name.trim();
  req.body.username = username.trim().toLowerCase();
  req.body.email = email.trim().toLowerCase();
  next();
};

const validateLogin = (req, res, next) => {
  const { identifier, password } = req.body;
  const errors = [];

  if (!identifier || typeof identifier !== 'string' || !identifier.trim()) {
    errors.push('Email or username is required.');
  }

  if (!password || typeof password !== 'string') {
    errors.push('Password is required.');
  }

  if (errors.length > 0) {
    return next(new ApiError(400, 'Invalid login credentials', errors));
  }

  req.body.identifier = identifier.trim();
  next();
};

const validateForgotPassword = (req, res, next) => {
  const { email } = req.body;
  if (!email || typeof email !== 'string' || !EMAIL_REGEX.test(email.trim().toLowerCase())) {
    return next(new ApiError(400, 'Please provide a valid email address.'));
  }
  req.body.email = email.trim().toLowerCase();
  next();
};

const validateResetPassword = (req, res, next) => {
  const { password, confirmPassword } = req.body;
  const errors = [];

  if (!password || typeof password !== 'string') {
    errors.push('New password is required.');
  } else if (!PASSWORD_REGEX.test(password)) {
    errors.push('New password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character.');
  }

  if (password !== confirmPassword) {
    errors.push('Passwords do not match.');
  }

  if (errors.length > 0) {
    return next(new ApiError(400, 'Validation failed', errors));
  }

  next();
};

const { normalizeLanguageCode, isSupportedLanguage } = require('../services/language.service');

const validateUpdateProfile = (req, res, next) => {
  const { name, username, preferredLanguage, publicLocation, showLocationPublicly, notificationPreferences, autoplayNext } = req.body;
  const errors = [];

  if (name !== undefined) {
    if (typeof name !== 'string' || name.trim().length < 2) {
      errors.push('Full name must be at least 2 characters long.');
    }
  }

  if (username !== undefined) {
    if (typeof username !== 'string' || !USERNAME_REGEX.test(username.trim())) {
      errors.push('Username must be 3-30 characters long and contain only letters, numbers, and underscores.');
    }
  }

  if (preferredLanguage !== undefined) {
    if (typeof preferredLanguage !== 'string' || !isSupportedLanguage(preferredLanguage)) {
      errors.push(`Unsupported preferredLanguage "${preferredLanguage}".`);
    }
  }

  if (publicLocation !== undefined) {
    if (typeof publicLocation !== 'string' || publicLocation.trim().length > 80) {
      errors.push('Public location must be a string up to 80 characters.');
    } else if (/<[^>]*>/g.test(publicLocation) || /^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(publicLocation.trim())) {
      errors.push('Invalid public location format (do not enter exact GPS coordinates or HTML).');
    }
  }

  if (showLocationPublicly !== undefined && typeof showLocationPublicly !== 'boolean') {
    errors.push('showLocationPublicly must be a boolean.');
  }

  if (autoplayNext !== undefined && typeof autoplayNext !== 'boolean') {
    errors.push('autoplayNext must be a boolean.');
  }

  if (notificationPreferences !== undefined && (typeof notificationPreferences !== 'object' || notificationPreferences === null || Array.isArray(notificationPreferences))) {
    errors.push('notificationPreferences must be an object.');
  }

  if (errors.length > 0) {
    return next(new ApiError(400, 'Validation failed', errors));
  }

  if (name) req.body.name = name.trim();
  if (username) req.body.username = username.trim().toLowerCase();
  if (preferredLanguage) req.body.preferredLanguage = normalizeLanguageCode(preferredLanguage);
  if (publicLocation !== undefined) req.body.publicLocation = publicLocation.trim();
  next();
};

const validateChangePassword = (req, res, next) => {
  const { currentPassword, newPassword, confirmNewPassword } = req.body;
  const errors = [];

  if (currentPassword !== undefined && typeof currentPassword !== 'string') {
    errors.push('Current password must be a valid string.');
  }

  if (!newPassword || typeof newPassword !== 'string') {
    errors.push('New password is required.');
  } else if (!PASSWORD_REGEX.test(newPassword)) {
    errors.push('New password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character.');
  }

  if (currentPassword && currentPassword === newPassword) {
    errors.push('New password must be different from current password.');
  }

  if (newPassword !== confirmNewPassword) {
    errors.push('New passwords do not match.');
  }

  if (errors.length > 0) {
    return next(new ApiError(400, 'Validation failed', errors));
  }

  next();
};

const validateGoogleAuth = (req, res, next) => {
  const token = req.body?.credential || req.body?.idToken;
  if (!token || typeof token !== 'string' || !token.trim()) {
    return next(new ApiError(400, 'Google ID token credential is required.'));
  }
  req.body.credential = token.trim();
  next();
};

const validateOtpSend = (req, res, next) => {
  const { pendingToken, channel } = req.body || {};
  if (!pendingToken || typeof pendingToken !== 'string' || !pendingToken.trim()) {
    return next(new ApiError(400, 'Verification session token is required.'));
  }
  if (channel !== undefined && !['email', 'sms'].includes(channel)) {
    return next(new ApiError(400, 'OTP delivery channel must be email or sms.'));
  }
  req.body.pendingToken = pendingToken.trim();
  next();
};

const validateOtpVerify = (req, res, next) => {
  const { pendingToken, otp, trustDevice } = req.body || {};
  if (!pendingToken || typeof pendingToken !== 'string' || !pendingToken.trim()) {
    return next(new ApiError(400, 'Verification session token is required.'));
  }
  const cleanOtp = String(otp || '').trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    return next(new ApiError(400, 'OTP must be a 6-digit numeric code.'));
  }
  if (trustDevice !== undefined && typeof trustDevice !== 'boolean') {
    return next(new ApiError(400, 'trustDevice must be a boolean value.'));
  }
  req.body.pendingToken = pendingToken.trim();
  req.body.otp = cleanOtp;
  next();
};

const validateThemeUpdate = (req, res, next) => {
  const { themeMode, themePreference } = req.body || {};
  const errors = [];
  if (themeMode !== undefined && !['auto', 'manual'].includes(themeMode)) {
    errors.push('themeMode must be either auto or manual.');
  }
  if (themePreference !== undefined && !['light', 'dark'].includes(themePreference)) {
    errors.push('themePreference must be either light or dark.');
  }
  if (themeMode === undefined && themePreference === undefined) {
    errors.push('Provide themeMode or themePreference to update.');
  }
  if (errors.length > 0) {
    return next(new ApiError(400, 'Validation failed', errors));
  }
  next();
};

module.exports = {
  validateRegister,
  validateLogin,
  validateForgotPassword,
  validateResetPassword,
  validateUpdateProfile,
  validateChangePassword,
  validateGoogleAuth,
  validateOtpSend,
  validateOtpVerify,
  validateThemeUpdate
};
