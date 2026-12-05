/**
 * VidTube Subscription Plans Comparison & Razorpay Checkout Page (/subscriptions & /plans)
 * Supports Monthly / Quarterly / Yearly billing durations, side-by-side feature comparison table,
 * recommended business-rule badge, upgrade/renew/downgrade flows, and genuine Razorpay Checkout.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Crown,
  Check,
  X as XIcon,
  ShieldCheck,
  AlertCircle,
  Loader2,
  CreditCard,
  Calendar,
  Download,
  Sparkles,
  Clock
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import membershipService from '../services/membershipService';

const loadRazorpayCheckoutScript = () =>
  new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });

const formatCurrency = (paise, currency = 'INR') => {
  const amount = (Number(paise) || 0) / 100;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currency || 'INR',
      maximumFractionDigits: 0
    }).format(amount);
  } catch {
    return `₹${amount}`;
  }
};

const getCyclePricing = (plan, billingCycle) => {
  const cfg = plan?.billingDurations?.[billingCycle];
  if (cfg && cfg.priceInPaise !== undefined) {
    return {
      priceInPaise: Number(cfg.priceInPaise),
      validityDays: Number(cfg.validityDays) || (billingCycle === 'yearly' ? 365 : billingCycle === 'quarterly' ? 90 : 30),
      razorpayPlanId: cfg.razorpayPlanId || plan.razorpayPlanId || null
    };
  }
  const mult = billingCycle === 'yearly' ? 12 : billingCycle === 'quarterly' ? 3 : 1;
  return {
    priceInPaise: (Number(plan?.priceInPaise) || 0) * mult,
    validityDays: billingCycle === 'yearly' ? 365 : billingCycle === 'quarterly' ? 90 : plan?.billingCycleDays || 30,
    razorpayPlanId: plan?.razorpayPlanId || null
  };
};

export const PlansPage = () => {
  const { user, isAuthenticated } = useAuth();
  const [billingCycle, setBillingCycle] = useState('monthly');
  const [plans, setPlans] = useState([]);
  const [configMeta, setConfigMeta] = useState({
    razorpayConfigured: false,
    razorpayTestMode: false,
    smtpConfigured: false,
    adSystemEnabled: false,
    requirePlanConfirmationBeforePurchase: false
  });
  const [myData, setMyData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [processingTier, setProcessingTier] = useState('');
  const [downgradingTier, setDowngradingTier] = useState('');
  const [statusBanner, setStatusBanner] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const plansRes = await membershipService.getPlans();
      const plansPayload = plansRes.data?.data || plansRes.data;
      setPlans(plansPayload?.plans || []);
      setConfigMeta({
        razorpayConfigured: Boolean(plansPayload?.razorpayConfigured),
        razorpayTestMode: Boolean(plansPayload?.razorpayTestMode),
        smtpConfigured: Boolean(plansPayload?.smtpConfigured),
        adSystemEnabled: Boolean(plansPayload?.adSystemEnabled),
        requirePlanConfirmationBeforePurchase: Boolean(
          plansPayload?.requirePlanConfirmationBeforePurchase
        )
      });

      if (isAuthenticated) {
        const meRes = await membershipService.getMyMembership();
        setMyData(meRes.data?.data || meRes.data);
      }
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to load subscription plans.'
      });
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSubscribeOrRenew = async (plan) => {
    if (!isAuthenticated) {
      setStatusBanner({ type: 'error', message: 'Please sign in to subscribe or upgrade your membership.' });
      return;
    }

    setProcessingTier(plan.tier);
    setStatusBanner(null);

    try {
      const cyclePricing = getCyclePricing(plan, billingCycle);
      const enableAutoRenew = Boolean(cyclePricing.razorpayPlanId);
      const orderRes = await membershipService.createOrder({
        tier: plan.tier,
        billingCycle,
        enableAutoRenew
      });
      const order = orderRes.data?.data || orderRes.data;

      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        throw new Error('Could not load Razorpay Checkout SDK from checkout.razorpay.com.');
      }

      const checkoutOptions = {
        key: order.keyId,
        currency: order.currency,
        name: 'VidTube Membership',
        description: `${plan.name} Plan (${billingCycle}, ${cyclePricing.validityDays} days)`,
        prefill: {
          name: user?.name || '',
          email: user?.email || ''
        },
        theme: { color: '#2563eb' },
        handler: async (response) => {
          try {
            const verifyRes = await membershipService.verifyPayment({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_subscription_id: response.razorpay_subscription_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature
            });
            const vData = verifyRes.data?.data || verifyRes.data;
            setStatusBanner({
              type: 'success',
              message: `Payment verified! Your ${plan.name} (${billingCycle}) plan is active${
                vData?.invoice?.invoiceNumber ? ` — Invoice: ${vData.invoice.invoiceNumber}` : ''
              }.`
            });
            await loadData();
          } catch (verifyErr) {
            setStatusBanner({
              type: 'error',
              message:
                verifyErr?.response?.data?.message ||
                'Payment signature verification failed. Contact support with your payment ID.'
            });
          } finally {
            setProcessingTier('');
          }
        },
        modal: {
          ondismiss: async () => {
            await membershipService
              .recordOrderFailure({
                razorpay_order_id: order.orderId,
                status: 'cancelled',
                reason: 'User closed Razorpay checkout window'
              })
              .catch(() => {});
            setProcessingTier('');
            setStatusBanner({
              type: 'info',
              message: 'Checkout was closed before completion. Your existing membership was preserved.'
            });
          }
        }
      };

      if (order.mode === 'subscription' && order.subscriptionId) {
        checkoutOptions.subscription_id = order.subscriptionId;
      } else {
        checkoutOptions.amount = order.amount;
        checkoutOptions.order_id = order.orderId;
      }

      const rzp = new window.Razorpay(checkoutOptions);
      rzp.on('payment.failed', async (resp) => {
        await membershipService
          .recordOrderFailure({
            razorpay_order_id: order.orderId,
            status: 'failed',
            reason: resp?.error?.description || 'Razorpay payment failed'
          })
          .catch(() => {});
        setProcessingTier('');
        setStatusBanner({
          type: 'error',
          message: `Razorpay payment failed: ${resp?.error?.description || 'Transaction declined'}. You can retry safely.`
        });
      });

      rzp.open();
    } catch (err) {
      setProcessingTier('');
      setStatusBanner({
        type: 'error',
        message: err?.response?.data?.message || err.message || 'Unable to initiate Razorpay checkout.'
      });
    }
  };

  const handleScheduleDowngrade = async (targetTier) => {
    setDowngradingTier(targetTier);
    setStatusBanner(null);
    try {
      const res = await membershipService.downgradeMembership({
        targetTier,
        immediate: false,
        reason: `Scheduled downgrade to ${targetTier} from Subscriptions page`
      });
      setStatusBanner({
        type: 'success',
        message:
          res.data?.message ||
          `Scheduled downgrade to ${targetTier} at the end of your current billing period.`
      });
      await loadData();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to schedule downgrade.'
      });
    } finally {
      setDowngradingTier('');
    }
  };

  const currentTier = myData?.effectiveTier || 'free';
  const membership = myData?.membership;
  const hasPlaceholders = plans.some((p) => p.isDefaultPlaceholder);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-semibold mb-2">
            <Crown className="w-3.5 h-3.5" />
            <span>VidTube Membership Plans • Razorpay {configMeta.razorpayTestMode ? 'Test Mode' : 'Billing'}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
            Compare Membership Plans
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
            Compare Free, Bronze, Silver, and Gold streaming quality, watch-time allowances, premium content, courses, ad-free benefits, and offline download quotas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAuthenticated && (
            <Link
              to="/subscription"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition"
            >
              <CreditCard className="w-4 h-4" />
              <span>My Subscription Dashboard</span>
            </Link>
          )}
          <Link
            to="/courses"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-xs font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]"
          >
            <Sparkles className="w-4 h-4 text-amber-500" />
            <span>Premium Courses</span>
          </Link>
          {isAuthenticated && (
            <Link
              to="/downloads"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-xs font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]"
            >
              <Download className="w-4 h-4" />
              <span>Downloads</span>
            </Link>
          )}
        </div>
      </div>

      {/* Billing Cycle Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
          <Calendar className="w-4 h-4 text-blue-600" />
          <span>Select Billing Duration:</span>
        </div>
        <div className="inline-flex rounded-full bg-white dark:bg-[#1f1f1f] p-1 border border-neutral-200 dark:border-neutral-700">
          {['monthly', 'quarterly', 'yearly'].map((cycle) => (
            <button
              key={cycle}
              type="button"
              onClick={() => setBillingCycle(cycle)}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold capitalize transition ${
                billingCycle === cycle
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-neutral-600 dark:text-neutral-300 hover:text-[#0f0f0f] dark:hover:text-white'
              }`}
            >
              {cycle}
            </button>
          ))}
        </div>
      </div>

      {statusBanner && (
        <div
          className={`p-4 rounded-2xl border text-sm flex items-start gap-3 ${
            statusBanner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-200'
              : statusBanner.type === 'info'
                ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-200'
                : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300'
          }`}
        >
          <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <span>{statusBanner.message}</span>
        </div>
      )}

      {!configMeta.razorpayConfigured && !loading && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs sm:text-sm text-amber-800 dark:text-amber-300 flex items-start gap-3">
          <CreditCard className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <div>
            <strong>Razorpay Test Mode Credentials Pending:</strong> Configure{' '}
            <code>RAZORPAY_KEY_ID</code>, <code>RAZORPAY_KEY_SECRET</code>, and{' '}
            <code>RAZORPAY_WEBHOOK_SECRET</code> in <code>server/.env</code> before processing real Test Mode transactions.
          </div>
        </div>
      )}

      {hasPlaceholders && !loading && (
        <div className="p-3.5 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400">
          Note: Paid tier pricing and limits for Bronze, Silver, and Gold are administrator-configurable defaults (<code>isDefaultPlaceholder</code>) awaiting final business confirmation in <strong>Admin -&gt; Subscriptions</strong>.
        </div>
      )}

      {/* 4 Plan Cards */}
      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
            {plans.map((plan) => {
              const isCurrent = isAuthenticated && currentTier === plan.tier;
              const tierRankMap = { free: 0, bronze: 1, silver: 2, gold: 3 };
              const isDowngrade =
                isAuthenticated && (tierRankMap[plan.tier] ?? 0) < (tierRankMap[currentTier] ?? 0);
              const cycleInfo = getCyclePricing(plan, billingCycle);

              return (
                <div
                  key={plan.tier}
                  className={`rounded-2xl p-5 flex flex-col justify-between border transition relative ${
                    isCurrent
                      ? 'bg-blue-50/40 dark:bg-blue-950/20 border-blue-500 shadow-lg shadow-blue-500/10'
                      : plan.isRecommended
                        ? 'bg-white dark:bg-[#1f1f1f] border-amber-500/60 shadow-md'
                        : 'bg-white dark:bg-[#1f1f1f] border-neutral-200 dark:border-neutral-800'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                        {plan.name}
                      </h2>
                      <div className="flex items-center gap-1.5">
                        {plan.isRecommended && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500 text-white">
                            RECOMMENDED
                          </span>
                        )}
                        {isCurrent && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-600 text-white">
                            CURRENT
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-baseline gap-1">
                        <span className="text-3xl font-extrabold text-[#0f0f0f] dark:text-[#f1f1f1]">
                          {formatCurrency(cycleInfo.priceInPaise, plan.currency)}
                        </span>
                        <span className="text-xs text-neutral-500">/{cycleInfo.validityDays}d</span>
                      </div>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 min-h-[34px]">
                        {plan.description}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
                      <div className="flex justify-between font-semibold">
                        <span className="text-neutral-500">Streaming Quality</span>
                        <span className="uppercase">{plan.maxStreamingQuality || '480p'}</span>
                      </div>
                      <div className="flex justify-between font-semibold">
                        <span className="text-neutral-500">Daily Watch Limit</span>
                        <span>
                          {plan.dailyWatchLimitMinutes > 0
                            ? `${plan.dailyWatchLimitMinutes} mins/day`
                            : 'Unlimited'}
                        </span>
                      </div>
                      <div className="flex justify-between font-semibold">
                        <span className="text-neutral-500">Download Allowance</span>
                        <span>
                          {plan.dailyDownloadLimit}/day • {plan.monthlyDownloadLimit}/mo
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-neutral-500">Premium Content</span>
                        <span>{plan.premiumContentAccess ? 'Included' : 'Public Only'}</span>
                      </div>
                      {configMeta.adSystemEnabled && (
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Ad-Free</span>
                          <span>{plan.adFree ? 'Yes' : 'Standard'}</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-neutral-500">Renewal Policy</span>
                        <span className="capitalize">{(plan.renewalPolicy || 'manual').replace(/_/g, ' ')}</span>
                      </div>
                    </div>

                    <ul className="space-y-1.5 pt-2">
                      {(plan.features || []).map((feat, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-300"
                        >
                          <Check className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6 pt-4 border-t border-neutral-200 dark:border-neutral-800">
                    {plan.tier === 'free' ? (
                      isDowngrade ? (
                        <button
                          type="button"
                          disabled={downgradingTier === 'free' || membership?.cancelAtPeriodEnd}
                          onClick={() => handleScheduleDowngrade('free')}
                          className="w-full py-2.5 rounded-full text-xs font-semibold border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
                        >
                          {membership?.cancelAtPeriodEnd
                            ? 'Downgrade to Free Scheduled'
                            : downgradingTier === 'free'
                              ? 'Scheduling...'
                              : 'Downgrade to Free at Expiry'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="w-full py-2.5 rounded-full text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-500"
                        >
                          {isCurrent ? 'Your Active Base Plan' : 'Included Free Tier'}
                        </button>
                      )
                    ) : isDowngrade ? (
                      <button
                        type="button"
                        disabled={downgradingTier === plan.tier}
                        onClick={() => handleScheduleDowngrade(plan.tier)}
                        className="w-full py-2.5 rounded-full text-xs font-semibold border border-amber-400/50 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 transition"
                      >
                        {membership?.scheduledDowngradeTier === plan.tier
                          ? `Scheduled for Period End`
                          : downgradingTier === plan.tier
                            ? 'Scheduling...'
                            : `Downgrade to ${plan.name} at Expiry`}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={processingTier === plan.tier}
                        onClick={() => handleSubscribeOrRenew(plan)}
                        className="w-full py-2.5 rounded-full text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white transition flex items-center justify-center gap-2"
                      >
                        {processingTier === plan.tier ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <ShieldCheck className="w-4 h-4" />
                        )}
                        <span>
                          {isCurrent
                            ? `Renew ${plan.name} (${billingCycle})`
                            : currentTier === 'free'
                              ? `Select ${plan.name} (${billingCycle})`
                              : `Upgrade to ${plan.name}`}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Complete Feature Comparison Table */}
          <div className="rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                Detailed Plan Feature Comparison ({billingCycle.toUpperCase()})
              </h2>
              <span className="text-xs text-neutral-500 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" /> Server-enforced entitlements
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-900 text-neutral-500 uppercase">
                  <tr>
                    <th className="px-4 py-3">Capability / Benefit</th>
                    {plans.map((p) => (
                      <th key={p.tier} className="px-4 py-3 text-center">
                        {p.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  <tr>
                    <td className="px-4 py-3 font-semibold">Price ({billingCycle})</td>
                    {plans.map((p) => {
                      const c = getCyclePricing(p, billingCycle);
                      return (
                        <td key={p.tier} className="px-4 py-3 text-center font-bold">
                          {formatCurrency(c.priceInPaise, p.currency)} / {c.validityDays}d
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-semibold">Max Streaming Quality</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 text-center uppercase">
                        {p.maxStreamingQuality || '480p'}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-semibold">Daily Watch-Time Allowance</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 text-center">
                        {p.dailyWatchLimitMinutes > 0 ? `${p.dailyWatchLimitMinutes} mins/day` : 'Unlimited'}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-semibold">Daily / Monthly Downloads</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 text-center">
                        {p.dailyDownloadLimit}/day • {p.monthlyDownloadLimit}/mo
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-semibold">Registered Devices</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 text-center">
                        {p.maxDevices}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-semibold">Premium Content Access</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 text-center">
                        {p.premiumContentAccess ? (
                          <Check className="w-4 h-4 text-emerald-500 mx-auto" />
                        ) : (
                          <XIcon className="w-4 h-4 text-neutral-400 mx-auto" />
                        )}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-semibold">Exclusive Courses</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 text-center">
                        {p.courseAccess ? (
                          <Check className="w-4 h-4 text-emerald-500 mx-auto" />
                        ) : (
                          <XIcon className="w-4 h-4 text-neutral-400 mx-auto" />
                        )}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-semibold">Priority Early Content</td>
                    {plans.map((p) => (
                      <td key={p.tier} className="px-4 py-3 text-center">
                        {p.priorityAccess ? (
                          <Check className="w-4 h-4 text-emerald-500 mx-auto" />
                        ) : (
                          <XIcon className="w-4 h-4 text-neutral-400 mx-auto" />
                        )}
                      </td>
                    ))}
                  </tr>
                  {configMeta.adSystemEnabled && (
                    <tr>
                      <td className="px-4 py-3 font-semibold">Ad-Free Entitlement</td>
                      {plans.map((p) => (
                        <td key={p.tier} className="px-4 py-3 text-center">
                          {p.adFree ? (
                            <Check className="w-4 h-4 text-emerald-500 mx-auto" />
                          ) : (
                            <XIcon className="w-4 h-4 text-neutral-400 mx-auto" />
                          )}
                        </td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default PlansPage;
