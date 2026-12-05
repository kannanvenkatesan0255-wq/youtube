/**
 * VidTube Subscription-Based Video Download Management Test Suite
 * Exercises all subscription tiers, quotas, concurrency race protection,
 * Razorpay HMAC signatures & idempotent webhooks, Range streaming, and edge cases.
 *
 * Run via: npm run test:downloads --workspace=server
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const axios = require('axios');
const mongoose = require('mongoose');
const app = require('../app');
const { config } = require('../config/env');
const User = require('../models/User');
const Channel = require('../models/Channel');
const Video = require('../models/Video');
const { MembershipPlan } = require('../models/MembershipPlan');
const { UserMembership } = require('../models/UserMembership');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const { WebhookEvent } = require('../models/WebhookEvent');
const { QuotaBucket } = require('../models/QuotaBucket');
const { DownloadSession } = require('../models/DownloadSession');
const { DownloadHistory } = require('../models/DownloadHistory');
const { RegisteredDevice } = require('../models/RegisteredDevice');
const {
  _setRazorpayClientForTest
} = require('../services/razorpay.service');
const {
  resolveEffectiveMembership
} = require('../services/membership.service');
const { USER_ROLES, VIDEO_VISIBILITY, VIDEO_PROCESSING_STATUS } = require('../constants/appConstants');

let serverInstance = null;
let client = null;
let serverUrl = '';
let tempVideoPath = '';

const CREATED_USER_IDS = [];
const CREATED_CHANNEL_IDS = [];
const CREATED_VIDEO_IDS = [];

const registerAndGetAuth = async ({ name, username, email, role = USER_ROLES.USER }) => {
  const res = await client.post('/auth/register', {
    name,
    username,
    email,
    password: 'Password@123',
    confirmPassword: 'Password@123'
  });
  assert.strictEqual(res.status, 201, `Register failed for ${email}: ${JSON.stringify(res.data)}`);
  const { user, accessToken } = res.data.data;
  CREATED_USER_IDS.push(user._id);

  if (role !== USER_ROLES.USER) {
    await User.updateOne({ _id: user._id }, { $set: { role } });
  }

  return {
    userId: user._id,
    token: accessToken,
    headers: { Authorization: `Bearer ${accessToken}` }
  };
};

async function runTests() {
  console.log('--- Starting Subscription & Video Download Test Suite ---');

  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(config.mongodbUri);
  }

  // Create real temporary video binary for genuine local Range & full stream tests
  tempVideoPath = path.join(os.tmpdir(), `vidtube_dl_test_${Date.now()}.mp4`);
  const sampleBuffer = Buffer.alloc(1024 * 64, 0x41); // 64 KB deterministic payload
  fs.writeFileSync(tempVideoPath, sampleBuffer);

  const server = http.createServer(app);
  await new Promise((resolve) => {
    serverInstance = server.listen(0, () => {
      const port = serverInstance.address().port;
      serverUrl = `http://127.0.0.1:${port}`;
      client = axios.create({
        baseURL: `${serverUrl}/api`,
        proxy: false,
        validateStatus: () => true
      });
      resolve();
    });
  });

  const stamp = Date.now();
  const owner = await registerAndGetAuth({
    name: 'Creator Owner',
    username: `creator_${stamp}`,
    email: `creator_${stamp}@test.local`
  });
  const viewerA = await registerAndGetAuth({
    name: 'Viewer Alpha',
    username: `viewera_${stamp}`,
    email: `viewera_${stamp}@test.local`
  });
  const viewerB = await registerAndGetAuth({
    name: 'Viewer Beta',
    username: `viewerb_${stamp}`,
    email: `viewerb_${stamp}@test.local`
  });
  const moderator = await registerAndGetAuth({
    name: 'Mod User',
    username: `mod_${stamp}`,
    email: `mod_${stamp}@test.local`,
    role: USER_ROLES.MODERATOR
  });
  const admin = await registerAndGetAuth({
    name: 'Admin User',
    username: `admin_${stamp}`,
    email: `admin_${stamp}@test.local`,
    role: USER_ROLES.ADMIN
  });

  // Create Channel + Test Videos (public downloadable, disabled download, private, processing, second public)
  const channel = await Channel.create({
    name: `Test Studio ${stamp}`,
    handle: `teststudio_${stamp}`,
    owner: owner.userId
  });
  CREATED_CHANNEL_IDS.push(channel._id);

  const publicVideo1 = await Video.create({
    title: 'Sample Public Video 1',
    videoUrl: tempVideoPath,
    format: 'mp4',
    resolution: '1080p',
    fileSize: sampleBuffer.length,
    visibility: VIDEO_VISIBILITY.PUBLIC,
    processingStatus: VIDEO_PROCESSING_STATUS.READY,
    isPublished: true,
    allowDownload: true,
    channel: channel._id,
    owner: owner.userId
  });
  const publicVideo2 = await Video.create({
    title: 'Sample Public Video 2',
    videoUrl: tempVideoPath,
    format: 'mp4',
    resolution: '720p',
    fileSize: sampleBuffer.length,
    visibility: VIDEO_VISIBILITY.PUBLIC,
    processingStatus: VIDEO_PROCESSING_STATUS.READY,
    isPublished: true,
    allowDownload: true,
    channel: channel._id,
    owner: owner.userId
  });
  const publicVideo3 = await Video.create({
    title: 'Sample Public Video 3',
    videoUrl: tempVideoPath,
    format: 'mp4',
    resolution: '720p',
    fileSize: sampleBuffer.length,
    visibility: VIDEO_VISIBILITY.PUBLIC,
    processingStatus: VIDEO_PROCESSING_STATUS.READY,
    isPublished: true,
    allowDownload: true,
    channel: channel._id,
    owner: owner.userId
  });
  const disabledVideo = await Video.create({
    title: 'Creator Disabled Downloads Video',
    videoUrl: tempVideoPath,
    format: 'mp4',
    visibility: VIDEO_VISIBILITY.PUBLIC,
    processingStatus: VIDEO_PROCESSING_STATUS.READY,
    isPublished: true,
    allowDownload: false,
    channel: channel._id,
    owner: owner.userId
  });
  const privateVideo = await Video.create({
    title: 'Private Owner Video',
    videoUrl: tempVideoPath,
    format: 'mp4',
    visibility: VIDEO_VISIBILITY.PRIVATE,
    processingStatus: VIDEO_PROCESSING_STATUS.READY,
    isPublished: false,
    allowDownload: true,
    channel: channel._id,
    owner: owner.userId
  });
  const processingVideo = await Video.create({
    title: 'Still Processing Video',
    videoUrl: tempVideoPath,
    format: 'mp4',
    visibility: VIDEO_VISIBILITY.PUBLIC,
    processingStatus: VIDEO_PROCESSING_STATUS.PROCESSING,
    isPublished: true,
    allowDownload: true,
    channel: channel._id,
    owner: owner.userId
  });
  CREATED_VIDEO_IDS.push(
    publicVideo1._id,
    publicVideo2._id,
    publicVideo3._id,
    disabledVideo._id,
    privateVideo._id,
    processingVideo._id
  );

  // 1. Plan seeding & Free 1/day mandatory verification
  const plansRes = await client.get('/memberships/plans');
  assert.strictEqual(plansRes.status, 200);
  const plans = plansRes.data.data.plans;
  assert.strictEqual(plans.length, 4, 'All 4 plans (Free/Bronze/Silver/Gold) seeded');
  const freePlan = plans.find((p) => p.tier === 'free');
  assert.strictEqual(freePlan.dailyDownloadLimit, 1, 'Free plan strictly enforces 1 download/day');

  // 2. Unauthenticated rejection
  const unauthRes = await client.post('/downloads/authorize', { videoId: publicVideo1._id });
  assert.strictEqual(unauthRes.status, 401);

  // 3. Video visibility, processing & allowDownload enforcement
  const privRes = await client.get(`/downloads/eligibility/${privateVideo._id}`, {
    headers: viewerA.headers
  });
  assert.strictEqual(privRes.data.data.eligible, false);
  assert.strictEqual(privRes.data.data.code, 'VIDEO_PRIVATE');

  const ownerPrivRes = await client.get(`/downloads/eligibility/${privateVideo._id}`, {
    headers: owner.headers
  });
  assert.strictEqual(ownerPrivRes.data.data.eligible, true, 'Owner can download own private video');

  const procRes = await client.get(`/downloads/eligibility/${processingVideo._id}`, {
    headers: viewerA.headers
  });
  assert.strictEqual(procRes.data.data.code, 'VIDEO_PROCESSING');

  const disRes = await client.get(`/downloads/eligibility/${disabledVideo._id}`, {
    headers: viewerA.headers
  });
  assert.strictEqual(disRes.data.data.code, 'DOWNLOAD_DISABLED');

  // 4. Quality restriction check on Free tier
  const hdAttempt = await client.get(`/downloads/eligibility/${publicVideo1._id}?quality=1080p`, {
    headers: viewerA.headers
  });
  assert.strictEqual(hdAttempt.data.data.eligible, false);
  assert.strictEqual(hdAttempt.data.data.code, 'QUALITY_NOT_ALLOWED');

  // 5. Concurrent final-quota race test on Free user (1/day): 5 concurrent requests, strictly 1 succeeds!
  const raceResults = await Promise.all(
    [1, 2, 3, 4, 5].map(() =>
      client.post(
        '/downloads/authorize',
        { videoId: publicVideo1._id, quality: '480p' },
        { headers: { ...viewerA.headers, 'X-Device-Id': 'dev-a-1' } }
      )
    )
  );
  const raceSuccesses = raceResults.filter((r) => r.status === 201);
  const raceRejections = raceResults.filter((r) => r.status === 403);
  assert.strictEqual(raceSuccesses.length, 1, 'Atomic reservation permits strictly 1 under race');
  assert.strictEqual(raceRejections.length, 4, 'Remaining 4 concurrent hits rejected at quota cap');

  const firstSession = raceSuccesses[0].data.data.session;
  const firstDownloadUrl = raceSuccesses[0].data.data.downloadUrl;

  // 6. Stream verification: Range 206 Partial Content + Full download completion + Security tampering checks
  const forgedRes = await client.get(`/downloads/stream/${firstSession._id}?token=tampered.token`);
  assert.strictEqual(forgedRes.status, 403, 'Forged token rejected');

  const idorRes = await client.get(firstDownloadUrl.replace(/^\/api/, ''), {
    headers: viewerB.headers
  });
  assert.strictEqual(idorRes.status, 403, 'User B cannot stream User A download session');

  const rangeRes = await axios.get(`${serverUrl}${firstDownloadUrl}`, {
    headers: { ...viewerA.headers, Range: 'bytes=0-1023' },
    responseType: 'arraybuffer',
    proxy: false,
    validateStatus: () => true
  });
  assert.strictEqual(rangeRes.status, 206, 'Supports 206 Partial Content Range streaming');
  assert.strictEqual(rangeRes.data.byteLength, 1024);

  const fullStreamRes = await axios.get(`${serverUrl}${firstDownloadUrl}`, {
    headers: viewerA.headers,
    responseType: 'arraybuffer',
    proxy: false,
    validateStatus: () => true
  });
  assert.strictEqual(fullStreamRes.status, 200);
  assert.strictEqual(fullStreamRes.data.byteLength, sampleBuffer.length);

  // Small wait to let finish listener commit completed status
  await new Promise((r) => setTimeout(r, 100));

  // 7. Free quota now exhausted for a different video on same day
  const secondVideoFree = await client.post(
    '/downloads/authorize',
    { videoId: publicVideo2._id, quality: '480p' },
    { headers: { ...viewerA.headers, 'X-Device-Id': 'dev-a-1' } }
  );
  assert.strictEqual(secondVideoFree.status, 403);

  // 8. Duplicate download exemption within window: re-downloading publicVideo1 @ 480p succeeds without charging quota!
  const dupFree = await client.post(
    '/downloads/authorize',
    { videoId: publicVideo1._id, quality: '480p' },
    { headers: { ...viewerA.headers, 'X-Device-Id': 'dev-a-1' } }
  );
  assert.strictEqual(dupFree.status, 201, 'Duplicate download within window succeeds without extra quota');
  assert.strictEqual(dupFree.data.data.duplicateExempt, true);

  // 9. Failure rollback check on Viewer B
  const bAuth = await client.post(
    '/downloads/authorize',
    { videoId: publicVideo1._id, quality: '480p', idempotencyKey: `idem-${stamp}` },
    { headers: { ...viewerB.headers, 'X-Device-Id': 'dev-b-1' } }
  );
  assert.strictEqual(bAuth.status, 201);

  // Idempotency replay test (returns same session without extra charge)
  const bReplay = await client.post(
    '/downloads/authorize',
    { videoId: publicVideo1._id, quality: '480p', idempotencyKey: `idem-${stamp}` },
    { headers: { ...viewerB.headers, 'X-Device-Id': 'dev-b-1' } }
  );
  assert.strictEqual(bReplay.status, 201);
  assert.strictEqual(bReplay.data.data.idempotentReplay, true);

  // Fail session cleanly -> quota rolls back so Viewer B still has 1 remaining today!
  const bSessionId = bAuth.data.data.session._id;
  const failRes = await client.patch(
    `/downloads/sessions/${bSessionId}`,
    { status: 'failed', reason: 'Simulated network drop before bytes' },
    { headers: viewerB.headers }
  );
  assert.strictEqual(failRes.status, 200);
  const bQuotaAfterRollback = await client.get('/downloads/quota', { headers: viewerB.headers });
  assert.strictEqual(bQuotaAfterRollback.data.data.quota.dailyRemaining, 1, 'Quota restored on clean failure');

  // Device limit check: Viewer B on Free has maxDevices = 1; use dev-b-1 then attempt dev-b-2 -> 403!
  const bRetryAuth = await client.post(
    '/downloads/authorize',
    { videoId: publicVideo2._id, quality: '360p' },
    { headers: { ...viewerB.headers, 'X-Device-Id': 'dev-b-1' } }
  );
  assert.strictEqual(bRetryAuth.status, 201);

  // Mark Viewer B's first download completed so concurrent limit isn't what blocks the 2nd device
  await client.patch(
    `/downloads/sessions/${bRetryAuth.data.data.session._id}`,
    { status: 'completed', downloadedBytes: sampleBuffer.length },
    { headers: viewerB.headers }
  );

  // Move Viewer B's daily bucket date back 1 day so quota resets, keeping dev-b-1 registered
  await QuotaBucket.deleteMany({ user: viewerB.userId, periodType: 'daily' });
  const deviceBlocked = await client.post(
    '/downloads/authorize',
    { videoId: publicVideo3._id, quality: '360p' },
    { headers: { ...viewerB.headers, 'X-Device-Id': 'dev-b-2' } }
  );
  assert.strictEqual(deviceBlocked.status, 403, 'Free plan device limit (1) blocks second device');

  // Temporarily confirm bronze tier so unconfigured Razorpay test verifies 503 key check (restored at cleanup)
  const bronzePlanDoc = await MembershipPlan.findOne({ tier: 'bronze' }).lean();
  const prevBronzePlaceholder = bronzePlanDoc?.isDefaultPlaceholder;
  await client.patch('/admin/plans/bronze', { isDefaultPlaceholder: false }, { headers: admin.headers });

  // 10. Razorpay honest 503 when unconfigured, then genuine HMAC order + signature + webhook checks
  const prevKeyId = config.razorpay.keyId;
  const prevKeySecret = config.razorpay.keySecret;
  const prevWebhookSecret = config.razorpay.webhookSecret;

  config.razorpay.keyId = '';
  config.razorpay.keySecret = '';
  const unconfOrder = await client.post(
    '/memberships/orders',
    { tier: 'bronze' },
    { headers: viewerA.headers }
  );
  assert.strictEqual(unconfOrder.status, 503, 'Never simulates payments when Razorpay keys are absent');

  // Configure deterministic test secret & Razorpay HTTP SDK stub
  const testKeySecret = 'test_rzp_secret_123456';
  const testWebhookSecret = 'test_rzp_webhook_secret_123456';
  config.razorpay.keyId = 'rzp_test_unit_key';
  config.razorpay.keySecret = testKeySecret;
  config.razorpay.webhookSecret = testWebhookSecret;

  const mockOrderId = `order_test_${stamp}`;
  _setRazorpayClientForTest({
    orders: {
      create: async (opts) => ({
        id: mockOrderId,
        amount: opts.amount,
        currency: opts.currency,
        receipt: opts.receipt
      })
    }
  });

  const orderRes = await client.post(
    '/memberships/orders',
    { tier: 'bronze' },
    { headers: viewerA.headers }
  );
  assert.strictEqual(orderRes.status, 201);
  assert.strictEqual(orderRes.data.data.orderId, mockOrderId);

  const mockPaymentId = `pay_test_${stamp}`;
  // Bad HMAC signature must reject cleanly
  const badVerify = await client.post(
    '/memberships/verify',
    {
      razorpay_order_id: mockOrderId,
      razorpay_payment_id: mockPaymentId,
      razorpay_signature: 'invalid_signature'
    },
    { headers: viewerA.headers }
  );
  assert.strictEqual(badVerify.status, 400);

  // Valid HMAC generated for wrong user must reject (403 ownership)
  const validSig = crypto
    .createHmac('sha256', testKeySecret)
    .update(`${mockOrderId}|${mockPaymentId}`)
    .digest('hex');

  const wrongUserVerify = await client.post(
    '/memberships/verify',
    {
      razorpay_order_id: mockOrderId,
      razorpay_payment_id: mockPaymentId,
      razorpay_signature: validSig
    },
    { headers: viewerB.headers }
  );
  assert.strictEqual(wrongUserVerify.status, 403);

  // Genuine verification activates Bronze plan!
  const verifyOk = await client.post(
    '/memberships/verify',
    {
      razorpay_order_id: mockOrderId,
      razorpay_payment_id: mockPaymentId,
      razorpay_signature: validSig
    },
    { headers: viewerA.headers }
  );
  assert.strictEqual(verifyOk.status, 200);
  assert.strictEqual(verifyOk.data.data.plan.tier, 'bronze');

  // Verify Bronze raises daily & quality limit immediately for Viewer A
  const bronzeElig = await client.get(`/downloads/eligibility/${publicVideo2._id}?quality=720p`, {
    headers: viewerA.headers
  });
  assert.strictEqual(bronzeElig.data.data.eligible, true, 'Bronze tier unlocks 720p & expanded daily quota');

  // Webhook duplicate idempotency & refund reversion
  const webhookPayload = JSON.stringify({
    event: 'refund.processed',
    payload: {
      refund: {
        entity: {
          id: `rfnd_${stamp}`,
          payment_id: mockPaymentId,
          amount: 9900
        }
      }
    }
  });
  const whSig = crypto
    .createHmac('sha256', testWebhookSecret)
    .update(webhookPayload)
    .digest('hex');

  const whFirst = await client.post('/webhooks/razorpay', webhookPayload, {
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': whSig,
      'x-razorpay-event-id': `evt_refund_${stamp}`
    }
  });
  assert.strictEqual(whFirst.status, 200);
  assert.strictEqual(whFirst.data.data.duplicate, false);

  const whDup = await client.post('/webhooks/razorpay', webhookPayload, {
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': whSig,
      'x-razorpay-event-id': `evt_refund_${stamp}`
    }
  });
  assert.strictEqual(whDup.status, 200);
  assert.strictEqual(whDup.data.data.duplicate, true, 'Duplicate webhook event ignored idempotently');

  const postRefund = await resolveEffectiveMembership(viewerA.userId);
  assert.strictEqual(postRefund.effectiveTier, 'free', 'Refund webhook reverts user to Free tier cleanly');

  // Subscription expiry fallback test
  const silverPlan = await MembershipPlan.findOne({ tier: 'silver' });
  await UserMembership.updateOne(
    { user: viewerA.userId },
    {
      $set: {
        tier: 'silver',
        plan: silverPlan._id,
        status: 'active',
        endDate: new Date(Date.now() - 60000)
      }
    }
  );
  const expiredResolved = await resolveEffectiveMembership(viewerA.userId);
  assert.strictEqual(expiredResolved.effectiveTier, 'free', 'Expired paid subscription auto-reverts to Free');
  assert.strictEqual(expiredResolved.wasExpired, true);

  // Restore razorpay config & placeholder flag cleanly
  if (prevBronzePlaceholder !== undefined) {
    await MembershipPlan.updateOne({ tier: 'bronze' }, { $set: { isDefaultPlaceholder: prevBronzePlaceholder } });
  }
  _setRazorpayClientForTest(null);
  config.razorpay.keyId = prevKeyId;
  config.razorpay.keySecret = prevKeySecret;
  config.razorpay.webhookSecret = prevWebhookSecret;

  // 11. Role separation & Admin endpoints
  const modForbidden = await client.get('/admin/downloads/overview', { headers: moderator.headers });
  assert.strictEqual(modForbidden.status, 403, 'Moderators cannot access Admin billing/download settings');

  const adminFreeLock = await client.patch(
    '/admin/plans/free',
    { dailyDownloadLimit: 10 },
    { headers: admin.headers }
  );
  assert.strictEqual(adminFreeLock.status, 400, 'Cannot override mandatory Free 1/day rule');

  const adminOverview = await client.get('/admin/downloads/overview', { headers: admin.headers });
  assert.strictEqual(adminOverview.status, 200);
  assert(adminOverview.data.data.stats.totalDownloads >= 2);

  // User history hide keeps admin audit record intact
  const userHist = await client.get('/downloads/history', { headers: viewerA.headers });
  assert.strictEqual(userHist.status, 200);
  const firstHistId = userHist.data.data.items[0]._id;
  const hideRes = await client.delete(`/downloads/history/${firstHistId}`, { headers: viewerA.headers });
  assert.strictEqual(hideRes.status, 200);

  const adminLogs = await client.get('/admin/downloads/logs', { headers: admin.headers });
  assert.strictEqual(adminLogs.status, 200);
  assert(adminLogs.data.data.logs.some((l) => String(l._id) === String(firstHistId)), 'Hidden user entry remains in admin audit logs');

  console.log('ALL SUBSCRIPTION & VIDEO DOWNLOAD TESTS PASSED CLEANLY!');
}

async function cleanup() {
  try {
    if (tempVideoPath && fs.existsSync(tempVideoPath)) {
      fs.unlinkSync(tempVideoPath);
    }
    if (mongoose.connection.readyState === 1) {
      await DownloadHistory.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await DownloadSession.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await QuotaBucket.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await RegisteredDevice.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await PaymentTransaction.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await UserMembership.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await WebhookEvent.deleteMany({ eventId: /evt_refund_/ });
      await Video.deleteMany({ _id: { $in: CREATED_VIDEO_IDS } });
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
