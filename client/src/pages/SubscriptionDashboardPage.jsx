/**
 * User Subscription Management Dashboard (/subscription)
 * Displays active plan, remaining validity, entitlements (streaming quality, daily watch limit,
 * download quotas, courses, ad-free), billing history, lifecycle ledger, PDF invoice downloads,
 * and cancellation/downgrade/upgrade actions.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Crown,
  CreditCard,
  Download,
  FileText,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Tv,
  Sparkles,
  History
} from 'lucide-react';
import membershipService from '../services/membershipService';
import { formatTimeAgo } from '../utils/formatters';

const formatCurrency = (paise, currency = 'INR') => {
  const amt = (Number(paise) || 0) / 100;
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency || 'INR' }).format(amt);
  } catch {
    return `${currency} ${amt}`;
  }
};

export const SubscriptionDashboardPage = () => {
  const [meData, setMeData] = useState(null);
  const [payments, setPayments] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [lifecycle, setLifecycle] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('invoices');
  const [cancelling, setCancelling] = useState(false);
  const [banner, setBanner] = useState(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [meRes, payRes, invRes, lcRes] = await Promise.all([
        membershipService.getMyMembership(),
        membershipService.getMyPayments({ limit: 25 }),
        membershipService.getMyInvoices({ limit: 25 }),
        membershipService.getMyLifecycle({ limit: 25 })
      ]);

      setMeData(meRes.data?.data || meRes.data);
      setPayments((payRes.data?.data || payRes.data)?.items || []);
      setInvoices((invRes.data?.data || invRes.data)?.items || []);
      setLifecycle((lcRes.data?.data || lcRes.data)?.items || []);
    } catch (err) {
      setBanner({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to load subscription dashboard.'
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleDownloadPdf = async (invoice) => {
    try {
      const res = await membershipService.downloadInvoicePdf(invoice._id);
      const blob =
        res instanceof Blob
          ? res
          : new Blob([res?.data || res], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${invoice.invoiceNumber}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setBanner({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to download PDF invoice.'
      });
    }
  };

  const handleCancelSubscription = async () => {
    setCancelling(true);
    setBanner(null);
    try {
      const res = await membershipService.cancelMembership({
        immediate: false,
        reason: 'Cancelled from Subscription Dashboard'
      });
      setBanner({
        type: 'success',
        message:
          res.data?.message ||
          'Cancellation scheduled. Your paid benefits remain active until the end of your current billing period.'
      });
      await loadAll();
    } catch (err) {
      setBanner({
        type: 'error',
        message: err?.response?.data?.message || 'Failed to schedule cancellation.'
      });
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="py-20 flex justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  const membership = meData?.membership;
  const plan = meData?.plan;
  const quota = meData?.quota;
  const watchSnapshot = meData?.watchSnapshot;
  const entitlements = meData?.entitlements || {};
  const tier = meData?.effectiveTier || 'free';

  const daysRemaining =
    membership?.endDate && tier !== 'free'
      ? Math.max(0, Math.ceil((new Date(membership.endDate) - new Date()) / 86400000))
      : null;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-2.5">
            <Crown className="w-6 h-6 text-amber-500" />
            <span>My Subscription & Billing</span>
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500 mt-1">
            Inspect active entitlements, remaining daily watch time & download quotas, invoices, and plan lifecycle.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            to="/plans"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition"
          >
            <Sparkles className="w-4 h-4" />
            <span>{tier === 'free' ? 'Upgrade Membership' : 'Compare / Change Plan'}</span>
          </Link>
          <Link
            to="/downloads"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-xs font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]"
          >
            <Download className="w-4 h-4" />
            <span>Downloads</span>
          </Link>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs sm:text-sm flex items-center gap-2.5 ${
            banner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400'
          }`}
        >
          {banner.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{banner.message}</span>
        </div>
      )}

      {/* Active Membership Card */}
      <div className="p-6 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 rounded-full text-xs font-bold uppercase bg-blue-600 text-white">
              {plan?.name || tier} Tier
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold capitalize bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              {membership?.status || 'active'}
            </span>
            {tier !== 'free' && (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold capitalize bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                {membership?.billingCycle || 'monthly'} billing
              </span>
            )}
            {membership?.cancelAtPeriodEnd && (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-600">
                Ends at period expiry
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 text-xs text-neutral-500">
            <div>
              <span className="block text-[11px] uppercase">Start Date</span>
              <span className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                {membership?.startDate ? new Date(membership.startDate).toLocaleDateString() : 'Active Base'}
              </span>
            </div>
            <div>
              <span className="block text-[11px] uppercase">Expiry / Valid Through</span>
              <span className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                {membership?.endDate && tier !== 'free'
                  ? `${new Date(membership.endDate).toLocaleDateString()} (${daysRemaining}d left)`
                  : 'No expiry'}
              </span>
            </div>
            <div>
              <span className="block text-[11px] uppercase">Renewal Status</span>
              <span className="font-semibold capitalize text-[#0f0f0f] dark:text-[#f1f1f1]">
                {membership?.autoRenew ? 'Auto-Renew Enabled' : tier === 'free' ? 'Standard Free' : 'Manual Renewal'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {tier !== 'free' && (
            <Link
              to="/plans"
              className="px-4 py-2 rounded-full text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition"
            >
              Renew / Upgrade
            </Link>
          )}
          {tier !== 'free' && !membership?.cancelAtPeriodEnd && (
            <button
              type="button"
              disabled={cancelling}
              onClick={handleCancelSubscription}
              className="px-4 py-2 rounded-full text-xs font-semibold border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-500/10 transition"
            >
              {cancelling ? 'Cancelling...' : 'Cancel at Period End'}
            </button>
          )}
        </div>
      </div>

      {/* Entitlements & Quotas Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Streaming Quality</span>
            <Tv className="w-4 h-4 text-blue-500" />
          </div>
          <p className="text-xl font-bold uppercase">{entitlements.maxStreamingQuality || '480p'}</p>
          <p className="text-[11px] text-neutral-500">
            {entitlements.adSystemEnabled
              ? `Ad-Free: ${entitlements.adFree ? 'Enabled' : 'Standard'}`
              : 'Adaptive playback supported'}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Daily Watch Time</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <p className="text-xl font-bold">
            {watchSnapshot?.isUnlimitedWatchTime
              ? 'Unlimited'
              : `${watchSnapshot?.watchedMinutesToday || 0} / ${watchSnapshot?.dailyWatchLimitMinutes || 0}m`}
          </p>
          <p className="text-[11px] text-neutral-500">
            {watchSnapshot?.isUnlimitedWatchTime
              ? 'No daily cap on your plan'
              : `Remaining today: ${Math.floor((watchSnapshot?.remainingSecondsToday || 0) / 60)} mins`}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Download Quotas</span>
            <Download className="w-4 h-4 text-emerald-500" />
          </div>
          <p className="text-xl font-bold">
            {quota ? `${quota.dailyRemaining}/${quota.dailyLimit} today` : '—'}
          </p>
          <p className="text-[11px] text-neutral-500">
            Monthly left: {quota ? `${quota.monthlyRemaining}/${quota.monthlyLimit}` : '—'}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Premium & Courses</span>
            <ShieldCheck className="w-4 h-4 text-purple-500" />
          </div>
          <p className="text-xl font-bold">
            {entitlements.courseAccess ? 'Courses Unlocked' : entitlements.premiumContentAccess ? 'Premium Tier' : 'Public Only'}
          </p>
          <p className="text-[11px] text-neutral-500">
            Priority Access: <strong>{entitlements.priorityAccess ? 'Yes' : 'No'}</strong>
          </p>
        </div>
      </div>

      {/* Tabs: Invoices / Payments / Lifecycle */}
      <div className="flex flex-wrap gap-2 border-b border-neutral-200 dark:border-neutral-800">
        {[
          { id: 'invoices', label: `Invoices (${invoices.length})`, icon: <FileText className="w-4 h-4" /> },
          { id: 'payments', label: `Payment History (${payments.length})`, icon: <CreditCard className="w-4 h-4" /> },
          { id: 'lifecycle', label: `Subscription Events (${lifecycle.length})`, icon: <History className="w-4 h-4" /> }
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition ${
              activeTab === tab.id
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-neutral-500 hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1]'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {activeTab === 'invoices' ? (
        <div className="rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
          {invoices.length === 0 ? (
            <div className="p-8 text-center text-xs text-neutral-500">No invoices generated yet.</div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-50 dark:bg-neutral-900 text-neutral-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Invoice #</th>
                  <th className="px-4 py-3">Plan / Cycle</th>
                  <th className="px-4 py-3">Total</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Issued</th>
                  <th className="px-4 py-3">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {invoices.map((inv) => (
                  <tr key={inv._id}>
                    <td className="px-4 py-3 font-mono font-semibold">{inv.invoiceNumber}</td>
                    <td className="px-4 py-3 capitalize">
                      {inv.planNameSnapshot} ({inv.billingCycle})
                    </td>
                    <td className="px-4 py-3 font-semibold">
                      {formatCurrency(inv.totalAmountPaise, inv.currency)}
                    </td>
                    <td className="px-4 py-3 capitalize">{inv.status}</td>
                    <td className="px-4 py-3 text-neutral-500">{formatTimeAgo(inv.issuedAt)}</td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => handleDownloadPdf(inv)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                      >
                        <Download className="w-3.5 h-3.5" /> PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : activeTab === 'payments' ? (
        <div className="rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
          {payments.length === 0 ? (
            <div className="p-8 text-center text-xs text-neutral-500">No payment transactions recorded yet.</div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-50 dark:bg-neutral-900 text-neutral-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Plan / Action</th>
                  <th className="px-4 py-3">Order ID</th>
                  <th className="px-4 py-3">Payment ID</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {payments.map((tx) => (
                  <tr key={tx._id}>
                    <td className="px-4 py-3 capitalize font-semibold">
                      {tx.planTier} ({tx.billingCycle} • {tx.actionType})
                    </td>
                    <td className="px-4 py-3 font-mono">{tx.razorpayOrderId}</td>
                    <td className="px-4 py-3 font-mono">{tx.razorpayPaymentId || '—'}</td>
                    <td className="px-4 py-3 font-semibold">
                      {formatCurrency(tx.amountInPaise, tx.currency)}
                    </td>
                    <td className="px-4 py-3 capitalize">{tx.status}</td>
                    <td className="px-4 py-3 text-neutral-500">{formatTimeAgo(tx.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
          {lifecycle.length === 0 ? (
            <div className="p-8 text-center text-xs text-neutral-500">No subscription lifecycle events yet.</div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-50 dark:bg-neutral-900 text-neutral-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Transition</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Notes</th>
                  <th className="px-4 py-3">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {lifecycle.map((ev) => (
                  <tr key={ev._id}>
                    <td className="px-4 py-3 font-semibold capitalize">{ev.eventType.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-3 capitalize">
                      {ev.fromTier || 'none'} -&gt; {ev.toTier}
                    </td>
                    <td className="px-4 py-3 capitalize">{ev.source}</td>
                    <td className="px-4 py-3 text-neutral-500">{ev.notes}</td>
                    <td className="px-4 py-3 text-neutral-500">{formatTimeAgo(ev.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
};

export default SubscriptionDashboardPage;
