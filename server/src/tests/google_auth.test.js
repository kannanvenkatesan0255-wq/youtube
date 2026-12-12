/**
 * VidTube Google Sign-In ("Continue with Google") Automated Test Suite
 * Tests all 10 required scenarios including new user signup, repeat Google login,
 * email/password conflict protection (409), explicit account linking, invalid token,
 * empty/cancelled credential, network failure, JWT/cookie session, profile updates,
 * logout, and existing local email/password login regression.
 *
 * Run via: npm run test:google-auth --workspace=server
 */
const assert = require('assert');
const http = require('http');
const axios = require('axios');
const mongoose = require('mongoose');
const app = require('../app');
const { config } = require('../config/env');
const User = require('../models/User');
const Channel = require('../models/Channel');
const { _setGoogleVerifierForTest } = require('../services/googleAuth.service');

let serverInstance = null;
let client = null;
let serverUrl = '';

const CREATED_USER_IDS = [];
const CREATED_CHANNEL_IDS = [];

async function runTests() {
  console.log('--- Starting Google Sign-In Test Suite ---');

  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(config.mongodbUri);
  }

  const server = http.createServer(app);
  await new Promise((resolve) => {
    serverInstance = server.listen(0, () => {
      serverUrl = `http://127.0.0.1:${serverInstance.address().port}`;
      client = axios.create({
        baseURL: `${serverUrl}/api`,
        proxy: false,
        validateStatus: () => true
      });
      resolve();
    });
  });

  const stamp = Date.now();
  const prevGoogleClientId = config.google.clientId;

  // 1. Public config endpoint never leaks secrets and reports configured state honestly
  const cfgRes = await client.get('/auth/google/config');
  assert.strictEqual(cfgRes.status, 200);
  assert.strictEqual(typeof cfgRes.data.data.configured, 'boolean');

  // 2. Missing GOOGLE_CLIENT_ID rejects real unmocked token verification cleanly (503)
  config.google.clientId = '';
  _setGoogleVerifierForTest(null);
  const unconfiguredRes = await client.post('/auth/google', { credential: 'some.jwt.token' });
  assert.strictEqual(unconfiguredRes.status, 503);

  // 3. Cancelled / missing Google credential -> 400 Bad Request
  const emptyRes = await client.post('/auth/google', { credential: '' });
  assert.strictEqual(emptyRes.status, 400);

  // Configure test Client ID + deterministic Google token verification handler
  config.google.clientId = 'test-google-client-id.apps.googleusercontent.com';

  const googleEmail = `guser_${stamp}@gmail.com`;
  const googleSub = `google-sub-${stamp}`;
  const googleAvatar = 'https://lh3.googleusercontent.com/a/test-avatar=s96-c';
  const googleName = 'Priya Google Creator';

  _setGoogleVerifierForTest(async (token) => {
    if (token === 'valid_new_google_token') {
      return {
        sub: googleSub,
        aud: config.google.clientId,
        iss: 'https://accounts.google.com',
        email: googleEmail,
        email_verified: true,
        name: googleName,
        picture: googleAvatar
      };
    }
    if (token === 'unverified_email_token') {
      return {
        sub: `sub_unv_${stamp}`,
        aud: config.google.clientId,
        iss: 'https://accounts.google.com',
        email: `unv_${stamp}@gmail.com`,
        email_verified: false,
        name: 'Unverified User'
      };
    }
    if (token === 'wrong_audience_token') {
      return {
        sub: `sub_aud_${stamp}`,
        aud: 'wrong-client-id.apps.googleusercontent.com',
        iss: 'https://accounts.google.com',
        email: `aud_${stamp}@gmail.com`,
        email_verified: true,
        name: 'Wrong Aud'
      };
    }
    if (token === 'network_fail_token') {
      throw new Error('fetch failed: ECONNREFUSED');
    }
    if (token === 'conflict_local_email_token') {
      return {
        sub: `sub_conflict_${stamp}`,
        aud: config.google.clientId,
        iss: 'https://accounts.google.com',
        email: `local_${stamp}@test.local`,
        email_verified: true,
        name: 'Local Conflict User',
        picture: googleAvatar
      };
    }
    throw new Error('Wrong number of segments in token');
  });

  // 4. Invalid token rejection -> 401
  const invalidTokenRes = await client.post('/auth/google', { credential: 'tampered_token' });
  assert.strictEqual(invalidTokenRes.status, 401);

  const unverifiedRes = await client.post('/auth/google', { credential: 'unverified_email_token' });
  assert.strictEqual(unverifiedRes.status, 401);

  const wrongAudRes = await client.post('/auth/google', { credential: 'wrong_audience_token' });
  assert.strictEqual(wrongAudRes.status, 401);

  // 5. Network failure contacting Google -> 503
  const netFailRes = await client.post('/auth/google', { credential: 'network_fail_token' });
  assert.strictEqual(netFailRes.status, 503);

  // 6. New user signs in using Google -> 201 Created, JWT cookies + accessToken, avatar & name & channel created
  const newGoogleRes = await client.post('/auth/google', { credential: 'valid_new_google_token' });
  assert.strictEqual(newGoogleRes.status, 201);
  assert.strictEqual(newGoogleRes.data.data.isNewUser, true);
  assert.strictEqual(newGoogleRes.data.data.user.email, googleEmail);
  assert.strictEqual(newGoogleRes.data.data.user.name, googleName);
  assert.strictEqual(newGoogleRes.data.data.user.avatar, googleAvatar);
  assert.strictEqual(newGoogleRes.data.data.user.authProvider, 'google');
  assert(newGoogleRes.data.data.channel?._id, 'Default VidTube channel auto-created');
  assert(newGoogleRes.data.data.accessToken, 'JWT access token issued');
  assert(
    Array.isArray(newGoogleRes.headers['set-cookie']) &&
      newGoogleRes.headers['set-cookie'].some((c) => c.startsWith('accessToken=')),
    'HttpOnly accessToken cookie set'
  );

  const gUserId = newGoogleRes.data.data.user._id;
  const gToken = newGoogleRes.data.data.accessToken;
  CREATED_USER_IDS.push(gUserId);
  CREATED_CHANNEL_IDS.push(newGoogleRes.data.data.channel._id);

  // 7. Authenticated Google user accesses /auth/me, updates profile, and works with VidTube studio/profile routes
  const meRes = await client.get('/auth/me', {
    headers: { Authorization: `Bearer ${gToken}` }
  });
  assert.strictEqual(meRes.status, 200);
  assert.strictEqual(meRes.data.data.user.avatar, googleAvatar);

  const updProf = await client.patch(
    '/users/profile',
    { name: 'Priya Edited Name' },
    { headers: { Authorization: `Bearer ${gToken}` } }
  );
  assert.strictEqual(updProf.status, 200);
  assert.strictEqual(updProf.data.data.user.name, 'Priya Edited Name');

  // Google-only user attempting password login receives clear guidance without crashing
  const gPassTry = await client.post('/auth/login', {
    identifier: googleEmail,
    password: 'AnyPassword@123'
  });
  assert.strictEqual(gPassTry.status, 401);

  // Logout works cleanly for Google user
  const gLogout = await client.post('/auth/logout', {}, { headers: { Authorization: `Bearer ${gToken}` } });
  assert.strictEqual(gLogout.status, 200);

  // 8. Existing Google user signs in again -> 200 OK, zero duplicate user, edited name preserved!
  const repeatGoogleRes = await client.post('/auth/google', { credential: 'valid_new_google_token' });
  assert.strictEqual(repeatGoogleRes.status, 200);
  assert.strictEqual(repeatGoogleRes.data.data.isNewUser, false);
  assert.strictEqual(repeatGoogleRes.data.data.user.name, 'Priya Edited Name');
  assert.strictEqual(await User.countDocuments({ email: googleEmail }), 1, 'No duplicate Google accounts created');

  // 9. Existing email/password user registers, logs in normally, and triggers 409 on silent Google sign-in attempt!
  const localReg = await client.post('/auth/register', {
    name: 'Local User',
    username: `localu_${stamp}`,
    email: `local_${stamp}@test.local`,
    password: 'Password@123',
    confirmPassword: 'Password@123'
  });
  assert.strictEqual(localReg.status, 201);
  const localToken = localReg.data.data.accessToken;
  CREATED_USER_IDS.push(localReg.data.data.user._id);
  CREATED_CHANNEL_IDS.push(localReg.data.data.channel._id);

  // Existing email/password login works cleanly
  const localLogin = await client.post('/auth/login', {
    identifier: `local_${stamp}@test.local`,
    password: 'Password@123'
  });
  assert.strictEqual(localLogin.status, 200);

  // Google sign-in attempt with same email MUST NOT silently link -> returns 409 Conflict
  const conflictRes = await client.post('/auth/google', {
    credential: 'conflict_local_email_token'
  });
  assert.strictEqual(conflictRes.status, 409);

  // Explicit authenticated link succeeds and allows subsequent Google Sign-In
  const linkRes = await client.post(
    '/auth/google/link',
    { credential: 'conflict_local_email_token' },
    { headers: { Authorization: `Bearer ${localToken}` } }
  );
  assert.strictEqual(linkRes.status, 200);

  const afterLinkGoogleLogin = await client.post('/auth/google', {
    credential: 'conflict_local_email_token'
  });
  assert.strictEqual(afterLinkGoogleLogin.status, 200);
  assert.strictEqual(afterLinkGoogleLogin.data.data.user._id, localReg.data.data.user._id);

  config.google.clientId = prevGoogleClientId;
  _setGoogleVerifierForTest(null);

  console.log('ALL GOOGLE SIGN-IN TESTS PASSED CLEANLY!');
}

async function cleanup() {
  try {
    if (mongoose.connection.readyState === 1) {
      await Channel.deleteMany({ _id: { $in: CREATED_CHANNEL_IDS } });
      await User.deleteMany({ _id: { $in: CREATED_USER_IDS } });
      await mongoose.disconnect();
    }
  } finally {
    if (serverInstance) {
      serverInstance.close();
    }
  }
}

runTests()
  .then(async () => {
    await cleanup();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('TEST FAILURE:', err);
    await cleanup();
    process.exit(1);
  });
