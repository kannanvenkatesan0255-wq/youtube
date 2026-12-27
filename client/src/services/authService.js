/**
 * Authentication API Service
 * VidTube Platform Architecture - Phase 2
 */
import api from './api';

export const authService = {
  /**
   * Register a new user
   */
  register: (data) => {
    return api.post('/auth/register', data);
  },

  /**
   * Log in user
   */
  login: (identifier, password) => {
    return api.post('/auth/login', { identifier, password });
  },

  /**
   * Fetch public Google Sign-In Client ID status
   */
  getGoogleConfig: () => {
    return api.get('/auth/google/config');
  },

  /**
   * Authenticate with verified Google Identity Services ID token
   */
  googleLogin: (credential) => {
    return api.post('/auth/google', { credential });
  },

  /**
   * Securely link Google account while signed in
   */
  linkGoogle: (credential) => {
    return api.post('/auth/google/link', { credential });
  },

  /**
   * Log out user
   */
  logout: () => {
    return api.post('/auth/logout');
  },

  /**
   * Fetch current session profile
   */
  getMe: () => {
    return api.get('/auth/me');
  },

  /**
   * Refresh session tokens
   */
  refreshToken: () => {
    return api.post('/auth/refresh');
  },

  /**
   * Request password reset link
   */
  forgotPassword: (email) => {
    return api.post('/auth/forgot-password', { email });
  },

  /**
   * Reset password with token
   */
  resetPassword: (token, password, confirmPassword) => {
    return api.post('/auth/reset-password', { token, password, confirmPassword });
  },

  /**
   * Update profile (name, username)
   */
  updateProfile: (data) => {
    return api.patch('/users/profile', data);
  },

  /**
   * Change account password
   */
  changePassword: (currentPassword, newPassword, confirmNewPassword) => {
    return api.post('/users/change-password', {
      currentPassword,
      newPassword,
      confirmNewPassword
    });
  },

  /**
   * Send or resend verification OTP for a pending login challenge
   */
  sendOtp: (pendingToken, channel = 'email', isResend = true) => {
    return api.post('/auth/otp/send', { pendingToken, channel, isResend });
  },

  /**
   * Verify login OTP and establish trusted session
   */
  verifyOtp: (pendingToken, otp, trustDevice = true) => {
    return api.post('/auth/otp/verify', { pendingToken, otp, trustDevice });
  },

  /**
   * Update smart IST / manual theme preference
   */
  updateTheme: (payload) => {
    return api.patch('/users/theme', payload);
  },

  /**
   * Update security contact / preferred OTP delivery channel
   */
  updateSecurityContact: (payload) => {
    return api.patch('/users/security-contact', payload);
  },

  /**
   * Update profile avatar URL
   */
  updateAvatar: (avatarUrl) => {
    return api.patch('/users/avatar', { avatarUrl });
  }
};

export default authService;
