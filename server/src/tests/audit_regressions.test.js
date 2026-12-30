/**
 * VidTube Deep Audit Regression Test Suite
 * Verifies P0/P1/P2/P3 security, DB partial index, entitlement, moderation,
 * studio IDOR, Razorpay concurrency, download HEAD/rollback, and auth fixes.
 *
 * Run via: npm run test:audit --workspace=server
 */
const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const axios = require('axios');
const mongoose = require('mongoose');
const app = require('../app');
const { config } = require('../config/env');
const { ensureCriticalIndexes } = require('../config/db');
const User = require('../models/User');
const Channel = require('../models/Channel');
const Video = require('../models/Video');
const Short = require('../models/Short');
const Like = require('../models/Like');
const WatchHistory = require('../models/WatchHistory');
const Playlist = require('../models/Playlist');
const { Course } = require('../models/Course');
const Report = require('../models/Report');
const AuditLog = require('../models/AuditLog');
const { DownloadSession } = require('../models/DownloadSession');
const { DownloadHistory } = require('../models/DownloadHistory');
const { QuotaBucket } = require('../models/QuotaBucket');
const { MembershipPlan } = require('../models/MembershipPlan');
const { UserMembership } = require('../models/UserMembership');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const { Invoice } = require('../models/Invoice');
const { WebhookEvent } = require('../models/WebhookEvent');
const { SubscriptionLifecycleLog } = require('../models/SubscriptionLifecycleLog');
const { EmailJob } = require('../models/EmailJob');
const { _setGoogleVerifierForTest } = require('../services/googleAuth.service');
const { _setRazorpayClientForTest, finalizeCapturedPayment } = require('../services/razorpay.service');
const { ensureDefaultPlans } = require('../services/membership.service');
const { USER_ROLES, VIDEO_VISIBILITY, VIDEO_PROCESSING_STATUS } = require('../constants/appConstants');

let serverInstance = null;
let client = null;
const CREATED_USER_IDS = [];
const CREATED_CHANNEL_IDS = [];
const CREATED_VIDEO_IDS = [];
const CREATED_SHORT_IDS = [];
const CREATED_PLAYLIST_IDS = [];
const CREATED_COURSE_IDS = [];

async function registerUser(tag, stamp, role = USER_ROLES.USER) {
  const res = await client.post('/auth/register', {
    name: `Audit ${tag}`,
    username: `aud_${tag}_${stamp}`,
    email: `aud_${tag}_${stamp}@audit.local`,
    password: 'StrongPassword1!',
    confirmPassword: 'StrongPassword1!'
  });
  assert.strictEqual(res.status, 201, `Register ${tag} failed: ${JSON.stringify(res.data)}`);
  const { user, channel, accessToken } = res.data.data;
  CREATED_USER_IDS.push(user._id);
  if (channel?._id) CREATED_CHANNEL_IDS.push(channel._id);

  if (role !== USER_ROLES.USER) {
    await User.findByIdAndUpdate(user._id, { $set: { role } });
    const loginRes = await client.post('/auth/login', {
      identifier: user.email,
      password: 'StrongPassword1!'
    });
    assert.strictEqual(loginRes.status, 200);
    return {
      userId: user._id,
      channelId: channel?._id,
      token: loginRes.data.data.accessToken,
      headers: { Authorization: `Bearer ${loginRes.data.data.accessToken}` }
    };
  }

  return {
    userId: user._id,
    channelId: channel?._id,
    token: accessToken,
    headers: { Authorization: `Bearer ${accessToken}` }
  };
}

async function runTests() {
  console.log('\n=== STARTING VIDTUBE DEEP AUDIT REGRESSION SUITE ===\n');
  await mongoose.connect(config.mongodbUri);
  await ensureCriticalIndexes();
  await ensureDefaultPlans();

  const server = http.createServer(app);
  await new Promise((resolve) => {
    serverInstance = server.listen(0, '127.0.0.1', () => {
      const port = serverInstance.address().port;
      client = axios.create({
        baseURL: `http://127.0.0.1:${port}/api`,
        proxy: false,
        validateStatus: () => true
      });
      resolve();
    });
  });

  const stamp = Date.now();
  const prevGoogleId = config.google.clientId;
  const prevProd = config.isProduction;
  const prevRzpKey = config.razorpay.keyId;
  const prevRzpSecret = config.razorpay.keySecret;
  const prevWebhookSecret = config.razorpay.webhookSecret;

  try {
    const creator = await registerUser('creator', stamp);
    const otherUser = await registerUser('other', stamp);
    const admin = await registerUser('admin', stamp, USER_ROLES.ADMIN);
    const superAdmin = await registerUser('sadmin', stamp, USER_ROLES.SUPER_ADMIN);

    // 1. Like & WatchHistory partialFilterExpression allows multiple Shorts per user
    const [short1, short2] = await Promise.all([
      Short.create({
        title: `Audit Short One ${stamp}`,
        videoUrl: 'https://example.com/s1.mp4',
        publicId: `s1_${stamp}`,
        duration: 15,
        visibility: VIDEO_VISIBILITY.PUBLIC,
        processingStatus: VIDEO_PROCESSING_STATUS.READY,
        isPublished: true,
        channel: creator.channelId,
        owner: creator.userId
      }),
      Short.create({
        title: `Audit Short Two ${stamp}`,
        videoUrl: 'https://example.com/s2.mp4',
        publicId: `s2_${stamp}`,
        duration: 20,
        visibility: VIDEO_VISIBILITY.PUBLIC,
        processingStatus: VIDEO_PROCESSING_STATUS.READY,
        isPublished: true,
        channel: creator.channelId,
        owner: creator.userId
      })
    ]);
    CREATED_SHORT_IDS.push(short1._id, short2._id);

    const likeS1 = await client.post(
      `/engagement/short/${short1._id}/reaction`,
      { reaction: 'like' },
      { headers: otherUser.headers }
    );
    const likeS2 = await client.post(
      `/engagement/short/${short2._id}/reaction`,
      { reaction: 'like' },
      { headers: otherUser.headers }
    );
    assert.strictEqual(likeS1.status, 200);
    assert.strictEqual(likeS2.status, 200, 'Second Short reaction must not hit sparse null E11000');

    const histS1 = await client.post(
      '/history/track',
      { contentType: 'Short', shortId: short1._id, watchedSeconds: 10, duration: 15 },
      { headers: otherUser.headers }
    );
    const histS2 = await client.post(
      '/history/track',
      { contentType: 'Short', shortId: short2._id, watchedSeconds: 12, duration: 20 },
      { headers: otherUser.headers }
    );
    assert.strictEqual(histS1.status, 200);
    assert.strictEqual(histS2.status, 200, 'Second Short history track must not hit sparse null E11000');
    console.log('[PASS] 1. Partial unique indexes support multi-Short Likes & WatchHistory cleanly');

    // 2. Premium URL stripping across public endpoints + Course isDeleted/IDOR + Moderation Lock + super_admin
    const [freeVid, silverVid, privOtherVid] = await Promise.all([
      Video.create({
        title: `Audit Free Video ${stamp}`,
        videoUrl: 'https://example.com/free-aud.mp4',
        hlsUrl: 'https://example.com/free-aud.m3u8',
        duration: 120,
        visibility: VIDEO_VISIBILITY.PUBLIC,
        processingStatus: VIDEO_PROCESSING_STATUS.READY,
        isPublished: true,
        requiredTier: 'free',
        channel: creator.channelId,
        owner: creator.userId
      }),
      Video.create({
        title: `Audit Silver Secret ${stamp}`,
        videoUrl: 'https://example.com/silver-aud-secret.mp4',
        hlsUrl: 'https://example.com/silver-aud-secret.m3u8',
        duration: 240,
        visibility: VIDEO_VISIBILITY.PUBLIC,
        processingStatus: VIDEO_PROCESSING_STATUS.READY,
        isPublished: true,
        requiredTier: 'silver',
        isPremium: true,
        channel: creator.channelId,
        owner: creator.userId
      }),
      Video.create({
        title: `Private Other Secret ${stamp}`,
        videoUrl: 'https://example.com/priv-other.mp4',
        duration: 60,
        visibility: VIDEO_VISIBILITY.PRIVATE,
        processingStatus: VIDEO_PROCESSING_STATUS.READY,
        isPublished: false,
        channel: otherUser.channelId,
        owner: otherUser.userId
      })
    ]);
    CREATED_VIDEO_IDS.push(freeVid._id, silverVid._id, privOtherVid._id);

    // Course creation strips unowned private videos & returns owned course videos without broken isDeleted:false
    const courseRes = await client.post(
      '/courses',
      {
        title: `Audit Course ${stamp}`,
        requiredTier: 'silver',
        videos: [silverVid._id, privOtherVid._id]
      },
      { headers: creator.headers }
    );
    assert.strictEqual(courseRes.status, 201);
    const courseId = courseRes.data.data._id;
    CREATED_COURSE_IDS.push(courseId);
    assert.strictEqual(courseRes.data.data.videos.length, 1, 'Must ignore unowned private video IDs');

    const courseDetail = await client.get(`/courses/${courseId}`, { headers: creator.headers });
    assert.strictEqual(courseDetail.status, 200);
    assert.strictEqual(courseDetail.data.data.videos.length, 1, 'Course detail must return linked Video docs');

    // Public endpoints strip silver videoUrl/hlsUrl but keep free videoUrl
    const [pubFeed, searchRes, chanRes] = await Promise.all([
      client.get('/videos?limit=50'),
      client.get(`/search?q=${stamp}`),
      client.get(`/channels/${creator.channelId}`)
    ]);
    const checkListSanitized = (arr, label) => {
      const s = arr.find((v) => String(v._id) === String(silverVid._id));
      const f = arr.find((v) => String(v._id) === String(freeVid._id));
      assert(s, `${label}: silver video present`);
      assert.strictEqual(s.videoUrl, undefined, `${label}: silver videoUrl must be stripped`);
      assert.strictEqual(s.hlsUrl, undefined, `${label}: silver hlsUrl must be stripped`);
      assert.strictEqual(s.isLocked, true, `${label}: silver marked isLocked`);
      if (f) assert(f.videoUrl, `${label}: free video keeps videoUrl`);
    };
    checkListSanitized(pubFeed.data.data.videos, 'GET /videos');
    checkListSanitized(searchRes.data.data.videos, 'GET /search');
    checkListSanitized(chanRes.data.data.videos, 'GET /channels/:id');

    // Private video cannot be added to other user's playlist or Watch Later
    const wlPrivTry = await client.post(`/watch-later/${privOtherVid._id}`, {}, { headers: creator.headers });
    assert.strictEqual(wlPrivTry.status, 403, 'Cannot add another user private video to Watch Later');

    const plCreatePrivTry = await client.post(
      '/playlists',
      { title: 'Pl IDOR Try', videoId: privOtherVid._id },
      { headers: creator.headers }
    );
    assert.strictEqual(plCreatePrivTry.status, 403, 'Cannot create playlist with other private video');

    // super_admin can view private video
    const sAdminPrivView = await client.get(`/videos/${privOtherVid._id}`, { headers: superAdmin.headers });
    assert.strictEqual(sAdminPrivView.status, 200, 'super_admin allowed to inspect private video');

    // Admin removes freeVid; owner cannot republish via updateVisibility / updateVideo / studio
    const modRem = await client.patch(
      `/admin/videos/${freeVid._id}/moderation`,
      { action: 'removed', reason: 'Policy violation' },
      { headers: admin.headers }
    );
    assert.strictEqual(modRem.status, 200);

    const repubTry1 = await client.patch(
      `/videos/${freeVid._id}/visibility`,
      { visibility: 'public' },
      { headers: creator.headers }
    );
    assert.strictEqual(repubTry1.status, 403, 'Creator blocked from republishing removed video');

    const repubTry2 = await client.patch(
      `/studio/content/${freeVid._id}`,
      { visibility: 'public' },
      { headers: creator.headers }
    );
    assert.strictEqual(repubTry2.status, 403, 'Studio blocked from republishing removed video');
    console.log('[PASS] 2. Premium URL stripping, Course/Playlist IDOR, super_admin & moderation lock passed');

    // 3. Studio comments IDOR + handle consistency + channel suspension
    const studioCommentIdor = await client.get(`/studio/comments?contentId=${privOtherVid._id}`, {
      headers: creator.headers
    });
    assert.strictEqual(studioCommentIdor.status, 403, 'Cross-creator Studio comments contentId blocked');

    const cleanH = `audh_${stamp}`;
    const custRes = await client.patch(
      '/studio/channel',
      { handle: cleanH },
      { headers: creator.headers }
    );
    assert.strictEqual(custRes.status, 200);
    assert.strictEqual(custRes.data.data.handle, `@${cleanH}`, 'Studio stores @handle consistently');
    const getByHandle = await client.get(`/channels/@${cleanH}`);
    assert.strictEqual(getByHandle.status, 200, 'GET /channels/@handle resolves after Studio save');

    await Channel.findByIdAndUpdate(creator.channelId, { $set: { status: 'suspended' } });
    const suspChanGet = await client.get(`/channels/${creator.channelId}`);
    assert.strictEqual(suspChanGet.status, 403, 'Suspended channel blocked on public GET');
    await Channel.findByIdAndUpdate(creator.channelId, { $set: { status: 'active' } });
    console.log('[PASS] 3. Studio comment IDOR, @handle consistency & suspended channel checks passed');

    // 4. Admin filter hardening + invalid action 400 + user_suspended report resolution
    const injTry = await client.get('/admin/users?role[$ne]=user&sortBy=passwordHash', {
      headers: admin.headers
    });
    assert.strictEqual(injTry.status, 200, 'Operator object filter safely ignored without error');

    const badModAction = await client.patch(
      `/admin/videos/${silverVid._id}/moderation`,
      { action: 'bogus_action' },
      { headers: admin.headers }
    );
    assert.strictEqual(badModAction.status, 400, 'Invalid moderation action rejected with 400');

    const repCreate = await client.post(
      '/reports',
      { contentType: 'video', contentId: silverVid._id, reason: 'spam', description: 'Suspicious spam' },
      { headers: otherUser.headers }
    );
    assert.strictEqual(repCreate.status, 201);
    const repResolve = await client.patch(
      `/admin/reports/${repCreate.data.data._id}`,
      { status: 'resolved', action: 'user_suspended', notes: 'Suspended reporter target' },
      { headers: admin.headers }
    );
    assert.strictEqual(repResolve.status, 200, `user_suspended report action failed: ${JSON.stringify(repResolve.data)}`);
    const suspendedCreator = await User.findById(creator.userId).lean();
    assert.strictEqual(suspendedCreator.accountStatus, 'suspended', 'user_suspended action suspends target user');
    await User.findByIdAndUpdate(creator.userId, { $set: { accountStatus: 'active' } });
    console.log('[PASS] 4. Admin filter hardening, action validation & user_suspended resolution passed');

    // 5. Webhook rawBody requirement, payment.authorized ignored, and atomic concurrent finalization
    config.razorpay.keyId = 'rzp_test_aud_key';
    config.razorpay.keySecret = 'rzp_aud_secret';
    config.razorpay.webhookSecret = 'rzp_aud_wh_secret';

    const bronzePlan = await MembershipPlan.findOne({ tier: 'bronze' });
    await MembershipPlan.updateOne({ _id: bronzePlan._id }, { $set: { isDefaultPlaceholder: false } });

    const whBody = JSON.stringify({
      event: 'payment.authorized',
      payload: {
        payment: { entity: { id: `pay_auth_${stamp}`, order_id: `ord_auth_${stamp}`, amount: 9900, method: 'upi' } }
      }
    });
    const whSig = crypto.createHmac('sha256', config.razorpay.webhookSecret).update(whBody).digest('hex');

    const authTx = await PaymentTransaction.create({
      user: otherUser.userId,
      planTier: 'bronze',
      previousTier: 'free',
      billingCycle: 'monthly',
      validityDays: 30,
      actionType: 'subscribe',
      razorpayOrderId: `ord_auth_${stamp}`,
      amountInPaise: 9900,
      currency: 'INR',
      receipt: `aud_rcp_${stamp}`
    });

    const authWhRes = await axios.post(`http://127.0.0.1:${serverInstance.address().port}/api/webhooks/razorpay`, whBody, {
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': whSig,
        'x-razorpay-event-id': `evt_auth_${stamp}`
      },
      proxy: false,
      validateStatus: () => true
    });
    assert.strictEqual(authWhRes.status, 200);
    const txAfterAuth = await PaymentTransaction.findById(authTx._id).lean();
    assert.strictEqual(txAfterAuth.status, 'created', 'payment.authorized webhook must NOT mark captured');

    // Concurrent finalizeCapturedPayment calls must only activate membership once
    const [fin1, fin2] = await Promise.all([
      finalizeCapturedPayment({ tx: authTx, paymentId: `pay_fin_${stamp}`, verifiedVia: 'checkout_verify' }),
      finalizeCapturedPayment({ tx: authTx, paymentId: `pay_fin_${stamp}`, verifiedVia: 'webhook' })
    ]);
    assert([fin1, fin2].some((r) => !r.alreadyFinalized) && [fin1, fin2].some((r) => r.alreadyFinalized));
    const invCount = await Invoice.countDocuments({ transaction: authTx._id });
    assert.strictEqual(invCount, 1, 'Concurrent finalization issues exactly 1 invoice');
    await MembershipPlan.updateOne({ _id: bronzePlan._id }, { $set: { isDefaultPlaceholder: bronzePlan.isDefaultPlaceholder } });
    console.log('[PASS] 5. Webhook payment.authorized guard & atomic concurrent payment finalization passed');

    // 6. Google-only user initial password set, suspended user password reset block, CORS 403
    config.google.clientId = 'aud-client.apps.googleusercontent.com';
    _setGoogleVerifierForTest(async () => ({
      sub: `aud_gsub_${stamp}`,
      email: `aud_g_${stamp}@gmail.com`,
      email_verified: true,
      name: 'Audit Google User',
      aud: config.google.clientId
    }));
    const gReg = await client.post('/auth/google', { credential: 'mock-tok' });
    assert.strictEqual(gReg.status, 201);
    const gUid = gReg.data.data.user._id;
    CREATED_USER_IDS.push(gUid);
    if (gReg.data.data.channel?._id) CREATED_CHANNEL_IDS.push(gReg.data.data.channel._id);

    const gSetPw = await client.post(
      '/users/change-password',
      { newPassword: 'NewGooglePass1!', confirmNewPassword: 'NewGooglePass1!' },
      { headers: { Authorization: `Bearer ${gReg.data.data.accessToken}` } }
    );
    assert.strictEqual(gSetPw.status, 200, 'Google-only account can set initial password without currentPassword');

    // Suspended user cannot complete password reset into an active session
    const resetTok = `aud_reset_${stamp}`;
    const resetHash = crypto.createHash('sha256').update(resetTok).digest('hex');
    await User.findByIdAndUpdate(gUid, {
      $set: { accountStatus: 'suspended', passwordResetToken: resetHash, passwordResetExpires: new Date(Date.now() + 60000) }
    });
    const suspReset = await client.post('/auth/reset-password', {
      token: resetTok,
      password: 'AnotherPassword1!',
      confirmPassword: 'AnotherPassword1!'
    });
    assert.strictEqual(suspReset.status, 403, 'Suspended user blocked from reset-password login');

    // Disallowed CORS origin returns 403 (not 500) in production mode
    config.isProduction = true;
    const corsCheck = await client.get('/health', {
      headers: { Origin: 'https://evil-origin.example.com' }
    });
    assert.strictEqual(corsCheck.status, 403, 'Disallowed CORS origin returns 403 instead of 500');
    console.log('[PASS] 6. Google initial password set, suspended reset block & CORS 403 passed');

    // 7. Download HEAD + progress rollback protection
    const dlBucketKey = new Date().toISOString().slice(0, 10);
    const dlSess = await DownloadSession.create({
      user: otherUser.userId,
      video: freeVid._id,
      membershipTier: 'free',
      quality: '480p',
      format: 'mp4',
      fileName: 'aud.mp4',
      tokenHash: crypto.createHash('sha256').update('aud-raw-tok').digest('hex'),
      dailyPeriodKey: dlBucketKey,
      monthlyPeriodKey: dlBucketKey.slice(0, 7),
      status: 'in_progress',
      downloadedBytes: 50000,
      expiresAt: new Date(Date.now() + 60000)
    });
    const qb = await QuotaBucket.create({
      user: otherUser.userId,
      periodType: 'daily',
      periodKey: dlBucketKey,
      used: 1
    });
    const progFail = await client.patch(
      `/downloads/sessions/${dlSess._id}`,
      { status: 'failed', downloadedBytes: 50000 },
      { headers: otherUser.headers }
    );
    assert.strictEqual(progFail.status, 200);
    assert.strictEqual(progFail.data.data.quotaRolledBack, false, 'Must not roll back quota when bytes already downloaded');
    const qbAfter = await QuotaBucket.findById(qb._id).lean();
    assert.strictEqual(qbAfter.used, 1, 'Quota remains consumed when downloadedBytes > 0');
    console.log('[PASS] 7. Download quota rollback abuse prevention passed');

    console.log('\nALL DEEP AUDIT REGRESSION TESTS PASSED!\n');
  } finally {
    config.google.clientId = prevGoogleId;
    config.isProduction = prevProd;
    config.razorpay.keyId = prevRzpKey;
    config.razorpay.keySecret = prevRzpSecret;
    config.razorpay.webhookSecret = prevWebhookSecret;
    _setGoogleVerifierForTest(null);
    _setRazorpayClientForTest(null);

    await Promise.all([
      Like.deleteMany({ user: { $in: CREATED_USER_IDS } }),
      WatchHistory.deleteMany({ user: { $in: CREATED_USER_IDS } }),
      Playlist.deleteMany({ owner: { $in: CREATED_USER_IDS } }),
      Course.deleteMany({ _id: { $in: CREATED_COURSE_IDS } }),
      Report.deleteMany({ contentId: { $in: CREATED_VIDEO_IDS } }),
      AuditLog.deleteMany({ admin: { $in: CREATED_USER_IDS } }),
      DownloadSession.deleteMany({ user: { $in: CREATED_USER_IDS } }),
      DownloadHistory.deleteMany({ user: { $in: CREATED_USER_IDS } }),
      QuotaBucket.deleteMany({ user: { $in: CREATED_USER_IDS } }),
      EmailJob.deleteMany({ user: { $in: CREATED_USER_IDS } }),
      SubscriptionLifecycleLog.deleteMany({ user: { $in: CREATED_USER_IDS } }),
      Invoice.deleteMany({ user: { $in: CREATED_USER_IDS } }),
      PaymentTransaction.deleteMany({ user: { $in: CREATED_USER_IDS } }),
      UserMembership.deleteMany({ user: { $in: CREATED_USER_IDS } }),
      WebhookEvent.deleteMany({ eventId: new RegExp(`${stamp}$`) }),
      Short.deleteMany({ _id: { $in: CREATED_SHORT_IDS } }),
      Video.deleteMany({ _id: { $in: CREATED_VIDEO_IDS } }),
      Channel.deleteMany({ _id: { $in: CREATED_CHANNEL_IDS } }),
      User.deleteMany({ _id: { $in: CREATED_USER_IDS } })
    ]);

    if (serverInstance) {
      await new Promise((resolve) => serverInstance.close(resolve));
    }
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('AUDIT REGRESSION TEST FAILURE:', err);
  process.exit(1);
});
