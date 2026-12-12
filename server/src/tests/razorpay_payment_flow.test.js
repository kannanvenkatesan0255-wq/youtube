/**
 * VidTube Comprehensive Mocked Razorpay Payment Flow & Security Test Suite
 * Tests WITHOUT making any real Razorpay API requests or money transfers:
 * 1. Payment Verification: valid capture, authorized->capture vs uncaptured 402,
 *    invalid HMAC signature, incorrect order ID, incorrect amount, incorrect currency,
 *    wrong order_id on fetched payment, failed/cancelled attempts, duplicate idempotency.
 * 2. All Paid Membership Plans: Bronze, Silver, Gold activation, duration dates & entitlements.
 * 3. Download Quotas: Free (1/30), Bronze (5/100), Silver (15/300), Gold (50/1000).
 * 4. Transaction History & PDF Invoices: MongoDB persistence, failed records, %PDF validation, metadata.
 * 5. Security: zero secret exposure, frontend amount tampering blocked, cross-user 403 protection.
 *
 * Run via: npm run test:razorpay --workspace=server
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
const { MembershipPlan } = require('../models/MembershipPlan');
const { UserMembership } = require('../models/UserMembership');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const { Invoice } = require('../models/Invoice');
const { EmailJob } = require('../models/EmailJob');
const { QuotaBucket } = require('../models/QuotaBucket');
const { SubscriptionLifecycleLog } = require('../models/SubscriptionLifecycleLog');
const Notification = require('../models/Notification');
const { _setRazorpayClientForTest } = require('../services/razorpay.service');
const { USER_ROLES } = require('../constants/appConstants');

let serverInstance = null;
let client = null;
let serverUrl = '';

const CREATED_USER_IDS = [];

const signHmac = (orderId, paymentId, secret) =>
  crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');

const registerUser = async (tag, stamp) => {
  const res = await client.post('/auth/register', {
    name: `User ${tag}`,
    username: `${tag}_${stamp}`,
    email: `${tag}_${stamp}@razorpay-mock.local`,
    password: 'StrongPassword1!',
    confirmPassword: 'StrongPassword1!'
  });
  assert.strictEqual(res.status, 201, `Register ${tag} failed`);
  const { user, accessToken } = res.data.data;
  CREATED_USER_IDS.push(user._id);
  return {
    userId: user._id,
    headers: { Authorization: `Bearer ${accessToken}` }
  };
};

async function runTests() {
  console.log('--- Starting Comprehensive Mocked Razorpay Payment Flow Suite ---');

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
  const prevKeyId = config.razorpay.keyId;
  const prevSecret = config.razorpay.keySecret;
  const mockKeyId = 'rzp_test_mock_key_id_only';
  const mockSecret = 'rzp_mock_secret_never_exposed_12345';
  const mockWebhookSecret = config.razorpay.webhookSecret;

  config.razorpay.keyId = mockKeyId;
  config.razorpay.keySecret = mockSecret;

  // Deterministic in-memory mock store simulating Razorpay Orders + Payments APIs
  let orderCounter = 0;
  const mockPaymentsById = new Map();
  let nextCaptureOutcome = 'captured';

  _setRazorpayClientForTest({
    orders: {
      create: async (opts) => {
        orderCounter += 1;
        return {
          id: `order_mock_${stamp}_${orderCounter}`,
          amount: opts.amount,
          currency: opts.currency,
          receipt: opts.receipt,
          status: 'created'
        };
      }
    },
    payments: {
      fetch: async (paymentId) => mockPaymentsById.get(paymentId) || null,
      capture: async (paymentId) => {
        const existing = mockPaymentsById.get(paymentId) || { id: paymentId };
        if (nextCaptureOutcome === 'captured') {
          const updated = { ...existing, status: 'captured' };
          mockPaymentsById.set(paymentId, updated);
          return updated;
        }
        return { ...existing, status: nextCaptureOutcome };
      }
    }
  });

  try {
    const bronzePlan = await MembershipPlan.findOne({ tier: 'bronze' }).lean();
    const silverPlan = await MembershipPlan.findOne({ tier: 'silver' }).lean();
    const goldPlan = await MembershipPlan.findOne({ tier: 'gold' }).lean();
    assert(bronzePlan && silverPlan && goldPlan, 'Bronze, Silver, Gold plans must exist');

    // Verify public plans endpoint never exposes backend secrets
    const plansRes = await client.get('/memberships/plans');
    assert.strictEqual(plansRes.status, 200);
    const plansRaw = JSON.stringify(plansRes.data);
    assert(!plansRaw.includes(mockSecret), 'RAZORPAY_KEY_SECRET must never leak in plans response');
    if (mockWebhookSecret) {
      assert(!plansRaw.includes(mockWebhookSecret), 'RAZORPAY_WEBHOOK_SECRET must never leak');
    }
    assert.strictEqual(plansRes.data.data.razorpayConfigured, true);
    assert.strictEqual(plansRes.data.data.razorpayTestMode, true);
    console.log('[PASS] Security: public /plans exposes keyId only and never leaks secrets');

    // Provision isolated test accounts for Bronze, Silver, Gold, and Security cross-check
    const userBronze = await registerUser('brz', stamp);
    const userSilver = await registerUser('slv', stamp);
    const userGold = await registerUser('gld', stamp);
    const userOther = await registerUser('oth', stamp);

    // 1. Free plan quota baseline
    const freeQuota = await client.get('/downloads/quota', { headers: userBronze.headers });
    assert.strictEqual(freeQuota.status, 200);
    assert.strictEqual(freeQuota.data.data.quota.dailyLimit, 1);
    assert.strictEqual(freeQuota.data.data.quota.monthlyLimit, 30);
    console.log('[PASS] Baseline Free quota verified (1/day, 30/month)');

    // 2. Tamper check + Invalid Signature + Order Failure/Cancel never activates membership
    const orderTamper = await client.post(
      '/memberships/orders',
      { tier: 'bronze', billingCycle: 'monthly', amount: 1, currency: 'USD', status: 'captured' },
      { headers: userBronze.headers }
    );
    assert.strictEqual(orderTamper.status, 201);
    assert.strictEqual(
      orderTamper.data.data.amount,
      bronzePlan.billingDurations.monthly.priceInPaise,
      'Backend must ignore frontend-supplied amount'
    );
    assert.strictEqual(orderTamper.data.data.currency, 'INR');
    const oBadSig = orderTamper.data.data.orderId;

    const badSigRes = await client.post(
      '/memberships/verify',
      {
        razorpay_order_id: oBadSig,
        razorpay_payment_id: `pay_bad_sig_${stamp}`,
        razorpay_signature: 'tampered_signature_hex'
      },
      { headers: userBronze.headers }
    );
    assert.strictEqual(badSigRes.status, 400);

    // Unknown order ID check
    const unknownOrderRes = await client.post(
      '/memberships/verify',
      {
        razorpay_order_id: `order_nonexistent_${stamp}`,
        razorpay_payment_id: `pay_none_${stamp}`,
        razorpay_signature: 'anything'
      },
      { headers: userBronze.headers }
    );
    assert.strictEqual(unknownOrderRes.status, 404);

    // Wrong user verifying another user's order
    const crossVerify = await client.post(
      '/memberships/verify',
      {
        razorpay_order_id: oBadSig,
        razorpay_payment_id: `pay_x_${stamp}`,
        razorpay_signature: signHmac(oBadSig, `pay_x_${stamp}`, mockSecret)
      },
      { headers: userOther.headers }
    );
    assert.strictEqual(crossVerify.status, 403);

    // Cancelled checkout attempt & failed payment attempt
    const cancelOrd = (await client.post('/memberships/orders', { tier: 'bronze', billingCycle: 'monthly' }, { headers: userBronze.headers })).data.data.orderId;
    const cancelRes = await client.post(
      '/memberships/orders/fail',
      { razorpay_order_id: cancelOrd, status: 'cancelled', reason: 'Modal dismissed by user' },
      { headers: userBronze.headers }
    );
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual(cancelRes.data.data.transaction.status, 'failed');

    // Wrong payment amount returned by Razorpay payments.fetch
    const oWrongAmt = (await client.post('/memberships/orders', { tier: 'bronze', billingCycle: 'monthly' }, { headers: userBronze.headers })).data.data.orderId;
    const pWrongAmt = `pay_wrong_amt_${stamp}`;
    mockPaymentsById.set(pWrongAmt, {
      id: pWrongAmt,
      order_id: oWrongAmt,
      amount: 100, // Mismatch vs 9900
      currency: 'INR',
      status: 'captured',
      method: 'upi'
    });
    const wrongAmtRes = await client.post(
      '/memberships/verify',
      {
        razorpay_order_id: oWrongAmt,
        razorpay_payment_id: pWrongAmt,
        razorpay_signature: signHmac(oWrongAmt, pWrongAmt, mockSecret)
      },
      { headers: userBronze.headers }
    );
    assert.strictEqual(wrongAmtRes.status, 400);

    // Wrong currency returned by Razorpay payments.fetch
    const oWrongCur = (await client.post('/memberships/orders', { tier: 'bronze', billingCycle: 'monthly' }, { headers: userBronze.headers })).data.data.orderId;
    const pWrongCur = `pay_wrong_cur_${stamp}`;
    mockPaymentsById.set(pWrongCur, {
      id: pWrongCur,
      order_id: oWrongCur,
      amount: bronzePlan.billingDurations.monthly.priceInPaise,
      currency: 'USD',
      status: 'captured',
      method: 'card'
    });
    const wrongCurRes = await client.post(
      '/memberships/verify',
      {
        razorpay_order_id: oWrongCur,
        razorpay_payment_id: pWrongCur,
        razorpay_signature: signHmac(oWrongCur, pWrongCur, mockSecret)
      },
      { headers: userBronze.headers }
    );
    assert.strictEqual(wrongCurRes.status, 400);

    // Wrong order_id on payments.fetch
    const oMismatch = (await client.post('/memberships/orders', { tier: 'bronze', billingCycle: 'monthly' }, { headers: userBronze.headers })).data.data.orderId;
    const pMismatch = `pay_wrong_ord_${stamp}`;
    mockPaymentsById.set(pMismatch, {
      id: pMismatch,
      order_id: 'order_completely_different',
      amount: bronzePlan.billingDurations.monthly.priceInPaise,
      currency: 'INR',
      status: 'captured'
    });
    const mismatchOrdRes = await client.post(
      '/memberships/verify',
      {
        razorpay_order_id: oMismatch,
        razorpay_payment_id: pMismatch,
        razorpay_signature: signHmac(oMismatch, pMismatch, mockSecret)
      },
      { headers: userBronze.headers }
    );
    assert.strictEqual(mismatchOrdRes.status, 400);

    // Authorized-but-uncaptured payment MUST NOT activate membership prematurely (402)
    nextCaptureOutcome = 'authorized';
    const oAuthOnly = (await client.post('/memberships/orders', { tier: 'bronze', billingCycle: 'monthly' }, { headers: userBronze.headers })).data.data.orderId;
    const pAuthOnly = `pay_auth_only_${stamp}`;
    mockPaymentsById.set(pAuthOnly, {
      id: pAuthOnly,
      order_id: oAuthOnly,
      amount: bronzePlan.billingDurations.monthly.priceInPaise,
      currency: 'INR',
      status: 'authorized',
      method: 'card'
    });
    const authOnlyRes = await client.post(
      '/memberships/verify',
      {
        razorpay_order_id: oAuthOnly,
        razorpay_payment_id: pAuthOnly,
        razorpay_signature: signHmac(oAuthOnly, pAuthOnly, mockSecret)
      },
      { headers: userBronze.headers }
    );
    assert.strictEqual(authOnlyRes.status, 402);

    // Confirm userBronze is STILL Free after all 7 invalid/cancelled/mismatch/uncaptured scenarios
    const meStillFree = await client.get('/memberships/me', { headers: userBronze.headers });
    assert.strictEqual(meStillFree.data.data.effectiveTier, 'free');
    const noInvYet = await client.get('/memberships/invoices', { headers: userBronze.headers });
    assert.strictEqual(noInvYet.data.data.total, 0, 'No invoice created on failed attempts');
    console.log('[PASS] Verification rejects bad signature, bad order, bad amount, bad currency, cancel & uncaptured auth');

    // 3. Successful verification & quota + invoice checks for BRONZE, SILVER, and GOLD
    nextCaptureOutcome = 'captured';
    const tierCases = [
      { label: 'bronze', user: userBronze, plan: bronzePlan, cycle: 'monthly', paymentMethod: 'upi', initStatus: 'captured' },
      { label: 'silver', user: userSilver, plan: silverPlan, cycle: 'quarterly', paymentMethod: 'card', initStatus: 'authorized' },
      { label: 'gold', user: userGold, plan: goldPlan, cycle: 'yearly', paymentMethod: 'netbanking', initStatus: 'captured' }
    ];

    for (const tc of tierCases) {
      const ordResp = await client.post(
        '/memberships/orders',
        { tier: tc.label, billingCycle: tc.cycle },
        { headers: tc.user.headers }
      );
      assert.strictEqual(ordResp.status, 201);
      const ordId = ordResp.data.data.orderId;
      const expectedPaise = tc.plan.billingDurations[tc.cycle].priceInPaise;
      const payId = `pay_${tc.label}_${stamp}`;

      mockPaymentsById.set(payId, {
        id: payId,
        order_id: ordId,
        amount: expectedPaise,
        currency: 'INR',
        status: tc.initStatus,
        method: tc.paymentMethod
      });

      const vResp = await client.post(
        '/memberships/verify',
        {
          razorpay_order_id: ordId,
          razorpay_payment_id: payId,
          razorpay_signature: signHmac(ordId, payId, mockSecret)
        },
        { headers: tc.user.headers }
      );
      assert.strictEqual(vResp.status, 200, `Verify failed for ${tc.label}`);
      assert.strictEqual(vResp.data.data.verified, true);
      assert.strictEqual(vResp.data.data.idempotent, false);
      assert.strictEqual(vResp.data.data.plan.tier, tc.label);
      assert.strictEqual(vResp.data.data.transaction.paymentMethod, tc.paymentMethod);

      // Duplicate verification idempotency + replay with different payment ID rejection (409)
      const dupVerify = await client.post(
        '/memberships/verify',
        {
          razorpay_order_id: ordId,
          razorpay_payment_id: payId,
          razorpay_signature: signHmac(ordId, payId, mockSecret)
        },
        { headers: tc.user.headers }
      );
      assert.strictEqual(dupVerify.status, 200);
      assert.strictEqual(dupVerify.data.data.idempotent, true);

      const replayDiffPay = await client.post(
        '/memberships/verify',
        {
          razorpay_order_id: ordId,
          razorpay_payment_id: `pay_replay_${stamp}`,
          razorpay_signature: signHmac(ordId, `pay_replay_${stamp}`, mockSecret)
        },
        { headers: tc.user.headers }
      );
      assert.strictEqual(replayDiffPay.status, 409);

      // Verify membership state & dates
      const meResp = await client.get('/memberships/me', { headers: tc.user.headers });
      assert.strictEqual(meResp.status, 200);
      assert.strictEqual(meResp.data.data.effectiveTier, tc.label);
      assert.strictEqual(meResp.data.data.membership.billingCycle, tc.cycle);
      assert(new Date(meResp.data.data.membership.endDate) > new Date(meResp.data.data.membership.startDate));

      // Verify exact daily & monthly download quotas
      const quotaResp = await client.get('/downloads/quota', { headers: tc.user.headers });
      assert.strictEqual(quotaResp.status, 200);
      assert.strictEqual(quotaResp.data.data.quota.dailyLimit, tc.plan.dailyDownloadLimit);
      assert.strictEqual(quotaResp.data.data.quota.monthlyLimit, tc.plan.monthlyDownloadLimit);

      // Verify MongoDB transaction & invoice storage + only 1 invoice per captured order
      const payHistory = await client.get('/memberships/payments', { headers: tc.user.headers });
      assert.strictEqual(payHistory.status, 200);
      const capturedTx = payHistory.data.data.items.find((t) => t.razorpayOrderId === ordId);
      assert(capturedTx && capturedTx.status === 'captured' && capturedTx.razorpayPaymentId === payId);

      const invList = await client.get('/memberships/invoices', { headers: tc.user.headers });
      assert.strictEqual(invList.status, 200);
      assert.strictEqual(invList.data.data.total, 1, `${tc.label} must have exactly 1 invoice`);
      const inv = invList.data.data.items[0];
      assert.strictEqual(inv.planTier, tc.label);
      assert.strictEqual(inv.totalAmountPaise, expectedPaise);
      assert.strictEqual(inv.razorpayOrderId, ordId);
      assert.strictEqual(inv.razorpayPaymentId, payId);

      // Download binary PDF invoice & verify cross-user 403 isolation
      const pdfRes = await axios.get(`${serverUrl}/api/memberships/invoices/${inv._id}/pdf`, {
        headers: tc.user.headers,
        responseType: 'arraybuffer',
        proxy: false,
        validateStatus: () => true
      });
      assert.strictEqual(pdfRes.status, 200);
      assert.strictEqual(pdfRes.headers['content-type'], 'application/pdf');
      assert.strictEqual(Buffer.from(pdfRes.data).toString('utf8', 0, 4), '%PDF');

      const otherPdfRes = await client.get(`/memberships/invoices/${inv._id}/pdf`, {
        headers: userOther.headers
      });
      assert.strictEqual(otherPdfRes.status, 403, 'Other users must be blocked from downloading invoice PDF');

      console.log(
        `[PASS] ${tc.label.toUpperCase()} (${tc.cycle}): verified (${tc.paymentMethod}), quota ${tc.plan.dailyDownloadLimit}/day & ${tc.plan.monthlyDownloadLimit}/mo, invoice ${inv.invoiceNumber} PDF verified`
      );
    }

    // Verify userBronze transaction history retains BOTH failed/cancelled attempts AND captured purchase
    const bronzeTxs = (await client.get('/memberships/payments', { headers: userBronze.headers })).data.data.items;
    assert(bronzeTxs.some((t) => t.status === 'failed'), 'Failed/cancelled attempts preserved');
    assert(bronzeTxs.some((t) => t.status === 'captured'), 'Captured transaction preserved');
    const otherUserTxs = (await client.get('/memberships/payments', { headers: userOther.headers })).data.data.items;
    assert.strictEqual(otherUserTxs.length, 0, 'Users cannot see another user transactions');

    // Verify response never exposes Razorpay secret
    const finalPlansCheck = JSON.stringify((await client.get('/memberships/plans')).data);
    assert(!finalPlansCheck.includes(mockSecret));

    console.log('ALL MOCKED RAZORPAY PAYMENT FLOW & SECURITY TESTS PASSED!');
  } finally {
    _setRazorpayClientForTest(null);
    config.razorpay.keyId = prevKeyId;
    config.razorpay.keySecret = prevSecret;
  }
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
      await Notification.deleteMany({ recipient: { $in: CREATED_USER_IDS } });
      await Channel.deleteMany({ owner: { $in: CREATED_USER_IDS } });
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
    console.error('RAZORPAY PAYMENT FLOW TEST FAILED:', err);
    await cleanup();
    process.exit(1);
  });
