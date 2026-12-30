/**
 * VidTube Admin Subscription Management & Billing Control Center (/admin/subscriptions)
 * Strictly ADMIN & SUPER_ADMIN roles only.
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Crown,
  Save,
  Search,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Download,
  FileText,
  Mail,
  History
} from 'lucide-react';
import adminService from '../../services/adminService';
import membershipService from '../../services/membershipService';
import { formatTimeAgo } from '../../utils/formatters';

export const AdminSubscriptionsPage = () => {
  const [overview, setOverview] = useState(null);
  const [subsList, setSubsList] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [lifecycle, setLifecycle] = useState([]);
  const [emails, setEmails] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('plans');
  const [tierFilter, setTierFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [planForms, setPlanForms] = useState({});
  const [businessForm, setBusinessForm] = useState({
    companyName: 'VidTube',
    supportEmail: '',
    supportPhone: '',
    businessAddress: '',
    taxLabel: '',
    taxId: '',
    taxRatePercent: 0,
    invoicePrefix: 'VT-INV',
    requirePlanConfirmationBeforePurchase: false
  });
  const [savingKey, setSavingKey] = useState('');
  const [feedback, setFeedback] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ovRes, subRes, invRes, lcRes, emRes] = await Promise.all([
        adminService.getSubscriptionsOverview(),
        adminService.getSubscriptionsList({
          tier: tierFilter,
          status: statusFilter,
          search: search.trim() || undefined
        }),
        adminService.getInvoices({ limit: 30 }),
        adminService.getSubscriptionLifecycleLogs({ limit: 30 }),
        adminService.getEmailJobs({ limit: 30 })
      ]);

      const ov = ovRes.data?.data || ovRes.data;
      setOverview(ov);

      const forms = {};
      for (const p of ov?.plans || []) {
        forms[p.tier] = {
          monthlyPrice: p.billingDurations?.monthly?.priceInPaise ?? p.priceInPaise ?? 0,
          quarterlyPrice: p.billingDurations?.quarterly?.priceInPaise ?? (p.priceInPaise || 0) * 3,
          yearlyPrice: p.billingDurations?.yearly?.priceInPaise ?? (p.priceInPaise || 0) * 12,
          dailyDownloadLimit: p.dailyDownloadLimit,
          monthlyDownloadLimit: p.monthlyDownloadLimit,
          dailyWatchLimitMinutes: p.dailyWatchLimitMinutes ?? 0,
          maxStreamingQuality: p.maxStreamingQuality || '480p',
          maxDevices: p.maxDevices,
          premiumContentAccess: Boolean(p.premiumContentAccess),
          courseAccess: Boolean(p.courseAccess),
          priorityAccess: Boolean(p.priorityAccess),
          adFree: Boolean(p.adFree),
          isRecommended: Boolean(p.isRecommended),
          isActive: Boolean(p.isActive),
          isDefaultPlaceholder: Boolean(p.isDefaultPlaceholder)
        };
      }
      setPlanForms(forms);

      if (ov?.policy) {
        const biz = ov.policy.invoiceBusinessDetails || {};
        setBusinessForm({
          companyName: biz.companyName || 'VidTube',
          supportEmail: biz.supportEmail || '',
          supportPhone: biz.supportPhone || '',
          businessAddress: biz.businessAddress || '',
          taxLabel: biz.taxLabel || '',
          taxId: biz.taxId || '',
          taxRatePercent: biz.taxRatePercent ?? 0,
          invoicePrefix: biz.invoicePrefix || 'VT-INV',
          requirePlanConfirmationBeforePurchase: Boolean(
            ov.policy.requirePlanConfirmationBeforePurchase
          )
        });
      }

      setSubsList((subRes.data?.data || subRes.data)?.subscriptions || []);
      setInvoices((invRes.data?.data || invRes.data)?.invoices || []);
      setLifecycle((lcRes.data?.data || lcRes.data)?.logs || []);
      setEmails((emRes.data?.data || emRes.data)?.jobs || []);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to load Admin Subscriptions.'
      });
    } finally {
      setLoading(false);
    }
  }, [tierFilter, statusFilter, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSavePlan = async (tier) => {
    const f = planForms[tier];
    if (!f) return;
    setSavingKey(`plan-${tier}`);
    setFeedback(null);

    const streamingListMap = {
      '480p': ['360p', '480p'],
      '720p': ['360p', '480p', '720p'],
      '1080p': ['360p', '480p', '720p', '1080p'],
      auto: ['360p', '480p', '720p', '1080p', 'auto']
    };

    try {
      await adminService.updateMembershipPlan(tier, {
        priceInPaise: Number(f.monthlyPrice),
        billingDurations: {
          monthly: { priceInPaise: Number(f.monthlyPrice), validityDays: 30, isEnabled: true },
          quarterly: { priceInPaise: Number(f.quarterlyPrice), validityDays: 90, isEnabled: true },
          yearly: { priceInPaise: Number(f.yearlyPrice), validityDays: 365, isEnabled: true }
        },
        dailyDownloadLimit: Number(f.dailyDownloadLimit),
        monthlyDownloadLimit: Number(f.monthlyDownloadLimit),
        dailyWatchLimitMinutes: Number(f.dailyWatchLimitMinutes),
        maxStreamingQuality: f.maxStreamingQuality,
        allowedStreamingQualities: streamingListMap[f.maxStreamingQuality] || ['360p', '480p'],
        maxDevices: Number(f.maxDevices),
        premiumContentAccess: Boolean(f.premiumContentAccess),
        courseAccess: Boolean(f.courseAccess),
        priorityAccess: Boolean(f.priorityAccess),
        adFree: Boolean(f.adFree),
        isRecommended: Boolean(f.isRecommended),
        isActive: Boolean(f.isActive),
        isDefaultPlaceholder: false
      });
      setFeedback({ type: 'success', message: `Confirmed and updated '${tier}' plan configuration.` });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.message || `Unable to update '${tier}'.`
      });
    } finally {
      setSavingKey('');
    }
  };

  const handleSaveBusinessDetails = async (e) => {
    e.preventDefault();
    setSavingKey('business');
    setFeedback(null);
    try {
      const { requirePlanConfirmationBeforePurchase, ...invoiceBusinessDetails } = businessForm;
      await adminService.updatePlatformSettings({
        requirePlanConfirmationBeforePurchase,
        invoiceBusinessDetails: {
          ...invoiceBusinessDetails,
          taxRatePercent: Number(invoiceBusinessDetails.taxRatePercent) || 0
        }
      });
      setFeedback({ type: 'success', message: 'Invoice business details & purchase policy saved.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to save invoice settings.'
      });
    } finally {
      setSavingKey('');
    }
  };

  const handleOverrideTier = async (userId, tier) => {
    setSavingKey(`ovr-${userId}`);
    try {
      await adminService.overrideUserMembership(userId, { tier, durationDays: 30, status: 'active' });
      setFeedback({ type: 'success', message: `Updated user membership to ${tier}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', message: err?.response?.data?.message || 'Failed override.' });
    } finally {
      setSavingKey('');
    }
  };

  const handleDownloadInvoice = async (invoice) => {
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
    } catch {
      setFeedback({ type: 'error', message: 'Failed downloading invoice PDF.' });
    }
  };

  const metrics = overview?.metrics || {};
  const tierCounts = metrics.tierCounts || {};

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Crown className="w-6 h-6 text-amber-500" />
          <span>Admin Subscription & Billing Management</span>
        </h1>
        <p className="text-sm text-gray-500">
          Configure Free/Bronze/Silver/Gold plans & pricing, inspect subscribers, download invoices, and audit lifecycle transitions.
        </p>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400'
          }`}
        >
          {feedback.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Metrics Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800">
          <span className="text-xs text-gray-500">Total Users</span>
          <p className="text-xl font-bold mt-1">{metrics.totalUsers || 0}</p>
          <p className="text-[11px] text-gray-400">Free: {tierCounts.free || 0}</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800">
          <span className="text-xs text-gray-500">Paid Breakdown</span>
          <p className="text-sm font-bold mt-1">
            B: {tierCounts.bronze || 0} • S: {tierCounts.silver || 0} • G: {tierCounts.gold || 0}
          </p>
          <p className="text-[11px] text-gray-400">Pending Cancel: {metrics.cancellationRequestsCount || 0}</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800">
          <span className="text-xs text-gray-500">30d Captured Revenue</span>
          <p className="text-xl font-bold text-emerald-600 mt-1">
            ₹{((metrics.monthlyRevenuePaise || 0) / 100).toFixed(0)}
          </p>
          <p className="text-[11px] text-gray-400">{metrics.capturedLast30DaysCount || 0} payments</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800">
          <span className="text-xs text-gray-500">Upgrades / Downgrades</span>
          <p className="text-xl font-bold text-blue-600 mt-1">
            {metrics.upgradesCount || 0} / {metrics.downgradesCount || 0}
          </p>
          <p className="text-[11px] text-gray-400">Expired: {metrics.statusCounts?.expired || 0}</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800">
          <span className="text-xs text-gray-500">Failed Payments</span>
          <p className="text-xl font-bold text-red-600 mt-1">{metrics.failedPaymentsCount || 0}</p>
          <p className="text-[11px] text-gray-400">Review in Lifecycle/Logs</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-gray-800">
        {[
          { id: 'plans', label: 'Plan Configurator' },
          { id: 'subscribers', label: 'Subscribers' },
          { id: 'invoices', label: 'Invoices' },
          { id: 'lifecycle', label: 'Lifecycle & Emails' },
          { id: 'business', label: 'Invoice Business/Tax Config' }
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`px-4 py-2 text-sm font-semibold border-b-2 transition ${
              activeTab === t.id ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-12 flex justify-center">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
        </div>
      ) : activeTab === 'plans' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {(overview?.plans || []).map((plan) => {
            const f = planForms[plan.tier] || {};
            const isFree = plan.tier === 'free';
            return (
              <div
                key={plan.tier}
                className="p-5 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 space-y-4 text-xs"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold capitalize">{plan.name} Tier</h3>
                    {plan.isDefaultPlaceholder && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-600 font-semibold">
                        Needs Confirmation
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={savingKey === `plan-${plan.tier}`}
                    onClick={() => handleSavePlan(plan.tier)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                  >
                    <Save className="w-3.5 h-3.5" /> Save & Confirm
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-gray-500 mb-1">Monthly (Paise)</label>
                    <input
                      type="number"
                      disabled={isFree}
                      value={f.monthlyPrice ?? 0}
                      onChange={(e) =>
                        setPlanForms((prev) => ({ ...prev, [plan.tier]: { ...prev[plan.tier], monthlyPrice: e.target.value } }))
                      }
                      className="w-full px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-500 mb-1">Quarterly (Paise)</label>
                    <input
                      type="number"
                      disabled={isFree}
                      value={f.quarterlyPrice ?? 0}
                      onChange={(e) =>
                        setPlanForms((prev) => ({ ...prev, [plan.tier]: { ...prev[plan.tier], quarterlyPrice: e.target.value } }))
                      }
                      className="w-full px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-500 mb-1">Yearly (Paise)</label>
                    <input
                      type="number"
                      disabled={isFree}
                      value={f.yearlyPrice ?? 0}
                      onChange={(e) =>
                        setPlanForms((prev) => ({ ...prev, [plan.tier]: { ...prev[plan.tier], yearlyPrice: e.target.value } }))
                      }
                      className="w-full px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="block text-gray-500 mb-1">Watch Mins/Day</label>
                    <input
                      type="number"
                      value={f.dailyWatchLimitMinutes ?? 0}
                      onChange={(e) =>
                        setPlanForms((prev) => ({ ...prev, [plan.tier]: { ...prev[plan.tier], dailyWatchLimitMinutes: e.target.value } }))
                      }
                      className="w-full px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-500 mb-1">DL / Day</label>
                    <input
                      type="number"
                      disabled={isFree}
                      value={f.dailyDownloadLimit ?? 1}
                      onChange={(e) =>
                        setPlanForms((prev) => ({ ...prev, [plan.tier]: { ...prev[plan.tier], dailyDownloadLimit: e.target.value } }))
                      }
                      className="w-full px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-500 mb-1">DL / Month</label>
                    <input
                      type="number"
                      value={f.monthlyDownloadLimit ?? 30}
                      onChange={(e) =>
                        setPlanForms((prev) => ({ ...prev, [plan.tier]: { ...prev[plan.tier], monthlyDownloadLimit: e.target.value } }))
                      }
                      className="w-full px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-500 mb-1">Quality Cap</label>
                    <select
                      value={f.maxStreamingQuality || '480p'}
                      onChange={(e) =>
                        setPlanForms((prev) => ({ ...prev, [plan.tier]: { ...prev[plan.tier], maxStreamingQuality: e.target.value } }))
                      }
                      className="w-full px-2 py-1.5 rounded border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                    >
                      <option value="480p">480p</option>
                      <option value="720p">720p</option>
                      <option value="1080p">1080p</option>
                      <option value="auto">Auto/Max</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap gap-3 pt-1">
                  {[
                    ['premiumContentAccess', 'Premium Content'],
                    ['courseAccess', 'Courses'],
                    ['priorityAccess', 'Priority Access'],
                    ['adFree', 'Ad-Free'],
                    ['isRecommended', 'Recommended'],
                    ['isActive', 'Active']
                  ].map(([k, lbl]) => (
                    <label key={k} className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={Boolean(f[k])}
                        onChange={(e) =>
                          setPlanForms((prev) => ({ ...prev, [plan.tier]: { ...prev[plan.tier], [k]: e.target.checked } }))
                        }
                      />
                      <span>{lbl}</span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : activeTab === 'subscribers' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search user name, username, email..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1e1e1e] text-sm"
              />
            </div>
            <select
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1e1e1e] text-xs"
            >
              <option value="all">All Plans</option>
              <option value="free">Free</option>
              <option value="bronze">Bronze</option>
              <option value="silver">Silver</option>
              <option value="gold">Gold</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1e1e1e] text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="expired">Expired</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 dark:bg-gray-900 text-gray-500 uppercase">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Tier / Cycle</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Valid Until</th>
                  <th className="px-4 py-3">Admin Override</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {subsList.map((s) => (
                  <tr key={s._id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{s.user?.name || 'User'}</div>
                      <div className="text-gray-400">{s.user?.email}</div>
                    </td>
                    <td className="px-4 py-3 capitalize font-semibold">
                      {s.tier} ({s.billingCycle})
                    </td>
                    <td className="px-4 py-3 capitalize">{s.status}</td>
                    <td className="px-4 py-3">{s.endDate ? new Date(s.endDate).toLocaleDateString() : '—'}</td>
                    <td className="px-4 py-3">
                      <select
                        disabled={savingKey === `ovr-${s.user?._id}`}
                        value={s.tier}
                        onChange={(e) => handleOverrideTier(s.user?._id, e.target.value)}
                        className="px-2 py-1 rounded border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 capitalize"
                      >
                        <option value="free">Free</option>
                        <option value="bronze">Bronze</option>
                        <option value="silver">Silver</option>
                        <option value="gold">Gold</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === 'invoices' ? (
        <div className="rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-gray-50 dark:bg-gray-900 text-gray-500 uppercase">
              <tr>
                <th className="px-4 py-3">Invoice #</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Plan / Cycle</th>
                <th className="px-4 py-3">Total</th>
                <th className="px-4 py-3">Issued</th>
                <th className="px-4 py-3">PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
              {invoices.map((inv) => (
                <tr key={inv._id}>
                  <td className="px-4 py-3 font-mono font-semibold">{inv.invoiceNumber}</td>
                  <td className="px-4 py-3">{inv.customerSnapshot?.email || inv.user?.email}</td>
                  <td className="px-4 py-3 capitalize">{inv.planNameSnapshot} ({inv.billingCycle})</td>
                  <td className="px-4 py-3">₹{(inv.totalAmountPaise / 100).toFixed(2)}</td>
                  <td className="px-4 py-3 text-gray-400">{formatTimeAgo(inv.issuedAt)}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => handleDownloadInvoice(inv)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-white font-semibold"
                    >
                      <Download className="w-3 h-3" /> PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : activeTab === 'lifecycle' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 space-y-2">
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <History className="w-4 h-4 text-blue-500" /> Subscription Lifecycle Audit
            </h3>
            <div className="max-h-96 overflow-y-auto space-y-2 text-xs">
              {lifecycle.map((ev) => (
                <div key={ev._id} className="p-2.5 rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800">
                  <div className="font-semibold capitalize">
                    {ev.eventType.replace(/_/g, ' ')} — {ev.user?.email || ev.user} ({ev.fromTier} -&gt; {ev.toTier})
                  </div>
                  <div className="text-gray-400">{ev.notes} • {formatTimeAgo(ev.createdAt)}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 space-y-2">
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Mail className="w-4 h-4 text-emerald-500" /> Transactional Email Jobs
            </h3>
            <div className="max-h-96 overflow-y-auto space-y-2 text-xs">
              {emails.map((em) => (
                <div key={em._id} className="p-2.5 rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800">
                  <div className="flex justify-between font-semibold">
                    <span>{em.toEmail} ({em.templateType})</span>
                    <span className="uppercase">{em.status}</span>
                  </div>
                  <div className="text-gray-400">
                    Attempts: {em.attempts} • {em.lastError || em.subject}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <form
          onSubmit={handleSaveBusinessDetails}
          className="p-5 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 space-y-4 max-w-2xl text-xs"
        >
          <h3 className="text-base font-bold flex items-center gap-2">
            <FileText className="w-4 h-4 text-blue-600" />
            <span>Legal Business, Invoice & Purchase Gate Settings</span>
          </h3>
          <p className="text-gray-500">
            Leave tax/GST fields empty until official business details are confirmed. VidTube never fabricates GST registration numbers.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-gray-500 mb-1">Company / Platform Name</label>
              <input
                type="text"
                value={businessForm.companyName}
                onChange={(e) => setBusinessForm((p) => ({ ...p, companyName: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
              />
            </div>
            <div>
              <label className="block text-gray-500 mb-1">Support Email</label>
              <input
                type="email"
                value={businessForm.supportEmail}
                onChange={(e) => setBusinessForm((p) => ({ ...p, supportEmail: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-gray-500 mb-1">Registered Business Address</label>
              <input
                type="text"
                value={businessForm.businessAddress}
                onChange={(e) => setBusinessForm((p) => ({ ...p, businessAddress: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
              />
            </div>
            <div>
              <label className="block text-gray-500 mb-1">Tax Label (e.g. GSTIN)</label>
              <input
                type="text"
                value={businessForm.taxLabel}
                onChange={(e) => setBusinessForm((p) => ({ ...p, taxLabel: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
              />
            </div>
            <div>
              <label className="block text-gray-500 mb-1">Tax ID / Registration #</label>
              <input
                type="text"
                value={businessForm.taxId}
                onChange={(e) => setBusinessForm((p) => ({ ...p, taxId: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
              />
            </div>
            <div>
              <label className="block text-gray-500 mb-1">Tax Rate (%)</label>
              <input
                type="number"
                min="0"
                max="50"
                value={businessForm.taxRatePercent}
                onChange={(e) => setBusinessForm((p) => ({ ...p, taxRatePercent: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
              />
            </div>
            <div>
              <label className="block text-gray-500 mb-1">Invoice Prefix</label>
              <input
                type="text"
                value={businessForm.invoicePrefix}
                onChange={(e) => setBusinessForm((p) => ({ ...p, invoicePrefix: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
              />
            </div>
          </div>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={businessForm.requirePlanConfirmationBeforePurchase}
              onChange={(e) =>
                setBusinessForm((p) => ({ ...p, requirePlanConfirmationBeforePurchase: e.target.checked }))
              }
            />
            <span>Require admin confirmation of placeholder plans before enabling live purchases</span>
          </label>
          <div>
            <button
              type="submit"
              disabled={savingKey === 'business'}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
            >
              {savingKey === 'business' ? 'Saving...' : 'Save Business & Invoice Settings'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};

export default AdminSubscriptionsPage;
