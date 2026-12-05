/**
 * VidTube Admin Downloads, Subscription Plans & Billing Management (/admin/downloads)
 * Strictly restricted to ADMIN and SUPER_ADMIN roles.
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Download,
  Crown,
  ShieldAlert,
  Save,
  Ban,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Search
} from 'lucide-react';
import adminService from '../../services/adminService';
import { formatFileSize, formatTimeAgo } from '../../utils/formatters';

export const AdminDownloadsPage = () => {
  const [overview, setOverview] = useState(null);
  const [logs, setLogs] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('plans');
  const [logSearch, setLogSearch] = useState('');
  const [logStatus, setLogStatus] = useState('all');
  const [planEdits, setPlanEdits] = useState({});
  const [policyForm, setPolicyForm] = useState({
    platformTimezone: 'UTC',
    duplicateDownloadWindowHours: 24,
    downloadSessionExpiryMinutes: 30,
    concurrentDownloadEnforcement: true,
    deviceLimitEnforcement: true,
    downloadsGloballyEnabled: true
  });
  const [feedback, setFeedback] = useState(null);
  const [savingKey, setSavingKey] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ovRes, logRes, payRes] = await Promise.all([
        adminService.getDownloadsOverview(),
        adminService.getDownloadLogs({ search: logSearch.trim() || undefined, status: logStatus, limit: 25 }),
        adminService.getPaymentTransactions({ limit: 25 })
      ]);

      const ov = ovRes.data?.data || ovRes.data;
      setOverview(ov);

      const initialPlanState = {};
      for (const p of ov?.plans || []) {
        initialPlanState[p.tier] = {
          priceInPaise: p.priceInPaise,
          dailyDownloadLimit: p.dailyDownloadLimit,
          monthlyDownloadLimit: p.monthlyDownloadLimit,
          maxConcurrentDownloads: p.maxConcurrentDownloads,
          maxDevices: p.maxDevices,
          allowedQualities: (p.allowedQualities || []).join(', '),
          isActive: p.isActive
        };
      }
      setPlanEdits(initialPlanState);

      if (ov?.policy) {
        setPolicyForm({
          platformTimezone: ov.policy.platformTimezone || 'UTC',
          duplicateDownloadWindowHours: ov.policy.duplicateDownloadWindowHours ?? 24,
          downloadSessionExpiryMinutes: ov.policy.downloadSessionExpiryMinutes ?? 30,
          concurrentDownloadEnforcement: ov.policy.concurrentDownloadEnforcement !== false,
          deviceLimitEnforcement: ov.policy.deviceLimitEnforcement !== false,
          downloadsGloballyEnabled: ov.policy.downloadsGloballyEnabled !== false
        });
      }

      const lData = logRes.data?.data || logRes.data;
      setLogs(lData?.logs || []);

      const pData = payRes.data?.data || payRes.data;
      setPayments(pData?.transactions || []);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to load Admin Downloads data.'
      });
    } finally {
      setLoading(false);
    }
  }, [logSearch, logStatus]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSavePlan = async (tier) => {
    const form = planEdits[tier];
    if (!form) return;
    setSavingKey(`plan-${tier}`);
    setFeedback(null);
    try {
      await adminService.updateMembershipPlan(tier, {
        priceInPaise: Number(form.priceInPaise),
        dailyDownloadLimit: Number(form.dailyDownloadLimit),
        monthlyDownloadLimit: Number(form.monthlyDownloadLimit),
        maxConcurrentDownloads: Number(form.maxConcurrentDownloads),
        maxDevices: Number(form.maxDevices),
        allowedQualities: String(form.allowedQualities)
          .split(',')
          .map((q) => q.trim().toLowerCase())
          .filter(Boolean),
        isActive: Boolean(form.isActive)
      });
      setFeedback({ type: 'success', message: `Updated '${tier}' plan configuration.` });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.message || `Failed to update '${tier}' plan.`
      });
    } finally {
      setSavingKey('');
    }
  };

  const handleSavePolicy = async (e) => {
    e.preventDefault();
    setSavingKey('policy');
    setFeedback(null);
    try {
      await adminService.updatePlatformSettings(policyForm);
      setFeedback({ type: 'success', message: 'Global download policy updated.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.message || 'Failed to update global download policy.'
      });
    } finally {
      setSavingKey('');
    }
  };

  const handleRevokeSession = async (sessionId) => {
    setSavingKey(`revoke-${sessionId}`);
    try {
      await adminService.revokeDownloadSession(sessionId, 'Revoked from Admin Control Center');
      setFeedback({ type: 'success', message: 'Download session revoked.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to revoke session.'
      });
    } finally {
      setSavingKey('');
    }
  };

  const stats = overview?.stats || {};

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Download className="w-6 h-6 text-blue-600" />
            <span>Subscription & Download Management</span>
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Configure tier quotas & pricing, inspect Razorpay payments, and audit download sessions.
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm flex items-center gap-2.5 ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400'
          }`}
        >
          {feedback.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800">
          <p className="text-xs font-semibold text-gray-500">Total Download Attempts</p>
          <p className="text-2xl font-bold mt-1">{stats.totalDownloads || 0}</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800">
          <p className="text-xs font-semibold text-gray-500">Completed Downloads</p>
          <p className="text-2xl font-bold text-emerald-600 mt-1">{stats.completedDownloads || 0}</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800">
          <p className="text-xs font-semibold text-gray-500">Active Sessions</p>
          <p className="text-2xl font-bold text-blue-600 mt-1">{stats.activeSessionsCount || 0}</p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800">
          <p className="text-xs font-semibold text-gray-500">Failed / Expired</p>
          <p className="text-2xl font-bold text-amber-600 mt-1">{stats.failedDownloads || 0}</p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-gray-800">
        {[
          { id: 'plans', label: 'Plans & Quotas' },
          { id: 'logs', label: 'Download Logs' },
          { id: 'payments', label: 'Razorpay Transactions' },
          { id: 'security', label: 'Suspicious Activity & Policy' }
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2 text-sm font-semibold border-b-2 transition ${
              activeTab === tab.id
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
        </div>
      ) : activeTab === 'plans' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {(overview?.plans || []).map((plan) => {
            const form = planEdits[plan.tier] || {};
            const isFree = plan.tier === 'free';
            return (
              <div
                key={plan.tier}
                className="p-5 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Crown className="w-5 h-5 text-amber-500" />
                    <h3 className="text-base font-bold capitalize">{plan.name} Tier</h3>
                    {plan.isDefaultPlaceholder && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-600 text-[11px] font-semibold">
                        Placeholder Default
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={savingKey === `plan-${plan.tier}`}
                    onClick={() => handleSavePlan(plan.tier)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingKey === `plan-${plan.tier}` ? 'Saving...' : 'Save'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-gray-500 mb-1">Price (Paise)</label>
                    <input
                      type="number"
                      disabled={isFree}
                      value={form.priceInPaise ?? 0}
                      onChange={(e) =>
                        setPlanEdits((prev) => ({
                          ...prev,
                          [plan.tier]: { ...prev[plan.tier], priceInPaise: e.target.value }
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-500 mb-1">
                      Daily Limit {isFree && '(Fixed 1)'}
                    </label>
                    <input
                      type="number"
                      disabled={isFree}
                      value={form.dailyDownloadLimit ?? 1}
                      onChange={(e) =>
                        setPlanEdits((prev) => ({
                          ...prev,
                          [plan.tier]: { ...prev[plan.tier], dailyDownloadLimit: e.target.value }
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-500 mb-1">Monthly Limit</label>
                    <input
                      type="number"
                      value={form.monthlyDownloadLimit ?? 30}
                      onChange={(e) =>
                        setPlanEdits((prev) => ({
                          ...prev,
                          [plan.tier]: { ...prev[plan.tier], monthlyDownloadLimit: e.target.value }
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-500 mb-1">Max Devices / Concurrent</label>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        value={form.maxDevices ?? 1}
                        onChange={(e) =>
                          setPlanEdits((prev) => ({
                            ...prev,
                            [plan.tier]: { ...prev[plan.tier], maxDevices: e.target.value }
                          }))
                        }
                        className="w-1/2 px-2 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                      />
                      <input
                        type="number"
                        value={form.maxConcurrentDownloads ?? 1}
                        onChange={(e) =>
                          setPlanEdits((prev) => ({
                            ...prev,
                            [plan.tier]: { ...prev[plan.tier], maxConcurrentDownloads: e.target.value }
                          }))
                        }
                        className="w-1/2 px-2 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                      />
                    </div>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-gray-500 mb-1">Allowed Qualities (comma separated)</label>
                    <input
                      type="text"
                      value={form.allowedQualities ?? ''}
                      onChange={(e) =>
                        setPlanEdits((prev) => ({
                          ...prev,
                          [plan.tier]: { ...prev[plan.tier], allowedQualities: e.target.value }
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : activeTab === 'logs' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Search title, channel, IP, device..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1e1e1e] text-sm"
              />
            </div>
            <select
              value={logStatus}
              onChange={(e) => setLogStatus(e.target.value)}
              className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1e1e1e] text-sm"
            >
              <option value="all">All Statuses</option>
              <option value="authorized">Authorized</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 dark:bg-gray-900 text-gray-500 uppercase">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Video</th>
                  <th className="px-4 py-3">Plan / Quality</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Device / IP</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {logs.map((log) => (
                  <tr key={log._id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{log.user?.username || 'Unknown'}</div>
                      <div className="text-gray-400">{log.user?.email}</div>
                    </td>
                    <td className="px-4 py-3 max-w-[220px] truncate">{log.videoTitleSnapshot}</td>
                    <td className="px-4 py-3 capitalize">
                      {log.membershipTier} • {log.quality} ({formatFileSize(log.downloadedBytes || 0)})
                    </td>
                    <td className="px-4 py-3 capitalize font-semibold">{log.status}</td>
                    <td className="px-4 py-3 text-gray-500">
                      {log.deviceName} ({log.ipAddress})
                    </td>
                    <td className="px-4 py-3">
                      {['authorized', 'in_progress'].includes(log.status) && (
                        <button
                          type="button"
                          disabled={savingKey === `revoke-${log.session}`}
                          onClick={() => handleRevokeSession(log.session)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-500/10 text-red-600 hover:bg-red-500/20 font-semibold"
                        >
                          <Ban className="w-3 h-3" /> Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === 'payments' ? (
        <div className="rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-gray-50 dark:bg-gray-900 text-gray-500 uppercase">
              <tr>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Tier</th>
                <th className="px-4 py-3">Order ID</th>
                <th className="px-4 py-3">Payment ID</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
              {payments.map((tx) => (
                <tr key={tx._id}>
                  <td className="px-4 py-3">{tx.user?.email || 'User'}</td>
                  <td className="px-4 py-3 capitalize font-semibold">{tx.planTier}</td>
                  <td className="px-4 py-3 font-mono">{tx.razorpayOrderId}</td>
                  <td className="px-4 py-3 font-mono">{tx.razorpayPaymentId || '—'}</td>
                  <td className="px-4 py-3">₹{(tx.amountInPaise / 100).toFixed(0)}</td>
                  <td className="px-4 py-3 capitalize font-semibold">{tx.status}</td>
                  <td className="px-4 py-3 text-gray-500">{formatTimeAgo(tx.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleSavePolicy}
            className="p-5 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 space-y-4"
          >
            <h3 className="text-base font-bold">Global Quota & Security Policy</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-gray-500 mb-1">Platform Timezone</label>
                <input
                  type="text"
                  value={policyForm.platformTimezone}
                  onChange={(e) => setPolicyForm((p) => ({ ...p, platformTimezone: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                />
              </div>
              <div>
                <label className="block text-gray-500 mb-1">Duplicate Window (Hours)</label>
                <input
                  type="number"
                  value={policyForm.duplicateDownloadWindowHours}
                  onChange={(e) =>
                    setPolicyForm((p) => ({ ...p, duplicateDownloadWindowHours: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                />
              </div>
              <div>
                <label className="block text-gray-500 mb-1">Session Expiry (Minutes)</label>
                <input
                  type="number"
                  value={policyForm.downloadSessionExpiryMinutes}
                  onChange={(e) =>
                    setPolicyForm((p) => ({ ...p, downloadSessionExpiryMinutes: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900"
                />
              </div>
              <div className="space-y-2 pt-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={policyForm.downloadsGloballyEnabled}
                    onChange={(e) =>
                      setPolicyForm((p) => ({ ...p, downloadsGloballyEnabled: e.target.checked }))
                    }
                  />
                  <span>Downloads Globally Enabled</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={policyForm.deviceLimitEnforcement}
                    onChange={(e) =>
                      setPolicyForm((p) => ({ ...p, deviceLimitEnforcement: e.target.checked }))
                    }
                  />
                  <span>Enforce Device Limits</span>
                </label>
              </div>
            </div>
            <button
              type="submit"
              disabled={savingKey === 'policy'}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              {savingKey === 'policy' ? 'Saving...' : 'Save Download Policy'}
            </button>
          </form>

          <div className="p-5 rounded-xl bg-white dark:bg-[#1e1e1e] border border-gray-200 dark:border-gray-800 space-y-3">
            <h3 className="text-base font-bold flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-red-500" />
              <span>Suspicious Download Events</span>
            </h3>
            {(overview?.suspiciousActivity || []).length === 0 ? (
              <p className="text-xs text-gray-500">No suspicious download spikes detected.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
                {overview.suspiciousActivity.map((rec) => (
                  <div
                    key={rec._id}
                    className="p-3 rounded-lg bg-red-500/5 border border-red-500/20"
                  >
                    <div className="font-semibold text-red-600 dark:text-red-400">
                      {rec.user?.email || rec.targetId} — {rec.reason}
                    </div>
                    <div className="text-gray-400 mt-0.5">{formatTimeAgo(rec.createdAt)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminDownloadsPage;
