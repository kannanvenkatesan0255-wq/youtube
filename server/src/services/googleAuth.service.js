/**
 * Google OAuth 2.0 / Identity Services Verification Service
 * Verifies Google ID tokens using Google's official google-auth-library,
 * enforces audience & email_verified claims, and safely derives unique VidTube handles.
 */
const { OAuth2Client } = require('google-auth-library');
const { config } = require('../config/env');
const User = require('../models/User');
const { ApiError } = require('../utils/apiError');

let cachedClientId = '';
let oauthClient = null;
let testVerifierOverride = null;

const _setGoogleVerifierForTest = (fn) => {
  testVerifierOverride = fn;
};

const getOAuthClient = () => {
  if (!config.google.clientId) {
    throw new ApiError(
      503,
      'Google Sign-In is not configured on this server. Add GOOGLE_CLIENT_ID to server/.env.'
    );
  }
  if (!oauthClient || cachedClientId !== config.google.clientId) {
    cachedClientId = config.google.clientId;
    oauthClient = new OAuth2Client(config.google.clientId);
  }
  return oauthClient;
};

/**
 * Verify Google ID token cryptographically against configured Google Client ID
 */
const verifyGoogleIdToken = async (idToken) => {
  if (!idToken || typeof idToken !== 'string' || !idToken.trim()) {
    throw new ApiError(400, 'Google authentication credential is missing.');
  }

  let payload;
  try {
    if (testVerifierOverride) {
      payload = await testVerifierOverride(idToken.trim(), config.google.clientId);
    } else {
      const client = getOAuthClient();
      const ticket = await client.verifyIdToken({
        idToken: idToken.trim(),
        audience: config.google.clientId
      });
      payload = ticket.getPayload();
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    const msg = String(err.message || '');
    if (/fetch|network|ENOTFOUND|ETIMEDOUT|ECONNREFUSED/i.test(msg)) {
      throw new ApiError(503, 'Unable to reach Google authentication servers. Please try again.');
    }
    throw new ApiError(401, 'Invalid or expired Google Sign-In token.');
  }

  if (!payload || !payload.sub) {
    throw new ApiError(401, 'Invalid Google token payload.');
  }

  if (
    payload.iss &&
    !['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)
  ) {
    throw new ApiError(401, 'Untrusted Google token issuer.');
  }

  if (config.google.clientId && payload.aud && payload.aud !== config.google.clientId) {
    throw new ApiError(401, 'Google token audience mismatch.');
  }

  if (!payload.email || payload.email_verified !== true) {
    throw new ApiError(401, 'Your Google account email must be verified before signing in.');
  }

  return {
    googleId: String(payload.sub),
    email: String(payload.email).toLowerCase().trim(),
    name: String(payload.name || payload.email.split('@')[0] || 'Creator').trim().slice(0, 50),
    picture: payload.picture ? String(payload.picture).trim() : ''
  };
};

/**
 * Generate a collision-free VidTube username matching /^[a-zA-Z0-9_]{3,30}$/
 */
const generateUniqueUsername = async ({ name, email }) => {
  const baseRaw = (email ? email.split('@')[0] : name || 'creator')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  const base = (baseRaw.length >= 3 ? baseRaw : `${baseRaw}_vt`).slice(0, 22);

  if (!(await User.exists({ username: base }))) {
    return base;
  }

  for (let i = 0; i < 6; i += 1) {
    const suffix = Math.floor(1000 + Math.random() * 9000);
    const candidate = `${base.slice(0, 24)}_${suffix}`;
    if (!(await User.exists({ username: candidate }))) {
      return candidate;
    }
  }

  return `user_${Date.now().toString(36)}`.slice(0, 30);
};

module.exports = {
  verifyGoogleIdToken,
  generateUniqueUsername,
  _setGoogleVerifierForTest
};
