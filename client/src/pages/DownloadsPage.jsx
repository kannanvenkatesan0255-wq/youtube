/**
 * VidTube User Downloads Dashboard (/downloads)
 * Shows active subscription & quota counters, searchable/filterable download history,
 * retry/resume actions, cancel/remove actions, and Registered Devices management.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Download,
  Crown,
  Search,
  RefreshCw,
  Trash2,
  Play,
  Laptop,
  AlertCircle,
  Loader2,
  CheckCircle2,
  Clock
} from 'lucide-react';
import downloadService from '../services/downloadService';
import { formatFileSize, formatTimeAgo } from '../utils/formatters';

export const DownloadsPage = () => {
  const [activeTab, setActiveTab] = useState('history');
  const [quotaInfo, setQuotaInfo] = useState(null);
  const [historyData, setHistoryData] = useState({ items: [], total: 0, summary: {} });
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [tierFilter, setTierFilter] = useState('all');
  const [banner, setBanner] = useState(null);
  const [busyId, setBusyId] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [qRes, hRes, dRes] = await Promise.all([
        downloadService.getMyQuota(),
        downloadService.getHistory({
          search: search.trim() || undefined,
          status: statusFilter,
          tier: tierFilter,
          limit: 30
        }),
        downloadService.getDevices()
      ]);

      setQuotaInfo(qRes.data?.data || qRes.data);
      setHistoryData(hRes.data?.data || hRes.data);
      const dPayload = dRes.data?.data || dRes.data;
      setDevices(dPayload?.devices || []);
    } catch (err) {
      setBanner({
        type: 'error',
        message: err?.response?.data?.message || 'Failed to load Downloads dashboard.'
      });
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, tierFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRetry = async (item) => {
    const sid = item.session;
    setBusyId(item._id);
    setBanner(null);
    try {
      const res = await downloadService.retrySession(sid);
      const payload = res.data?.data || res.data;
      const fullUrl = downloadService.resolveStreamFullUrl(payload.downloadUrl);
      const anchor = document.createElement('a');
      anchor.href = fullUrl;
      anchor.download = payload.session?.fileName || 'video.mp4';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setBanner({ type: 'success', message: 'Download stream resumed.' });
      await loadAll();
    } catch (err) {
      setBanner({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to resume this download.'
      });
    } finally {
      setBusyId('');
    }
  };

  const handleHide = async (historyId) => {
    setBusyId(historyId);
    try {
      await downloadService.hideHistoryItem(historyId);
      setHistoryData((prev) => ({
        ...prev,
        items: prev.items.filter((i) => i._id !== historyId)
      }));
    } catch (err) {
      setBanner({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to remove entry.'
      });
    } finally {
      setBusyId('');
    }
  };

  const handleRevokeDevice = async (deviceId) => {
    setBusyId(deviceId);
    try {
      await downloadService.removeDevice(deviceId);
      setBanner({ type: 'success', message: 'Device revoked and active sessions cancelled.' });
      await loadAll();
    } catch (err) {
      setBanner({
        type: 'error',
        message: err?.response?.data?.message || 'Unable to remove device.'
      });
    } finally {
      setBusyId('');
    }
  };

  const quota = quotaInfo?.quota;
  const plan = quotaInfo?.plan;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-2.5">
            <Download className="w-6 h-6 text-blue-600" />
            <span>My Video Downloads</span>
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400 mt-1">
            Monitor your daily/monthly quota, resume interrupted downloads, and manage authorized devices.
          </p>
        </div>

        <Link
          to="/plans"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition self-start"
        >
          <Crown className="w-4 h-4" />
          <span>{plan ? `${plan.name} Plan • Upgrade` : 'View Subscription Plans'}</span>
        </Link>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs sm:text-sm flex items-center gap-2.5 ${
            banner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400'
          }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
          )}
          <span>{banner.message}</span>
        </div>
      )}

      {/* Quota KPI Summary Grid */}
      {quota && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 space-y-2">
            <span className="text-xs font-semibold text-neutral-500">Current Tier</span>
            <div className="flex items-center justify-between">
              <span className="text-xl font-bold capitalize text-[#0f0f0f] dark:text-[#f1f1f1]">
                {quota.planName}
              </span>
              <Crown className="w-5 h-5 text-amber-500" />
            </div>
            <p className="text-[11px] text-neutral-500">
              Max Quality: {quota.allowedQualities?.[quota.allowedQualities.length - 1]?.toUpperCase()}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 space-y-2">
            <div className="flex justify-between text-xs font-semibold text-neutral-500">
              <span>Daily Quota ({quota.timezone})</span>
              <span>{quota.dailyRemaining} left</span>
            </div>
            <div className="text-xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
              {quota.dailyUsed} / {quota.dailyLimit}
            </div>
            <div className="h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
              <div
                className="h-full bg-blue-600 rounded-full"
                style={{ width: `${Math.min(100, (quota.dailyUsed / Math.max(1, quota.dailyLimit)) * 100)}%` }}
              />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 space-y-2">
            <div className="flex justify-between text-xs font-semibold text-neutral-500">
              <span>Monthly Quota</span>
              <span>{quota.monthlyRemaining} left</span>
            </div>
            <div className="text-xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
              {quota.monthlyUsed} / {quota.monthlyLimit}
            </div>
            <div className="h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
              <div
                className="h-full bg-emerald-600 rounded-full"
                style={{ width: `${Math.min(100, (quota.monthlyUsed / Math.max(1, quota.monthlyLimit)) * 100)}%` }}
              />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 space-y-2">
            <span className="text-xs font-semibold text-neutral-500">Completed Volume</span>
            <div className="text-xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
              {historyData?.summary?.completedDownloads || 0} videos
            </div>
            <p className="text-[11px] text-neutral-500">
              Total transferred: {formatFileSize(historyData?.summary?.totalDownloadedBytes || 0)}
            </p>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-neutral-200 dark:border-neutral-800">
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition ${
            activeTab === 'history'
              ? 'border-blue-600 text-blue-600 dark:text-blue-400'
              : 'border-transparent text-neutral-500 hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1]'
          }`}
        >
          Download History ({historyData?.total || 0})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('devices')}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition ${
            activeTab === 'devices'
              ? 'border-blue-600 text-blue-600 dark:text-blue-400'
              : 'border-transparent text-neutral-500 hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1]'
          }`}
        >
          Registered Devices ({devices.filter((d) => d.isActive).length}/{plan?.maxDevices || 1})
        </button>
      </div>

      {activeTab === 'history' ? (
        <div className="space-y-4">
          {/* Search & Filters */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search downloaded videos or channels..."
                className="w-full pl-9 pr-4 py-2 rounded-xl text-sm bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 text-[#0f0f0f] dark:text-[#f1f1f1] focus:outline-none focus:border-blue-600"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 text-[#0f0f0f] dark:text-[#f1f1f1]"
            >
              <option value="all">All Statuses</option>
              <option value="completed">Completed</option>
              <option value="authorized">Authorized</option>
              <option value="in_progress">In Progress</option>
              <option value="interrupted">Interrupted</option>
              <option value="failed">Failed</option>
              <option value="expired">Expired</option>
            </select>

            <select
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value)}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 text-[#0f0f0f] dark:text-[#f1f1f1]"
            >
              <option value="all">All Plans</option>
              <option value="free">Free</option>
              <option value="bronze">Bronze</option>
              <option value="silver">Silver</option>
              <option value="gold">Gold</option>
            </select>
          </div>

          {/* List */}
          {loading ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            </div>
          ) : historyData.items?.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 text-center space-y-2">
              <Download className="w-10 h-10 text-neutral-400 mx-auto" />
              <p className="text-sm font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                No download records match your filter.
              </p>
              <p className="text-xs text-neutral-500">
                Open any public video and click Download to get started.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {historyData.items.map((item) => {
                const canRetry = ['authorized', 'interrupted', 'failed', 'expired'].includes(item.status);
                const videoId = item.video?._id || item.video;

                return (
                  <div
                    key={item._id}
                    className="p-4 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-3.5">
                      <img
                        src={
                          item.videoThumbnailSnapshot ||
                          'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=320&q=60'
                        }
                        alt={item.videoTitleSnapshot}
                        className="w-28 h-16 object-cover rounded-xl bg-neutral-800 flex-shrink-0"
                      />
                      <div className="space-y-1">
                        <h3 className="text-sm font-bold text-[#0f0f0f] dark:text-[#f1f1f1] line-clamp-1">
                          {item.videoTitleSnapshot}
                        </h3>
                        <p className="text-xs text-neutral-500">
                          {item.channelNameSnapshot || 'Creator'} • {item.quality?.toUpperCase()} ({item.format?.toUpperCase()}) •{' '}
                          {formatFileSize(item.downloadedBytes || item.fileSizeBytes || 0)}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span
                            className={`px-2 py-0.5 rounded-full font-semibold capitalize ${
                              item.status === 'completed'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : ['failed', 'expired', 'cancelled'].includes(item.status)
                                  ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                                  : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                            }`}
                          >
                            {item.status}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 capitalize">
                            {item.membershipTier} plan
                          </span>
                          <span className="text-neutral-400 flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {formatTimeAgo(item.downloadedAt)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-center">
                      {videoId && (
                        <Link
                          to={`/watch/${videoId}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-[#0f0f0f] dark:text-[#f1f1f1]"
                        >
                          <Play className="w-3.5 h-3.5" /> Watch
                        </Link>
                      )}
                      {canRetry && (
                        <button
                          type="button"
                          disabled={busyId === item._id}
                          onClick={() => handleRetry(item)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white"
                        >
                          <RefreshCw className="w-3.5 h-3.5" /> Retry
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === item._id}
                        onClick={() => handleHide(item._id)}
                        title="Remove from list"
                        className="p-2 rounded-full text-neutral-400 hover:text-red-500 hover:bg-red-500/10 transition"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {devices.length === 0 ? (
            <div className="p-8 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 text-center text-sm text-neutral-500">
              No devices registered yet. Initiating a download registers this browser/device automatically.
            </div>
          ) : (
            devices.map((dev) => (
              <div
                key={dev._id}
                className="p-4 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                    <Laptop className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                        {dev.deviceName}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          dev.isActive
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                        }`}
                      >
                        {dev.isActive ? 'ACTIVE' : 'REVOKED'}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500">
                      {dev.browser} • {dev.os} • Last active {formatTimeAgo(dev.lastActiveAt)}
                    </p>
                  </div>
                </div>
                {dev.isActive && (
                  <button
                    type="button"
                    disabled={busyId === dev._id}
                    onClick={() => handleRevokeDevice(dev._id)}
                    className="px-3 py-1.5 rounded-full text-xs font-semibold border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-500/10 transition"
                  >
                    Revoke Device
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

export default DownloadsPage;
