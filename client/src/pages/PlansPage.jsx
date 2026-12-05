/**
 * VidTube Subscription Plans & Razorpay Checkout Page
 * Displays Free, Bronze, Silver, and Gold tiers, active membership status,
 * billing history, downgrade/cancellation controls, and genuine Razorpay checkout.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Crown,
  Check,
  ShieldCheck,
  AlertCircle,
  Loader2,
  CreditCard,
  Calendar,
  Download,
  Laptop
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import membershipService from '../services/membershipService';
import { formatTimeAgo } from '../utils/formatters';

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

export const PlansPage = () => {
  const { user, isAuthenticated } = useAuth();
  const [plans, setPlans] = useState([]);
  const [razorpayConfigured, setRazorpayConfigured] = useState(false);
  const [myData, setMyData] = useState(null);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [processingTier, setProcessingTier] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [statusBanner, setStatusBanner] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const plansRes = await membershipService.getPlans();
      const plansPayload = plansRes.data?.data || plansRes.data;
      setPlans(plansPayload?.plans || []);
      setRazorpayConfigured(Boolean(plansPayload?.razorpayConfigured));

      if (isAuthenticated) {
        const [meRes, payRes] = await Promise.all([
          membershipService.getMyMembership(),
          membershipService.getMyPayments({ limit: 15 })
        ]);
        setMyData(meRes.data?.data || meRes.data);
        const payData = payRes.data?.data || payRes.data;
        setPayments(payData?.items || []);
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

  const handleSubscribe = async (plan) => {
    if (!isAuthenticated) {
      setStatusBanner({ type: 'error', message: 'Please sign in to upgrade your membership.' });
      return;
    }

    setProcessingTier(plan.tier);
    setStatusBanner(null);

    try {
      const orderRes = await membershipService.createOrder(plan.tier);
      const order = orderRes.data?.data || orderRes.data;

      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        throw new Error('Could not load Razorpay checkout script from checkout.razorpay.com.');
      }

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: 'VidTube Membership',
        description: `${plan.name} Download Plan (${plan.billingCycleDays} days)`,
        order_id: order.orderId,
        prefill: {
          name: user?.name || '',
          email: user?.email || ''
        },
        theme: { color: '#2563eb' },
        handler: async (response) => {
          try {
            await membershipService.verifyPayment({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature
            });
            setStatusBanner({
              type: 'success',
              message: `Payment verified! Your ${plan.name} membership is now active.`
            });
            await loadData();
          } catch (verifyErr) {
            setStatusBanner({
              type: 'error',
              message:
                verifyErr?.response?.data?.message ||
                'Payment verification failed. Contact support with your payment ID.'
            });
          } finally {
            setProcessingTier('');
          }
        },
        modal: {
          ondismiss: () => {
            setProcessingTier('');
            setStatusBanner({
              type: 'info',
              message: 'Payment checkout was closed before completion. Your plan was not changed.'
            });
          }
        }
      });

      rzp.on('payment.failed', (resp) => {
        setProcessingTier('');
        setStatusBanner({
          type: 'error',
          message: `Razorpay payment failed: ${resp?.error?.description || 'Transaction declined'}`
        });
      });

      rzp.open();
    } catch (err) {
      setProcessingTier('');
      setStatusBanner({
        type: 'error',
        message:
          err?.response?.data?.message ||
          err.message ||
          'Unable to start Razorpay checkout.'
      });
    }
  };

  const handleCancelSubscription = async () => {
    setCancelling(true);
    setStatusBanner(null);
    try {
      const res = await membershipService.cancelMembership({
        immediate: false,
        reason: 'User requested cancellation from Plans page'
      });
      setStatusBanner({
        type: 'success',
        message:
          res.data?.message ||
          'Your paid plan will remain active until the end of your billing cycle.'
      });
      await loadData();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to schedule cancellation.'
      });
    } finally {
      setCancelling(false);
    }
  };

  const currentTier = myData?.effectiveTier || 'free';
  const membership = myData?.membership;
  const quota = myData?.quota;
  const hasPlaceholders = plans.some((p) => p.isDefaultPlaceholder);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-semibold mb-2">
            <Crown className="w-3.5 h-3.5" />
            <span>VidTube Membership & Offline Downloads</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
            Choose Your Download Plan
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
            Free users get 1 eligible video download per day. Upgrade with Razorpay for higher daily/monthly quotas, HD/Full HD quality, and more devices.
          </p>
        </div>
        {isAuthenticated && (
          <Link
            to="/downloads"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-xs font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] transition self-start"
          >
            <Download className="w-4 h-4" />
            <span>My Downloads & Devices</span>
          </Link>
        )}
      </div>

      {/* Status Notice */}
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

      {/* Razorpay Server Config Notice */}
      {!razorpayConfigured && !loading && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs sm:text-sm text-amber-800 dark:text-amber-300 flex items-start gap-3">
          <CreditCard className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <div>
            <strong>Razorpay Live/Test Keys Not Configured Yet:</strong> Configure{' '}
            <code className="px-1 py-0.5 rounded bg-black/10 dark:bg-white/10">RAZORPAY_KEY_ID</code>,{' '}
            <code className="px-1 py-0.5 rounded bg-black/10 dark:bg-white/10">RAZORPAY_KEY_SECRET</code>, and{' '}
            <code className="px-1 py-0.5 rounded bg-black/10 dark:bg-white/10">RAZORPAY_WEBHOOK_SECRET</code> in{' '}
            <code>server/.env</code> to enable paid Razorpay checkout transactions. Free plan (1 download/day) remains active.
          </div>
        </div>
      )}

      {/* Configurable Placeholder Notice */}
      {hasPlaceholders && !loading && (
        <div className="p-3.5 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400">
          Note: Paid tier limits & pricing for Bronze, Silver, and Gold currently reflect administrator-configurable default placeholders and can be confirmed or updated anytime in the Admin Control Center without modifying code.
        </div>
      )}

      {/* Active Membership & Quota Summary Card */}
      {isAuthenticated && quota && (
        <div className="p-5 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                Current Active Plan:
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-600 text-white capitalize">
                {currentTier}
              </span>
              {membership?.cancelAtPeriodEnd && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  Cancels at period end
                </span>
              )}
            </div>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              Daily Quota: <strong>{quota.dailyUsed}/{quota.dailyLimit}</strong> • Monthly Quota:{' '}
              <strong>{quota.monthlyUsed}/{quota.monthlyLimit}</strong> • Resets in{' '}
              <code>{quota.timezone}</code>
            </p>
            {membership?.endDate && currentTier !== 'free' && (
              <p className="text-xs text-neutral-500 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                <span>Valid until: {new Date(membership.endDate).toLocaleString()}</span>
              </p>
            )}
          </div>

          {currentTier !== 'free' && !membership?.cancelAtPeriodEnd && (
            <button
              type="button"
              disabled={cancelling}
              onClick={handleCancelSubscription}
              className="px-4 py-2 rounded-full border border-red-300 dark:border-red-800 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition self-start md:self-center"
            >
              {cancelling ? 'Processing...' : 'Cancel Auto-Renewal'}
            </button>
          )}
        </div>
      )}

      {/* Plans Grid */}
      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {plans.map((plan) => {
            const isCurrent = isAuthenticated && currentTier === plan.tier;
            const tierRankMap = { free: 0, bronze: 1, silver: 2, gold: 3 };
            const isDowngrade = isAuthenticated && (tierRankMap[plan.tier] ?? 0) < (tierRankMap[currentTier] ?? 0);
            const highlight = plan.tier === 'silver';

            return (
              <div
                key={plan.tier}
                className={`rounded-2xl p-5 flex flex-col justify-between border transition ${
                  isCurrent
                    ? 'bg-blue-50/50 dark:bg-blue-950/20 border-blue-500 shadow-lg shadow-blue-500/10'
                    : highlight
                      ? 'bg-white dark:bg-[#1f1f1f] border-blue-400/50 dark:border-blue-500/40 shadow-md'
                      : 'bg-white dark:bg-[#1f1f1f] border-neutral-200 dark:border-neutral-800'
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                      {plan.name}
                    </h2>
                    {isCurrent && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-600 text-white">
                        ACTIVE
                      </span>
                    )}
                    {!isCurrent && plan.isDefaultPlaceholder && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-500">
                        Configurable
                      </span>
                    )}
                  </div>

                  <div>
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-extrabold text-[#0f0f0f] dark:text-[#f1f1f1]">
                        {formatCurrency(plan.priceInPaise, plan.currency)}
                      </span>
                      <span className="text-xs text-neutral-500">
                        /{plan.billingCycleDays}d
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 min-h-[32px]">
                      {plan.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
                    <div className="flex justify-between font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                      <span>Daily Downloads</span>
                      <span>{plan.dailyDownloadLimit}/day</span>
                    </div>
                    <div className="flex justify-between font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                      <span>Monthly Downloads</span>
                      <span>{plan.monthlyDownloadLimit}/mo</span>
                    </div>
                    <div className="flex justify-between text-neutral-600 dark:text-neutral-400">
                      <span>Max Quality</span>
                      <span className="uppercase font-medium">
                        {plan.allowedQualities?.[plan.allowedQualities.length - 1] || '480p'}
                      </span>
                    </div>
                    <div className="flex justify-between text-neutral-600 dark:text-neutral-400">
                      <span className="flex items-center gap-1">
                        <Laptop className="w-3.5 h-3.5" /> Devices
                      </span>
                      <span>{plan.maxDevices}</span>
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
                    <button
                      type="button"
                      disabled
                      className="w-full py-2.5 rounded-full text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-500 cursor-default"
                    >
                      {isCurrent ? 'Current Plan (1/day)' : 'Default Base Tier'}
                    </button>
                  ) : isDowngrade ? (
                    <button
                      type="button"
                      disabled
                      className="w-full py-2.5 rounded-full text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-500 cursor-not-allowed"
                    >
                      Included in Higher Tier
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={processingTier === plan.tier}
                      onClick={() => handleSubscribe(plan)}
                      className="w-full py-2.5 rounded-full text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white transition flex items-center justify-center gap-2"
                    >
                      {processingTier === plan.tier ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-4 h-4" />
                      )}
                      <span>
                        {isCurrent ? `Renew ${plan.name}` : `Subscribe ${plan.name}`}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Payment History Table */}
      {isAuthenticated && payments.length > 0 && (
        <div className="rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
            <h2 className="text-base font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
              Recent Billing & Razorpay Transactions
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-50 dark:bg-neutral-900 text-neutral-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Plan</th>
                  <th className="px-4 py-3">Order ID</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {payments.map((tx) => (
                  <tr key={tx._id}>
                    <td className="px-4 py-3 font-semibold capitalize text-[#0f0f0f] dark:text-[#f1f1f1]">
                      {tx.planTier} ({tx.actionType})
                    </td>
                    <td className="px-4 py-3 font-mono text-neutral-500">{tx.razorpayOrderId}</td>
                    <td className="px-4 py-3 font-semibold">
                      {formatCurrency(tx.amountInPaise, tx.currency)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full font-semibold capitalize ${
                          tx.status === 'captured'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : tx.status === 'failed'
                              ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                              : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-neutral-500">{formatTimeAgo(tx.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default PlansPage;
