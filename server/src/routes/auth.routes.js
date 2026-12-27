/**
 * Authentication Routes
 * VidTube Platform Architecture - Phase 2 & Google OAuth 2.0
 */
const { Router } = require('express');
const {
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
} = require('../controllers/auth.controller');
const {
  validateRegister,
  validateLogin,
  validateForgotPassword,
  validateResetPassword,
  validateGoogleAuth,
  validateOtpSend,
  validateOtpVerify
} = require('../validators/auth.validator');
const {
  authLimiter,
  loginLimiter,
  registerLimiter,
  passwordResetLimiter
} = require('../middleware/rateLimiter');
const { authenticate } = require('../middleware/auth.middleware');

const router = Router();

// Registration
router.post('/register', registerLimiter, validateRegister, register);

// Email / Username + Password Login
router.post('/login', loginLimiter, validateLogin, login);

// Google OAuth / Identity Services Authentication
router.get('/google/config', getGoogleAuthConfig);
router.post('/google', authLimiter, validateGoogleAuth, googleLogin);
router.post('/google/link', authenticate, validateGoogleAuth, linkGoogleAccount);

// Two-Step Security OTP Challenges (Login & Google Risk Verification)
router.post('/otp/send', authLimiter, validateOtpSend, sendLoginOtp);
router.post('/otp/resend', authLimiter, validateOtpSend, sendLoginOtp);
router.post('/otp/verify', authLimiter, validateOtpVerify, verifyLoginOtp);

// Logout
router.post('/logout', logout);

// Get current session user
router.get('/me', authenticate, getMe);

// Refresh access token
router.post('/refresh', authLimiter, refreshToken);

// Forgot Password
router.post('/forgot-password', passwordResetLimiter, validateForgotPassword, forgotPassword);

// Reset Password
router.post('/reset-password', passwordResetLimiter, validateResetPassword, resetPassword);

module.exports = router;
