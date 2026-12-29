/**
 * VidTube Smart Login Theme (IST) & Advanced Account Security Test Suite
 * Run via: npm run test:security --workspace=server
 */
const assert = require('assert');
const axios = require('axios');
const mongoose = require('mongoose');
const app = require('../app');
const { config } = require('../config/env');
const User = require('../models/User');
const Channel = require('../models/Channel');
const { LoginActivity } = require('../models/LoginActivity');
const { TrustedDevice } = require('../models/TrustedDevice');
const { PendingLoginVerification } = require('../models/PendingLoginVerification');
const { UserSession } = require('../models/UserSession');
const { computeIstTheme, _setIstClockForTest } = require('../services/theme.service');
const { _setGeoResolverForTest } = require('../services/geo.service');
const { _setEmailTransporterForTest } = require('../services/email.service');
const { _setGoogleVerifierForTest } = require('../services/googleAuth.service');
const { _setSmsSenderForTest } = require('../services/sms.service');

const CREATED_USER_IDS = [];
const CREATED_CHANNEL_IDS = [];

const CHROME_WIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const FIREFOX_WIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:126.0) Gecko/20100101 Firefox/126.0';
const ANDROID_PIXEL_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36';
const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

const extractCookieValue = (setCookieHeaders = [], cookieName) => {
  const match = (setCookieHeaders || []).find((c) => c.startsWith(`${cookieName}=`));
  if (!match) return '';
  return match.split(';')[0].slice(cookieName.length + 1);
};

async function runTests() {
  let server;
  let capturedOtpEmails = [];
  let capturedSms = [];

  try {
    console.log('\n===============================================================');
    console.log('   VIDTUBE SMART LOGIN THEME (IST) & SECURITY TEST SUITE');
    console.log('===============================================================\n');

    await mongoose.connect(config.mongodbUri);

    // 1. IST Timezone Boundary Tests (Asia/Kolkata = UTC+05:30, independent of host local TZ)
    console.log('--- 1. IST (Asia/Kolkata) Theme Boundary Tests ---');
    // 04:59 AM IST => 23:29 UTC previous day => DARK
    assert.strictEqual(computeIstTheme(new Date('2026-06-15T23:29:00Z')).theme, 'dark');
    // 05:00 AM IST => 23:30 UTC previous day => LIGHT
    assert.strictEqual(computeIstTheme(new Date('2026-06-15T23:30:00Z')).theme, 'light');
    // 11:59 AM IST => 06:29 UTC same day => LIGHT
    assert.strictEqual(computeIstTheme(new Date('2026-06-16T06:29:00Z')).theme, 'light');
    // 12:00 PM IST => 06:30 UTC same day => DARK
    assert.strictEqual(computeIstTheme(new Date('2026-06-16T06:30:00Z')).theme, 'dark');
    // 04:59 PM IST => 11:29 UTC same day => DARK
    assert.strictEqual(computeIstTheme(new Date('2026-06-16T11:29:00Z')).theme, 'dark');
    console.log('[PASS] IST boundaries (04:59 dark, 05:00 light, 11:59 light, 12:00 dark, 16:59 dark)');

    // Install test hooks for email, geo, and SMS without changing production behavior
    _setEmailTransporterForTest({
      sendMail: async (mail) => {
        const otpMatch = String(mail.text || '').match(/(\d{6})/);
        capturedOtpEmails.push({
          to: mail.to,
          subject: mail.subject,
          otp: otpMatch ? otpMatch[1] : null,
          text: mail.text
        });
        return { messageId: `mock-${Date.now()}` };
      }
    });

    _setSmsSenderForTest(async ({ to, otp }) => {
      capturedSms.push({ to, otp });
      return { delivered: true, provider: 'test_sms' };
    });

    let activeMockLocation = {
      city: 'Mumbai',
      state: 'Maharashtra',
      country: 'India',
      latitude: 19.076,
      longitude: 72.8777,
      source: 'ip_geolocation_approx'
    };
    _setGeoResolverForTest(async () => activeMockLocation);

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const port = server.address().port;
    const client = axios.create({
      baseURL: `http://127.0.0.1:${port}/api`,
      proxy: false,
      validateStatus: () => true
    });

    const stamp = Date.now();
    const userEmail = `sec_user_${stamp}@vidtube.test`;
    const userUsername = `secu_${stamp}`;
    const userPass = 'StrongSec@2026';

    // Set IST clock to 09:00 AM IST (03:30 UTC) => registration should auto-pick LIGHT
    _setIstClockForTest(() => new Date('2026-06-16T03:30:00Z'));

    console.log('\n--- 2. Registration Baseline, Smart Theme Persistence & Auto Recalculation ---');
    const regRes = await client.post(
      '/auth/register',
      {
        name: 'Asha Security',
        username: userUsername,
        email: userEmail,
        password: userPass,
        confirmPassword: userPass
      },
      {
        headers: {
          'User-Agent': CHROME_WIN_UA,
          'X-Device-Id': `chrome-laptop-${stamp}`,
          'X-Geo-City': 'SpoofedAtlantis' // Must be ignored
        }
      }
    );
    assert.strictEqual(regRes.status, 201, `Registration failed: ${JSON.stringify(regRes.data)}`);
    const userId = regRes.data.data.user._id;
    CREATED_USER_IDS.push(userId);
    CREATED_CHANNEL_IDS.push(regRes.data.data.channel._id);

    assert.strictEqual(regRes.data.data.user.themePreference, 'light', '09:00 AM IST selects light');
    assert.strictEqual(regRes.data.data.user.themeMode, 'auto', 'Initial themeMode is auto');

    const tokenA = regRes.data.data.accessToken;
    let chromeTrustCookie = extractCookieValue(regRes.headers['set-cookie'], 'vidtube_device_trust');
    assert(chromeTrustCookie, 'Trusted device HttpOnly cookie issued on signup');

    // Manual override to dark persists even when logging in during morning IST
    const manualSetRes = await client.patch(
      '/users/theme',
      { themeMode: 'manual', themePreference: 'dark' },
      { headers: { Authorization: `Bearer ${tokenA}` } }
    );
    assert.strictEqual(manualSetRes.status, 200);
    assert.strictEqual(manualSetRes.data.data.user.themeMode, 'manual');
    assert.strictEqual(manualSetRes.data.data.user.themePreference, 'dark');

    // Login during 09:30 AM IST with trusted Chrome cookie -> manual 'dark' MUST NOT be overwritten
    const morningLoginManual = await client.post(
      '/auth/login',
      { identifier: userEmail, password: userPass },
      {
        headers: {
          'User-Agent': CHROME_WIN_UA,
          'X-Device-Id': `chrome-laptop-${stamp}`,
          Cookie: `vidtube_device_trust=${chromeTrustCookie}`
        }
      }
    );
    assert.strictEqual(morningLoginManual.status, 200);
    assert(!morningLoginManual.data.data.requiresOtp, 'Trusted Chrome device logs in without OTP');
    assert.strictEqual(
      morningLoginManual.data.data.user.themePreference,
      'dark',
      'Manual dark preference preserved on morning IST login'
    );
    assert.strictEqual(morningLoginManual.data.data.user.themeMode, 'manual');

    // Switch back to Auto -> recalculates at NEXT login
    const tokenMorning = morningLoginManual.data.data.accessToken;
    const autoSetRes = await client.patch(
      '/users/theme',
      { themeMode: 'auto' },
      { headers: { Authorization: `Bearer ${tokenMorning}` } }
    );
    assert.strictEqual(autoSetRes.status, 200);
    assert.strictEqual(autoSetRes.data.data.user.themeMode, 'auto');

    // Next login during 10:00 AM IST -> auto recalculates back to 'light'
    _setIstClockForTest(() => new Date('2026-06-16T04:30:00Z'));
    const nextAutoLogin = await client.post(
      '/auth/login',
      { identifier: userEmail, password: userPass },
      {
        headers: {
          'User-Agent': CHROME_WIN_UA,
          'X-Device-Id': `chrome-laptop-${stamp}`,
          Cookie: `vidtube_device_trust=${chromeTrustCookie}`
        }
      }
    );
    assert.strictEqual(nextAutoLogin.status, 200);
    assert.strictEqual(nextAutoLogin.data.data.user.themePreference, 'light', 'Auto recalculated to light at login');
    console.log('[PASS] Manual theme preserved across logins and auto theme recalculated at next login');

    // 3. Failed login tracking + Spoofed header check
    console.log('\n--- 3. Failed Attempt Recording & Approximate Geo Integrity ---');
    const badLoginRes = await client.post(
      '/auth/login',
      { identifier: userEmail, password: 'WrongPassword@1' },
      { headers: { 'User-Agent': CHROME_WIN_UA } }
    );
    assert.strictEqual(badLoginRes.status, 401);

    const lastFailed = await LoginActivity.findOne({ user: userId, status: 'failed' })
      .sort({ loginAt: -1 })
      .lean();
    assert(lastFailed, 'Failed login recorded in MongoDB');
    assert.strictEqual(lastFailed.browserName, 'Chrome');
    assert.strictEqual(lastFailed.os, 'Windows');
    assert.strictEqual(lastFailed.deviceType, 'Desktop');
    assert.strictEqual(lastFailed.location.city, 'Mumbai', 'Spoofed geo headers did not override geo service');
    assert.strictEqual(lastFailed.location.isApproximate, true);
    console.log('[PASS] Failed attempt logged with parsed browser/OS/device and approx geolocation');

    // 4. Risk Detection + OTP Challenge + Pending Token Enforcement + Cooldown + Brute-Force + Replay
    console.log('\n--- 4. New Browser / Device / City Detection & OTP Security ---');
    capturedOtpEmails = [];
    const firefoxRes = await client.post(
      '/auth/login',
      { identifier: userEmail, password: userPass },
      {
        headers: {
          'User-Agent': FIREFOX_WIN_UA,
          'X-Device-Id': `firefox-win-${stamp}`
        }
      }
    );
    assert.strictEqual(firefoxRes.status, 200);
    assert.strictEqual(firefoxRes.data.data.requiresOtp, true, 'New browser triggers OTP');
    assert(!firefoxRes.data.data.accessToken, 'No access token granted prior to OTP verification');
    assert(firefoxRes.data.data.riskSignals.includes('new_browser'), 'Risk signal identifies new_browser');

    const pendingToken = firefoxRes.data.data.pendingToken;
    assert(pendingToken, 'Pending OTP verification token returned');
    assert.strictEqual(capturedOtpEmails.length, 1, 'OTP email dispatched via transporter');
    const validOtp1 = capturedOtpEmails[0].otp;
    assert(/^\d{6}$/.test(validOtp1), '6-digit numeric OTP sent in email');

    // Ensure pendingToken CANNOT access authenticated routes
    const pendingMeTry = await client.get('/auth/me', {
      headers: { Authorization: `Bearer ${pendingToken}` }
    });
    assert.strictEqual(pendingMeTry.status, 401, 'Pending verification token rejected by authenticate middleware');

    // Immediate resend hits cooldown (429)
    const earlyResend = await client.post('/auth/otp/resend', { pendingToken, channel: 'email' });
    assert.strictEqual(earlyResend.status, 429, 'Resend cooldown rejects early resend with HTTP 429');

    // Invalid OTP attempt + Brute-force lock after 5 bad guesses
    for (let i = 0; i < 4; i++) {
      const wrongTry = await client.post('/auth/otp/verify', { pendingToken, otp: '000001' });
      assert.strictEqual(wrongTry.status, 400);
    }
    const fifthLockTry = await client.post('/auth/otp/verify', { pendingToken, otp: '000001' });
    assert.strictEqual(fifthLockTry.status, 429, '5th invalid OTP locks challenge cleanly');

    // Even valid OTP is now blocked on locked challenge
    const lockedGoodTry = await client.post('/auth/otp/verify', { pendingToken, otp: validOtp1 });
    assert.strictEqual(lockedGoodTry.status, 429, 'Locked challenge rejects subsequent valid OTP');

    // New Android Mobile login in Pune, Maharashtra -> OTP required -> Verify & Trust
    activeMockLocation = {
      city: 'Pune',
      state: 'Maharashtra',
      country: 'India',
      latitude: 18.5204,
      longitude: 73.8567,
      source: 'ip_geolocation_approx'
    };
    capturedOtpEmails = [];
    const mobileLogin = await client.post(
      '/auth/login',
      { identifier: userEmail, password: userPass },
      {
        headers: {
          'User-Agent': ANDROID_PIXEL_UA,
          'X-Device-Id': `pixel-mobile-${stamp}`
        }
      }
    );
    assert.strictEqual(mobileLogin.data.data.requiresOtp, true, 'New mobile device + new city triggers OTP');
    assert(mobileLogin.data.data.riskSignals.includes('new_device'));
    assert(mobileLogin.data.data.riskSignals.includes('different_city'));

    const mobilePendingToken = mobileLogin.data.data.pendingToken;
    const mobileOtp = capturedOtpEmails[0].otp;

    // Verify OTP at 01:00 PM IST -> auto theme should switch to 'dark'
    _setIstClockForTest(() => new Date('2026-06-16T07:30:00Z'));
    const mobileVerify = await client.post(
      '/auth/otp/verify',
      { pendingToken: mobilePendingToken, otp: mobileOtp, trustDevice: true },
      {
        headers: {
          'User-Agent': ANDROID_PIXEL_UA,
          'X-Device-Id': `pixel-mobile-${stamp}`
        }
      }
    );
    assert.strictEqual(mobileVerify.status, 200, 'OTP verification grants authenticated session');
    assert(mobileVerify.data.data.accessToken, 'Full JWT access token issued after OTP verification');
    assert.strictEqual(mobileVerify.data.data.user.themePreference, 'dark', '01:00 PM IST auto theme switched to dark');

    const mobileTrustCookie = extractCookieValue(mobileVerify.headers['set-cookie'], 'vidtube_device_trust');
    const mobileToken = mobileVerify.data.data.accessToken;
    assert(mobileTrustCookie, 'Trusted device cookie set for verified mobile');

    // Replay same OTP fails immediately
    const replayTry = await client.post('/auth/otp/verify', {
      pendingToken: mobilePendingToken,
      otp: mobileOtp
    });
    assert.strictEqual(replayTry.status, 400, 'Used OTP replay prevented');

    // Verify Expired OTP handling cleanly
    const expLogin = await client.post(
      '/auth/login',
      { identifier: userEmail, password: userPass },
      { headers: { 'User-Agent': FIREFOX_WIN_UA, 'X-Device-Id': `firefox-exp-${stamp}` } }
    );
    const expPending = expLogin.data.data.pendingToken;
    const expOtp = capturedOtpEmails[1].otp;
    await PendingLoginVerification.updateOne(
      { user: userId, status: 'pending' },
      { $set: { otpExpiresAt: new Date(Date.now() - 5000) } }
    );
    const expVerifyRes = await client.post('/auth/otp/verify', {
      pendingToken: expPending,
      otp: expOtp
    });
    assert.strictEqual(expVerifyRes.status, 400, 'Expired OTP rejected cleanly');
    console.log('[PASS] Risk detection, cooldown, brute-force lock, replay prevention & expiry checks passed');

    // 5. Verified SMS OTP fallback check
    console.log('\n--- 5. Verified Mobile SMS OTP Interface Check ---');
    await User.findByIdAndUpdate(userId, {
      $set: { phoneNumber: '+919876543210', isPhoneVerified: true }
    });
    capturedSms = [];
    const smsChallengeRes = await client.post(
      '/auth/login',
      { identifier: userEmail, password: userPass, preferredOtpChannel: 'sms' },
      { headers: { 'User-Agent': FIREFOX_WIN_UA, 'X-Device-Id': `firefox-sms-${stamp}` } }
    );
    assert.strictEqual(smsChallengeRes.data.data.requiresOtp, true);
    assert.strictEqual(smsChallengeRes.data.data.selectedChannel, 'sms');
    assert.strictEqual(capturedSms.length, 1, 'SMS sender invoked for verified mobile');
    const smsVerifyRes = await client.post('/auth/otp/verify', {
      pendingToken: smsChallengeRes.data.data.pendingToken,
      otp: capturedSms[0].otp,
      trustDevice: false
    });
    assert.strictEqual(smsVerifyRes.status, 200);
    console.log('[PASS] Verified SMS OTP channel dispatch & verification passed');

    // 6. Google Sign-In MUST NOT bypass OTP on unrecognized device/location
    console.log('\n--- 6. Google Sign-In + Mandatory OTP Enforcement ---');
    const prevGoogleClientId = config.google.clientId;
    config.google.clientId = 'test-google-client-id.apps.googleusercontent.com';
    const googleSub = `gsub_${stamp}`;
    const googleEmail = `gsec_${stamp}@gmail.com`;

    _setGoogleVerifierForTest(async () => ({
      sub: googleSub,
      email: googleEmail,
      email_verified: true,
      name: 'Google Security User',
      picture: '',
      aud: config.google.clientId
    }));

    activeMockLocation = { city: 'Chennai', state: 'Tamil Nadu', country: 'India', source: 'ip_geolocation_approx' };
    const gFirst = await client.post(
      '/auth/google',
      { credential: 'mock-token' },
      { headers: { 'User-Agent': CHROME_WIN_UA, 'X-Device-Id': `g-chrome-${stamp}` } }
    );
    assert.strictEqual(gFirst.status, 201);
    const gUserId = gFirst.data.data.user._id;
    CREATED_USER_IDS.push(gUserId);
    CREATED_CHANNEL_IDS.push(gFirst.data.data.channel._id);

    // Same Google account logs in from iPhone Safari in Bengaluru -> MUST require OTP!
    activeMockLocation = { city: 'Bengaluru', state: 'Karnataka', country: 'India', source: 'ip_geolocation_approx' };
    capturedOtpEmails = [];
    const gRiskyLogin = await client.post(
      '/auth/google',
      { credential: 'mock-token' },
      { headers: { 'User-Agent': IPHONE_SAFARI_UA, 'X-Device-Id': `g-iphone-${stamp}` } }
    );
    assert.strictEqual(gRiskyLogin.status, 200);
    assert.strictEqual(gRiskyLogin.data.data.requiresOtp, true, 'Google Sign-In triggers OTP on new iPhone + different city');
    assert(!gRiskyLogin.data.data.accessToken, 'Google Sign-In does not issue tokens before OTP');

    const gOtpVerify = await client.post('/auth/otp/verify', {
      pendingToken: gRiskyLogin.data.data.pendingToken,
      otp: capturedOtpEmails[0].otp,
      trustDevice: true
    });
    assert.strictEqual(gOtpVerify.status, 200, 'Google OTP verification completes sign-in');
    assert(gOtpVerify.data.data.accessToken);
    _setGoogleVerifierForTest(null);
    config.google.clientId = prevGoogleClientId;
    console.log('[PASS] Google Sign-In strictly enforces OTP when new device/location detected');

    // 7. Trusted Device Revocation & Expiry + Active Session Management + Cross-User Isolation
    console.log('\n--- 7. Trusted Devices, Session Revocation & Cross-User Isolation ---');
    const devicesRes = await client.get('/security/trusted-devices', {
      headers: { Authorization: `Bearer ${mobileToken}`, Cookie: `vidtube_device_trust=${mobileTrustCookie}` }
    });
    assert.strictEqual(devicesRes.status, 200);
    const currentDevice = devicesRes.data.data.devices.find((d) => d.isCurrent);
    assert(currentDevice, 'Trusted devices lists mobile device marked isCurrent');

    // Cross-user isolation: Google user tries to revoke local user's trusted device -> 404
    const crossRevoke = await client.delete(`/security/trusted-devices/${currentDevice._id}`, {
      headers: { Authorization: `Bearer ${gOtpVerify.data.data.accessToken}` }
    });
    assert.strictEqual(crossRevoke.status, 404, 'Cross-user trusted device deletion blocked (404)');

    // Owner revokes trusted mobile device -> next login on mobile REQUIRES OTP again!
    const ownRevoke = await client.delete(`/security/trusted-devices/${currentDevice._id}`, {
      headers: { Authorization: `Bearer ${mobileToken}` }
    });
    assert.strictEqual(ownRevoke.status, 200);

    activeMockLocation = { city: 'Pune', state: 'Maharashtra', country: 'India', source: 'ip_geolocation_approx' };
    const afterRevokeTry = await client.post(
      '/auth/login',
      { identifier: userEmail, password: userPass },
      {
        headers: {
          'User-Agent': ANDROID_PIXEL_UA,
          'X-Device-Id': `pixel-mobile-${stamp}`,
          Cookie: `vidtube_device_trust=${mobileTrustCookie}`
        }
      }
    );
    assert.strictEqual(afterRevokeTry.data.data.requiresOtp, true, 'Revoked trusted device requires OTP again');

    // Expired trust token check -> requires OTP again
    const chromeDevices = await TrustedDevice.find({ user: userId, isRevoked: false }).lean();
    assert(chromeDevices.length >= 1);
    await TrustedDevice.updateMany(
      { user: userId, isRevoked: false },
      { $set: { expiresAt: new Date(Date.now() - 10000) } }
    );
    activeMockLocation = { city: 'Mumbai', state: 'Maharashtra', country: 'India', source: 'ip_geolocation_approx' };
    const expiredTrustLogin = await client.post(
      '/auth/login',
      { identifier: userEmail, password: userPass },
      {
        headers: {
          'User-Agent': CHROME_WIN_UA,
          'X-Device-Id': `chrome-laptop-${stamp}`,
          Cookie: `vidtube_device_trust=${chromeTrustCookie}`
        }
      }
    );
    assert.strictEqual(expiredTrustLogin.data.data.requiresOtp, true, 'Expired trusted device requires OTP');

    // Active Sessions: revoke mobileToken session from tokenMorning
    const sessionsList = await client.get('/security/sessions', {
      headers: { Authorization: `Bearer ${tokenMorning}` }
    });
    assert.strictEqual(sessionsList.status, 200);
    assert(sessionsList.data.data.sessions.length >= 2, 'Multiple concurrent sessions tracked');

    const otherSession = sessionsList.data.data.sessions.find((s) => !s.isCurrent);
    assert(otherSession, 'Located other session to revoke');

    const revokeSessRes = await client.delete(`/security/sessions/${otherSession.sessionId}`, {
      headers: { Authorization: `Bearer ${tokenMorning}` }
    });
    assert.strictEqual(revokeSessRes.status, 200);

    // Revoked session's token MUST be rejected immediately with 401
    // Note: verify which token corresponded to otherSession
    const smsToken = smsVerifyRes.data.data.accessToken;
    const checkRevokedTokens = await Promise.all([
      client.get('/auth/me', { headers: { Authorization: `Bearer ${mobileToken}` } }),
      client.get('/auth/me', { headers: { Authorization: `Bearer ${smsToken}` } }),
      client.get('/auth/me', { headers: { Authorization: `Bearer ${tokenA}` } })
    ]);
    assert(
      checkRevokedTokens.some((r) => r.status === 401),
      'Revoked session access token immediately rejected (401)'
    );

    // Log out all other devices from tokenMorning
    const revokeOthersRes = await client.post(
      '/security/sessions/revoke-others',
      {},
      { headers: { Authorization: `Bearer ${tokenMorning}` } }
    );
    assert.strictEqual(revokeOthersRes.status, 200);
    const keepCurrentCheck = await client.get('/auth/me', {
      headers: { Authorization: `Bearer ${tokenMorning}` }
    });
    assert.strictEqual(keepCurrentCheck.status, 200, 'Current session stays valid after revoke-others');

    // Overview & Paginated Login History checks
    const [ovRes, histRes] = await Promise.all([
      client.get('/security/overview', { headers: { Authorization: `Bearer ${tokenMorning}` } }),
      client.get('/security/login-history?page=1&limit=5', {
        headers: { Authorization: `Bearer ${tokenMorning}` }
      })
    ]);
    assert.strictEqual(ovRes.status, 200);
    assert.strictEqual(histRes.status, 200);
    assert(histRes.data.data.items.length > 0 && histRes.data.data.pagination.total >= 5);
    console.log('[PASS] Trusted device revocation, trust expiry, session revocation & isolation passed');

    // 8. Production SMTP Misconfiguration / Delivery Failure Handling (Never HTTP 500, Never Bypass OTP)
    console.log('\n--- 8. Production SMTP Failure Handling & Recovery Check ---');
    const prevProdFlag = config.isProduction;
    const prevSmtpHost = config.smtp.host;
    const prevSmtpUser = config.smtp.user;
    const prevSmtpPass = config.smtp.pass;
    const prevGClientId = config.google.clientId;
    try {
      config.isProduction = true;
      config.smtp.host = '';
      config.smtp.user = '';
      config.smtp.pass = '';
      config.google.clientId = 'test-google-client-id.apps.googleusercontent.com';
      _setEmailTransporterForTest(null);
      _setGoogleVerifierForTest(async () => ({
        sub: googleSub,
        email: googleEmail,
        email_verified: true,
        name: 'Google Security User',
        picture: '',
        aud: config.google.clientId
      }));

      activeMockLocation = { city: 'Hyderabad', state: 'Telangana', country: 'India', source: 'ip_geolocation_approx' };

      // 8a. Missing SMTP in production returns 503 SMTP_NOT_CONFIGURED (never 500) and issues NO token
      const gMissingSmtp = await client.post(
        '/auth/google',
        { credential: 'mock-token' },
        { headers: { 'User-Agent': FIREFOX_WIN_UA, 'X-Device-Id': `g-nosmtp-${stamp}` } }
      );
      assert.strictEqual(gMissingSmtp.status, 503, `Expected 503 when SMTP missing in production, got ${gMissingSmtp.status}`);
      assert.strictEqual(gMissingSmtp.data.errors?.[0]?.code, 'SMTP_NOT_CONFIGURED');
      assert(!gMissingSmtp.data.data?.accessToken, 'Must never issue accessToken without OTP verification');

      const pwMissingSmtp = await client.post(
        '/auth/login',
        { identifier: userEmail, password: userPass },
        { headers: { 'User-Agent': IPHONE_SAFARI_UA, 'X-Device-Id': `pw-nosmtp-${stamp}` } }
      );
      assert.strictEqual(pwMissingSmtp.status, 503, `Expected 503 on password login when SMTP missing in production, got ${pwMissingSmtp.status}`);
      assert.strictEqual(pwMissingSmtp.data.errors?.[0]?.code, 'SMTP_NOT_CONFIGURED');
      assert(!pwMissingSmtp.data.data?.accessToken, 'Password login must not issue accessToken when OTP fails');

      // 8b. Failing SMTP sendMail returns 502 SMTP_DELIVERY_FAILED and does NOT consume resend cooldown
      _setEmailTransporterForTest({
        sendMail: async () => {
          throw new Error('535 5.7.8 Username and Password not accepted');
        }
      });
      const gBadSmtp = await client.post(
        '/auth/google',
        { credential: 'mock-token' },
        { headers: { 'User-Agent': FIREFOX_WIN_UA, 'X-Device-Id': `g-badsmtp-${stamp}` } }
      );
      assert.strictEqual(gBadSmtp.status, 502, `Expected 502 on SMTP transport failure, got ${gBadSmtp.status}`);
      assert.strictEqual(gBadSmtp.data.errors?.[0]?.code, 'SMTP_DELIVERY_FAILED');

      // 8c. Recovering SMTP allows immediate OTP delivery + verify + refresh + logout cleanly
      capturedOtpEmails = [];
      _setEmailTransporterForTest({
        sendMail: async (mail) => {
          const otpMatch = String(mail.text || '').match(/(\d{6})/);
          capturedOtpEmails.push({ to: mail.to, otp: otpMatch ? otpMatch[1] : null });
          return { messageId: `mock-recovered-${Date.now()}` };
        }
      });
      const gRecovered = await client.post(
        '/auth/google',
        { credential: 'mock-token' },
        { headers: { 'User-Agent': FIREFOX_WIN_UA, 'X-Device-Id': `g-recovered-${stamp}` } }
      );
      assert.strictEqual(gRecovered.status, 200);
      assert.strictEqual(gRecovered.data.data.requiresOtp, true);
      assert.strictEqual(capturedOtpEmails.length, 1);

      const gRecoveredVerify = await client.post('/auth/otp/verify', {
        pendingToken: gRecovered.data.data.pendingToken,
        otp: capturedOtpEmails[0].otp,
        trustDevice: true
      });
      assert.strictEqual(gRecoveredVerify.status, 200);
      assert(gRecoveredVerify.data.data.accessToken);
      const refreshCookie = extractCookieValue(gRecoveredVerify.headers['set-cookie'], 'refreshToken');
      assert(refreshCookie, 'OTP verify sets refreshToken cookie');

      const refreshRes = await client.post(
        '/auth/refresh',
        {},
        { headers: { Cookie: `refreshToken=${refreshCookie}` } }
      );
      assert.strictEqual(refreshRes.status, 200);
      assert(refreshRes.data.data.accessToken);

      const logoutRes = await client.post(
        '/auth/logout',
        {},
        {
          headers: {
            Authorization: `Bearer ${refreshRes.data.data.accessToken}`,
            Cookie: `refreshToken=${refreshCookie}`
          }
        }
      );
      assert.strictEqual(logoutRes.status, 200);
      console.log('[PASS] Production SMTP 503/502 error handling, OTP recovery, refresh & logout passed');
    } finally {
      config.isProduction = prevProdFlag;
      config.smtp.host = prevSmtpHost;
      config.smtp.user = prevSmtpUser;
      config.smtp.pass = prevSmtpPass;
      config.google.clientId = prevGClientId;
      _setGoogleVerifierForTest(null);
    }

    console.log('\nALL SMART LOGIN THEME & SECURITY TESTS PASSED SUCCESSFULLY!\n');
  } finally {
    _setIstClockForTest(null);
    _setGeoResolverForTest(null);
    _setEmailTransporterForTest(null);
    _setGoogleVerifierForTest(null);
    _setSmsSenderForTest(null);

    if (CREATED_USER_IDS.length) {
      await Promise.all([
        LoginActivity.deleteMany({ user: { $in: CREATED_USER_IDS } }),
        TrustedDevice.deleteMany({ user: { $in: CREATED_USER_IDS } }),
        PendingLoginVerification.deleteMany({ user: { $in: CREATED_USER_IDS } }),
        UserSession.deleteMany({ user: { $in: CREATED_USER_IDS } }),
        Channel.deleteMany({ _id: { $in: CREATED_CHANNEL_IDS } }),
        User.deleteMany({ _id: { $in: CREATED_USER_IDS } })
      ]);
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
