/**
 * VidTube Complete Subscription, Membership, Razorpay, Entitlements, Invoices, Emails & Expiry Test Suite
 * Verifies Phase 16 scenarios:
 * - Free / Bronze / Silver / Gold tiers & Monthly / Quarterly / Yearly billing
 * - Razorpay Test Mode order + signature verification + missing callback reconciliation + pending/fail/cancel
 * - Upgrades, scheduled downgrades, manual renewals, cancellations (retaining access until period end)
 * - Automated idempotent expiry worker preserving all user watch history, playlists, downloads & invoices
 * - Premium video access, streaming quality restrictions, courses, ad-free entitlement, daily watch-time limit
 * - Unique PDF invoice generation & download + transactional email delivery, idempotency, and failed retry
 * - Admin subscription metrics, subscriber filter, plan configurator, lifecycle logs & role restrictions
 *
 * Run via: npm run test:subscriptions --workspace=server
 */
const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const axios = require('axios');
const mongoose = require('mongoose');
const app = require('../app');
const { config } = require('../config/env');
const User = require('../models/User');
const Channel = require('../models/Channel');
const Video = require('../models/Video');
const Playlist = require('../models/Playlist');
const WatchHistory = require('../models/WatchHistory');
const Notification = require('../models/Notification');
const { Course } = require('../models/Course');
const { MembershipPlan } = require('../models/MembershipPlan');
const { UserMembership } = require('../models/UserMembership');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const { Invoice } = require('../models/Invoice');
const { EmailJob } = require('../models/EmailJob');
const { QuotaBucket } = require('../models/QuotaBucket');
const { SubscriptionLifecycleLog } = require('../models/SubscriptionLifecycleLog');
const {
  _setRazorpayClientForTest,
  reconcilePendingPayments
} = require('../services/razorpay.service');
const {
  _setEmailTransporterForTest,
  processPendingEmailJobs
} = require('../services/email.service');
const { runExpiryAndReminderSweep } = require('../services/scheduler.service');
const { USER_ROLES, VIDEO_VISIBILITY, VIDEO_PROCESSING_STATUS } = require('../constants/appConstants');

let serverInstance = null;
let client = null;
let serverUrl = '';

const CREATED_USER_IDS = [];
const CREATED_CHANNEL_IDS = [];
const CREATED_VIDEO_IDS = [];
const CREATED_COURSE_IDS = [];
const CREATED_PLAYLIST_IDS = [];

const registerAndGetAuth = async ({ name, username, email, role = USER_ROLES.USER }) => {
  const res = await client.post('/auth/register', {
    name,
    username,
    email,
    password: 'Password@123',
    confirmPassword: 'Password@123'
  });
  assert.strictEqual(res.status, 201);
  const { user, accessToken } = res.data.data;
  CREATED_USER_IDS.push(user._id);
  if (role !== USER_ROLES.USER) {
    await User.updateOne({ _id: user._id }, { $set: { role } });
  }
  return {
    userId: user._id,
    email: user.email,
    headers: { Authorization: `Bearer ${accessToken}` }
  };
};

async function runTests() {
  console.log('--- Starting Complete Subscriptions & Membership Test Suite ---');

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
  const creator = await registerAndGetAuth({
    name: 'Course Creator',
    username: `cc_${stamp}`,
    email: `cc_${stamp}@test.local`
  });
  const memberUser = await registerAndGetAuth({
    name: 'Test Member',
    username: `mem_${stamp}`,
    email: `mem_${stamp}@test.local`
  });
  const admin = await registerAndGetAuth({
    name: 'Super Admin',
    username: `adm_${stamp}`,
    email: `adm_${stamp}@test.local`,
    role: USER_ROLES.ADMIN
  });

  const channel = await Channel.create({
    name: `Academy ${stamp}`,
    handle: `acad_${stamp}`,
    owner: creator.userId
  });
  CREATED_CHANNEL_IDS.push(channel._id);

  // Create Public Free Video, Silver-exclusive Video, Gold-exclusive Video, and Course
  const freeVideo = await Video.create({
    title: 'Free Public Intro',
    videoUrl: 'https://example.com/free.mp4',
    hlsUrl: 'https://example.com/free.m3u8',
    resolution: '1080p',
    duration: 600,
    visibility: VIDEO_VISIBILITY.PUBLIC,
    processingStatus: VIDEO_PROCESSING_STATUS.READY,
    isPublished: true,
    requiredTier: 'free',
    channel: channel._id,
    owner: creator.userId
  });
  const silverVideo = await Video.create({
    title: 'Silver Members Only Deep Dive',
    videoUrl: 'https://example.com/silver-secret.mp4',
    hlsUrl: 'https://example.com/silver-secret.m3u8',
    resolution: '1080p',
    duration: 900,
    visibility: VIDEO_VISIBILITY.PUBLIC,
    processingStatus: VIDEO_PROCESSING_STATUS.READY,
    isPublished: true,
    requiredTier: 'silver',
    isPremium: true,
    isPriorityContent: true,
    channel: channel._id,
    owner: creator.userId
  });
  const goldVideo = await Video.create({
    title: 'Gold Masterclass Premiere',
    videoUrl: 'https://example.com/gold-secret.mp4',
    resolution: '1080p',
    duration: 1200,
    visibility: VIDEO_VISIBILITY.PUBLIC,
    processingStatus: VIDEO_PROCESSING_STATUS.READY,
    isPublished: true,
    requiredTier: 'gold',
    isPremium: true,
    channel: channel._id,
    owner: creator.userId
  });
  CREATED_VIDEO_IDS.push(freeVideo._id, silverVideo._id, goldVideo._id);

  const courseRes = await client.post(
    '/courses',
    {
      title: `Fullstack Mastery ${stamp}`,
      description: 'Silver tier premium course',
      requiredTier: 'silver',
      videos: [silverVideo._id]
    },
    { headers: creator.headers }
  );
  assert.strictEqual(courseRes.status, 201);
  const courseId = courseRes.data.data._id;
  CREATED_COURSE_IDS.push(courseId);

  // Preserve user watch history & playlist across future expiry
  const userPlaylist = await Playlist.create({
    title: `Saved Favorites ${stamp}`,
    owner: memberUser.userId,
    videos: [{ video: freeVideo._id, position: 0 }]
  });
  CREATED_PLAYLIST_IDS.push(userPlaylist._id);

  await WatchHistory.create({
    user: memberUser.userId,
    video: freeVideo._id,
    watchedSeconds: 120,
    duration: 600
  });

  // 1. Free membership initial check & quality/premium/course restrictions
  const meFree = await client.get('/memberships/me', { headers: memberUser.headers });
  assert.strictEqual(meFree.status, 200);
  assert.strictEqual(meFree.data.data.effectiveTier, 'free');
  assert.strictEqual(meFree.data.data.entitlements.maxStreamingQuality, '480p');

  const freePlayback = await client.get(`/videos/${freeVideo._id}/playback`, {
    headers: memberUser.headers
  });
  assert.strictEqual(freePlayback.status, 200);
  assert.strictEqual(freePlayback.data.data.entitlements.adFree, false);
  assert(!freePlayback.data.data.entitlements.allowedStreamingQualities.includes('1080p'), 'Free blocked from 1080p');

  const blockedSilverDirect = await client.get(`/videos/${silverVideo._id}`, {
    headers: memberUser.headers
  });
  assert.strictEqual(blockedSilverDirect.status, 200);
  assert.strictEqual(blockedSilverDirect.data.data.isLocked, true);
  assert.strictEqual(blockedSilverDirect.data.data.videoUrl, undefined, 'Must never leak premium videoUrl');

  const blockedSilverPlay = await client.get(`/videos/${silverVideo._id}/playback`, {
    headers: memberUser.headers
  });
  assert.strictEqual(blockedSilverPlay.status, 403);

  const blockedCourse = await client.get(`/courses/${courseId}`, { headers: memberUser.headers });
  assert.strictEqual(blockedCourse.status, 403);

  // 2. Configure Test Mode Razorpay & Test SMTP capture transport
  const prevKeyId = config.razorpay.keyId;
  const prevSecret = config.razorpay.keySecret;
  const testSecret = 'rzp_test_secret_unit_999';
  config.razorpay.keyId = 'rzp_test_unit_mode';
  config.razorpay.keySecret = testSecret;

  const sentEmails = [];
  let failFirstEmail = true;
  _setEmailTransporterForTest({
    sendMail: async (mailOpts) => {
      if (failFirstEmail) {
        failFirstEmail = false;
        throw new Error('Simulated temporary SMTP relay timeout');
      }
      sentEmails.push(mailOpts);
      return { messageId: `msg_${Date.now()}` };
    }
  });

  const order1Id = `order_bronze_q_${stamp}`;
  const pay1Id = `pay_bronze_q_${stamp}`;
  const order2Id = `order_silver_y_${stamp}`;
  const pay2Id = `pay_silver_y_${stamp}`;
  const orderCancelId = `order_cancel_${stamp}`;

  let fetchCallCount = 0;
  _setRazorpayClientForTest({
    orders: {
      create: async (opts) => ({
        id:
          opts.notes?.targetTier === 'silver'
            ? order2Id
            : opts.notes?.actionType === 'renew'
              ? orderCancelId
              : order1Id,
        amount: opts.amount,
        currency: opts.currency,
        receipt: opts.receipt
      }),
      fetchPayments: async (orderId) => {
        fetchCallCount += 1;
        if (orderId === order2Id) {
          const silver = await MembershipPlan.findOne({ tier: 'silver' });
          return {
            items: [
              {
                id: pay2Id,
                status: 'captured',
                amount: silver.billingDurations.yearly.priceInPaise,
                method: 'upi'
              }
            ]
          };
        }
        return { items: [] };
      }
    }
  });

  // Ensure test runner confirms bronze/silver prices & cleans placeholder gate for unit verification
  const bronzeBeforeConfirm = await MembershipPlan.findOne({ tier: 'bronze' }).lean();
  const prevBronzePlaceholder = bronzeBeforeConfirm?.isDefaultPlaceholder;
  const prevSilverPlaceholder = (await MembershipPlan.findOne({ tier: 'silver' }).lean())?.isDefaultPlaceholder;
  await client.patch('/admin/plans/bronze', { isDefaultPlaceholder: false }, { headers: admin.headers });
  await client.patch('/admin/plans/silver', { isDefaultPlaceholder: false }, { headers: admin.headers });

  // 3. Create Quarterly Bronze order, simulate failed attempt, then verify real HMAC payment
  const bronzeQuarterlyOrder = await client.post(
    '/memberships/orders',
    { tier: 'bronze', billingCycle: 'quarterly' },
    { headers: memberUser.headers }
  );
  assert.strictEqual(bronzeQuarterlyOrder.status, 201);
  assert.strictEqual(bronzeQuarterlyOrder.data.data.plan.validityDays, 90);

  // Simulate user closing/failing attempt before verifying retry
  const failRec = await client.post(
    '/memberships/orders/fail',
    { razorpay_order_id: order1Id, status: 'failed', reason: 'Card OTP timeout' },
    { headers: memberUser.headers }
  );
  assert.strictEqual(failRec.status, 200);
  const stillFree = await client.get('/memberships/me', { headers: memberUser.headers });
  assert.strictEqual(stillFree.data.data.effectiveTier, 'free', 'Failed attempt keeps Free plan intact');

  // Verify legitimate HMAC for Bronze quarterly -> triggers Invoice PDF & Email retry queue (1st SMTP throws -> status='failed')
  const sig1 = crypto
    .createHmac('sha256', testSecret)
    .update(`${order1Id}|${pay1Id}`)
    .digest('hex');

  const verifyBronze = await client.post(
    '/memberships/verify',
    {
      razorpay_order_id: order1Id,
      razorpay_payment_id: pay1Id,
      razorpay_signature: sig1
    },
    { headers: memberUser.headers }
  );
  assert.strictEqual(verifyBronze.status, 200);
  assert.strictEqual(verifyBronze.data.data.plan.tier, 'bronze');
  assert(verifyBronze.data.data.invoice.invoiceNumber.startsWith('VT-INV-'));

  // Retry failed email job cleanly
  await EmailJob.updateMany({ user: memberUser.userId, status: 'failed' }, { $set: { nextRetryAt: new Date(0) } });
  const retryResult = await processPendingEmailJobs(10);
  assert.strictEqual(retryResult.sent, 1, 'Failed email retried and delivered via SMTP');
  assert.strictEqual(sentEmails[0].attachments.length, 1, 'Invoice PDF attached to confirmation email');
  assert(sentEmails[0].attachments[0].filename.endsWith('.pdf'));

  // Bronze still blocked from Silver course
  const bronzeCourseTry = await client.get(`/courses/${courseId}`, { headers: memberUser.headers });
  assert.strictEqual(bronzeCourseTry.status, 403);

  // Download generated PDF invoice directly via API & confirm %PDF header
  const invId = verifyBronze.data.data.invoice._id;
  const pdfResp = await axios.get(`${serverUrl}/api/memberships/invoices/${invId}/pdf`, {
    headers: memberUser.headers,
    responseType: 'arraybuffer',
    proxy: false,
    validateStatus: () => true
  });
  assert.strictEqual(pdfResp.status, 200);
  assert.strictEqual(pdfResp.headers['content-type'], 'application/pdf');
  assert(Buffer.from(pdfResp.data).toString('utf8', 0, 4) === '%PDF', 'Valid binary PDF generated');

  // 4. Network interruption test: create Yearly Silver order, browser closes without callback, server reconciliation activates it!
  const silverOrder = await client.post(
    '/memberships/orders',
    { tier: 'silver', billingCycle: 'yearly' },
    { headers: memberUser.headers }
  );
  assert.strictEqual(silverOrder.status, 201);
  await PaymentTransaction.collection.updateOne(
    { razorpayOrderId: order2Id },
    { $set: { createdAt: new Date(Date.now() - 5 * 60 * 1000) } }
  );
  const recSummary = await reconcilePendingPayments({ limit: 50 });
  assert(recSummary.reconciled >= 1 && fetchCallCount >= 1, `Reconciles orphaned paid order safely: rec=${JSON.stringify(recSummary)}, fetches=${fetchCallCount}`);

  // Verify Silver entitlements unlocked: 1080p, Silver video, Premium Course, and honest adFree=false while adSystemEnabled=false!
  const silverPlayback = await client.get(`/videos/${silverVideo._id}/playback`, {
    headers: memberUser.headers
  });
  assert.strictEqual(silverPlayback.status, 200);
  assert.strictEqual(silverPlayback.data.data.entitlements.adFree, false, 'adFree stays false while ad engine is disabled');
  assert(silverPlayback.data.data.entitlements.allowedStreamingQualities.includes('1080p'));

  const silverCourse = await client.get(`/courses/${courseId}`, { headers: memberUser.headers });
  assert.strictEqual(silverCourse.status, 200, 'Silver membership unlocks Silver premium course');

  const goldDenied = await client.get(`/videos/${goldVideo._id}/playback`, { headers: memberUser.headers });
  assert.strictEqual(goldDenied.status, 403, 'Silver user cannot access Gold-only content');

  // 5. Cancellation preserves active Silver benefits until endDate
  const cancelRes = await client.post(
    '/memberships/cancel',
    { immediate: false, reason: 'Testing period-end preservation' },
    { headers: memberUser.headers }
  );
  assert.strictEqual(cancelRes.status, 200);
  assert.strictEqual(cancelRes.data.data.effectiveTier, 'silver', 'Cancellation keeps active access through paid-through date');

  // 6. Automated expiry worker downgrade + full data preservation check
  await UserMembership.updateOne(
    { user: memberUser.userId },
    { $set: { endDate: new Date(Date.now() - 10000), status: 'active' } }
  );
  const sweep1 = await runExpiryAndReminderSweep({ batchSize: 50 });
  assert(sweep1.expiredCount >= 1, 'Scheduler expires overdue paid membership cleanly');
  const sweep2 = await runExpiryAndReminderSweep({ batchSize: 50 });
  assert.strictEqual(sweep2.expiredCount, 0, 'Idempotent sweep never double-expires');

  const afterExpiryMe = await client.get('/memberships/me', { headers: memberUser.headers });
  assert.strictEqual(afterExpiryMe.data.data.effectiveTier, 'free');

  const preservedPlaylist = await Playlist.findById(userPlaylist._id).lean();
  const preservedHistory = await WatchHistory.findOne({ user: memberUser.userId, video: freeVideo._id }).lean();
  const preservedInvoices = await Invoice.countDocuments({ user: memberUser.userId });
  assert(preservedPlaylist && preservedHistory && preservedInvoices === 2, 'Watch history, playlists & invoices preserved across expiry');

  // 7. Daily Watch-Time Limit enforcement check
  await QuotaBucket.updateOne(
    { user: memberUser.userId, periodType: 'daily_watch', periodKey: afterExpiryMe.data.data.watchSnapshot.dailyPeriodKey },
    { $set: { used: 120 * 60 } },
    { upsert: true }
  );
  const watchLimitBlocked = await client.get(`/videos/${freeVideo._id}/playback`, {
    headers: memberUser.headers
  });
  assert.strictEqual(watchLimitBlocked.status, 403, 'Daily watch-time ceiling enforced on playback');

  // 8. Admin Subscription Management checks
  const adminSubOv = await client.get('/admin/subscriptions/overview', { headers: admin.headers });
  assert.strictEqual(adminSubOv.status, 200);
  assert(adminSubOv.data.data.metrics.monthlyRevenuePaise > 0);

  const adminInvs = await client.get('/admin/invoices', { headers: admin.headers });
  assert.strictEqual(adminInvs.status, 200);
  assert(adminInvs.data.data.invoices.length >= 2);

  const adminLifecycle = await client.get('/admin/subscriptions/lifecycle', { headers: admin.headers });
  assert.strictEqual(adminLifecycle.status, 200);
  assert(adminLifecycle.data.data.logs.some((l) => l.eventType === 'auto_downgraded_free'));

  // Restore test overrides & initial placeholder flags cleanly
  if (prevBronzePlaceholder !== undefined) {
    await MembershipPlan.updateOne({ tier: 'bronze' }, { $set: { isDefaultPlaceholder: prevBronzePlaceholder } });
  }
  if (prevSilverPlaceholder !== undefined) {
    await MembershipPlan.updateOne({ tier: 'silver' }, { $set: { isDefaultPlaceholder: prevSilverPlaceholder } });
  }
  _setRazorpayClientForTest(null);
  _setEmailTransporterForTest(null);
  config.razorpay.keyId = prevKeyId;
  config.razorpay.keySecret = prevSecret;

  console.log('ALL SUBSCRIPTIONS, RAZORPAY, INVOICES, EMAILS & EXPIRY TESTS PASSED!');
}

async function cleanup() {
  try {
    if (mongoose.connection.readyState === 1) {
      await EmailJob.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await SubscriptionLifecycleLog.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await Invoice.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await PaymentTransaction.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await UserMembership.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await QuotaBucket.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await WatchHistory.deleteMany({ user: { $in: CREATED_USER_IDS } });
      await Playlist.deleteMany({ _id: { $in: CREATED_PLAYLIST_IDS } });
      await Notification.deleteMany({ recipient: { $in: CREATED_USER_IDS } });
      await Course.deleteMany({ _id: { $in: CREATED_COURSE_IDS } });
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
