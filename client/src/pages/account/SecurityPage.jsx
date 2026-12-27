/**
 * VidTube Account Security, Smart Theme & Sessions Dashboard
 * Displays login history, trusted devices, active sessions, security activity, and IST theme control
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  Monitor,
  Smartphone,
  Tablet,
  Globe,
  Sun,
  Moon,
  Clock,
  KeyRound,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  LogOut,
  ChevronLeft,
  ChevronRight,
  RefreshCw
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../hooks/useAuth';
import securityService from '../../services/securityService';
import Button from '../../components/common/Button';

const DeviceIcon = ({ type }) => {
  if (type === 'Mobile') return <Smartphone className="w-5 h-5" />;
  if (type === 'Tablet') return <Tablet className="w-5 h-5" />;
  return <Monitor className="w-5 h-5" />;
};

const formatDateTime = (iso) => {
  if (!iso) return 'N/A';
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return String(iso);
  }
};

const STATUS_BADGE = {
  success: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  otp_verified: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  otp_required: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  failed: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
  otp_failed: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
  blocked: 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300'
};

export const SecurityPage = () => {
  const { theme, themeMode, setManualTheme, enableAutoTheme } = useTheme();
  const { checkSession } = useAuth();

  const [overview, setOverview] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [trustedDevices, setTrustedDevices] = useState([]);
  const [history, setHistory] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [historyFilter, setHistoryFilter] = useState('all');
  const [activeTab, setActiveTab] = useState('sessions');
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState('');
  const [banner, setBanner] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);

  const loadAll = useCallback(async (pageNum = 1, filterStatus = historyFilter) => {
    setLoading(true);
    try {
      const [ovRes, sessRes, devRes, histRes] = await Promise.all([
        securityService.getOverview(),
        securityService.getSessions(),
        securityService.getTrustedDevices(),
        securityService.getLoginHistory({ page: pageNum, limit: 10, status: filterStatus })
      ]);
      setOverview(ovRes.data);
      setSessions(sessRes.data?.sessions || []);
      setTrustedDevices(devRes.data?.devices || []);
      setHistory(histRes.data?.items || []);
      setPagination(histRes.data?.pagination || { page: pageNum, totalPages: 1, total: 0 });
    } catch (err) {
      setBanner({ type: 'error', text: err.message || 'Failed to load security overview.' });
    } finally {
      setLoading(false);
    }
  }, [historyFilter]);

  useEffect(() => {
    loadAll(1, historyFilter);
  }, [loadAll, historyFilter]);

  const handleThemeSwitch = async (mode, pref = null) => {
    setBanner(null);
    setActionBusy('theme');
    try {
      if (mode === 'auto') {
        const res = await enableAutoTheme();
        setBanner({
          type: 'success',
          text: `Automatic IST mode enabled (next login will apply ${res?.istPreviewTheme || 'IST'} theme based on Asia/Kolkata clock).`
        });
      } else {
        await setManualTheme(pref);
        setBanner({
          type: 'success',
          text: `Manual ${pref} theme saved. Your preference will not be overwritten at login.`
        });
      }
      await loadAll(pagination.page, historyFilter);
    } catch (err) {
      setBanner({ type: 'error', text: err.message || 'Unable to update theme settings.' });
    } finally {
      setActionBusy('');
    }
  };

  const executeConfirmAction = async () => {
    if (!confirmAction) return;
    setActionBusy(confirmAction.key);
    setBanner(null);
    try {
      if (confirmAction.type === 'revoke_session') {
        const res = await securityService.revokeSession(confirmAction.id);
        setBanner({ type: 'success', text: res.message || 'Session revoked.' });
        if (confirmAction.isCurrent) {
          await checkSession();
        }
      } else if (confirmAction.type === 'revoke_other_sessions') {
        const res = await securityService.revokeOtherSessions();
        setBanner({ type: 'success', text: res.message || 'Signed out from all other devices.' });
      } else if (confirmAction.type === 'revoke_device') {
        const res = await securityService.revokeTrustedDevice(confirmAction.id);
        setBanner({ type: 'success', text: res.message || 'Trusted device revoked.' });
      } else if (confirmAction.type === 'revoke_all_devices') {
        const res = await securityService.revokeAllTrustedDevices();
        setBanner({ type: 'success', text: res.message || 'All trusted devices revoked.' });
      }
      await loadAll(pagination.page, historyFilter);
    } catch (err) {
      setBanner({ type: 'error', text: err.message || 'Action failed.' });
    } finally {
      setConfirmAction(null);
      setActionBusy('');
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 pb-20 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-3xl p-6 shadow-sm">
        <div className="flex items-start gap-4">
          <div className="p-3 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
            <ShieldCheck className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
              Account Security &amp; Smart Theme
            </h1>
            <p className="text-xs sm:text-sm text-[#606060] dark:text-[#aaaaaa] mt-1">
              Manage active sessions, trusted devices, OTP alerts, and automatic IST theme rules
            </p>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => loadAll(pagination.page, historyFilter)}
          disabled={loading}
          className="inline-flex items-center gap-2 self-start sm:self-center"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </Button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-2xl border flex items-start gap-2.5 text-xs sm:text-sm ${
            banner.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {banner.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirmAction && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs sm:text-sm text-amber-900 dark:text-amber-200">
            <span className="font-semibold">{confirmAction.title}: </span>
            <span>{confirmAction.description}</span>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfirmAction(null)}
              disabled={Boolean(actionBusy)}
            >
              Cancel
            </Button>
            <Button
              variant="accent"
              size="sm"
              onClick={executeConfirmAction}
              isLoading={actionBusy === confirmAction.key}
            >
              Confirm
            </Button>
          </div>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-4">
          <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">Active Sessions</div>
          <div className="text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1] mt-1">
            {overview?.metrics?.activeSessionsCount ?? sessions.length}
          </div>
        </div>
        <div className="bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-4">
          <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">Trusted Devices</div>
          <div className="text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1] mt-1">
            {overview?.metrics?.trustedDevicesCount ?? 0}
          </div>
        </div>
        <div className="bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-4">
          <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">Failed Attempts (30d)</div>
          <div className="text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1] mt-1">
            {overview?.metrics?.failedLogins30d ?? 0}
          </div>
        </div>
        <div className="bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-4">
          <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">OTP Checks (30d)</div>
          <div className="text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1] mt-1">
            {overview?.metrics?.otpChallenges30d ?? 0}
          </div>
        </div>
      </div>

      {/* Smart Login Theme Control */}
      <div className="bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <h2 className="text-base sm:text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                Smart IST Login Theme ({themeMode === 'auto' ? 'Automatic IST' : 'Manual Override'})
              </h2>
            </div>
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1">
              In Automatic mode (Asia/Kolkata): 05:00 AM–11:59 AM IST switches to Light Mode; 12:00 PM–04:59 AM IST switches to Dark Mode at login. Manual choices persist across all devices.
            </p>
            {overview?.theme?.lastAutomaticThemeUpdate && (
              <p className="text-[11px] text-neutral-500 mt-1">
                Last auto IST update: {formatDateTime(overview.theme.lastAutomaticThemeUpdate)}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={actionBusy === 'theme'}
              onClick={() => handleThemeSwitch('auto')}
              className={`px-3.5 py-2 rounded-full text-xs font-semibold border transition ${
                themeMode === 'auto'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'border-neutral-300 dark:border-neutral-700 text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              Auto (IST)
            </button>
            <button
              type="button"
              disabled={actionBusy === 'theme'}
              onClick={() => handleThemeSwitch('manual', 'light')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold border transition ${
                themeMode === 'manual' && theme === 'light'
                  ? 'bg-[#0f0f0f] text-white border-[#0f0f0f] dark:bg-white dark:text-[#0f0f0f]'
                  : 'border-neutral-300 dark:border-neutral-700 text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              <span>Light</span>
            </button>
            <button
              type="button"
              disabled={actionBusy === 'theme'}
              onClick={() => handleThemeSwitch('manual', 'dark')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold border transition ${
                themeMode === 'manual' && theme === 'dark'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'border-neutral-300 dark:border-neutral-700 text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              <span>Dark</span>
            </button>
          </div>
        </div>

        {/* OTP Contact Methods Summary */}
        {overview?.verificationContacts && (
          <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center gap-4 text-xs text-[#606060] dark:text-[#aaaaaa]">
            <span>
              <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">Primary OTP Email:</strong>{' '}
              {overview.verificationContacts.email}
            </span>
            <span>
              <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">SMS OTP:</strong>{' '}
              {overview.verificationContacts.isPhoneVerified
                ? overview.verificationContacts.phoneNumberMasked
                : 'No verified phone configured'}{' '}
              {!overview.verificationContacts.smsProvider?.isConfigured &&
                '(SMS provider requires TWILIO_* server configuration)'}
            </span>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-2">
        {[
          { id: 'sessions', label: `Active Sessions (${sessions.length})` },
          { id: 'devices', label: `Trusted Devices (${trustedDevices.length})` },
          { id: 'history', label: `Login History & Security Activity (${pagination.total})` }
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition ${
              activeTab === tab.id
                ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                : 'text-[#606060] dark:text-[#aaaaaa] hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Active Sessions */}
      {activeTab === 'sessions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
              Revoking any session immediately invalidates its access and refresh tokens.
            </p>
            {sessions.length > 1 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  setConfirmAction({
                    key: 'revoke-others',
                    type: 'revoke_other_sessions',
                    title: 'Sign out other devices',
                    description:
                      'All active VidTube sessions except your current browser session will be signed out immediately.'
                  })
                }
                className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400"
              >
                <LogOut className="w-4 h-4" />
                <span>Log out all other devices</span>
              </Button>
            )}
          </div>

          <div className="space-y-3">
            {sessions.map((s) => (
              <div
                key={s.sessionId}
                className="bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3">
                  <div className="p-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-[#0f0f0f] dark:text-[#f1f1f1]">
                    <DeviceIcon type={s.deviceType} />
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-[#0f0f0f] dark:text-[#f1f1f1]">
                        {s.deviceName || `${s.browserName} on ${s.os}`}
                      </span>
                      {s.isCurrent && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          Current session
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 uppercase">
                        {s.authMethod}
                      </span>
                    </div>
                    <div className="text-xs text-[#606060] dark:text-[#aaaaaa] flex flex-wrap gap-x-3 gap-y-1">
                      <span>
                        {s.browserName} {s.browserVersion} • {s.os} ({s.deviceType})
                      </span>
                      <span>IP: {s.ipAddress}</span>
                      <span>
                        Approx. location:{' '}
                        {[s.location?.city, s.location?.state, s.location?.country]
                          .filter((v) => v && v !== 'Unknown')
                          .join(', ') || 'Unavailable'}
                      </span>
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      Last active: {formatDateTime(s.lastActiveAt)}
                    </div>
                  </div>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setConfirmAction({
                      key: `sess-${s.sessionId}`,
                      type: 'revoke_session',
                      id: s.sessionId,
                      isCurrent: s.isCurrent,
                      title: s.isCurrent ? 'Sign out current session' : 'Revoke session',
                      description: `End session on ${s.deviceName || s.browserName}?`
                    })
                  }
                  className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400 self-start sm:self-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{s.isCurrent ? 'Sign out' : 'Revoke'}</span>
                </Button>
              </div>
            ))}
            {sessions.length === 0 && (
              <div className="text-center py-8 text-sm text-[#606060] dark:text-[#aaaaaa]">
                No tracked active sessions found.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Trusted Devices */}
      {activeTab === 'devices' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
              Trusted devices skip OTP verification until trust expires (30 days) or is revoked.
            </p>
            {trustedDevices.some((d) => !d.isRevoked && !d.isExpired) && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  setConfirmAction({
                    key: 'revoke-all-devices',
                    type: 'revoke_all_devices',
                    title: 'Revoke all trusted devices',
                    description:
                      'Your next sign-in on every browser/device will require OTP verification.'
                  })
                }
                className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400"
              >
                <KeyRound className="w-4 h-4" />
                <span>Revoke all trusted devices</span>
              </Button>
            )}
          </div>

          <div className="space-y-3">
            {trustedDevices.map((d) => (
              <div
                key={d._id}
                className="bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3">
                  <div className="p-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-[#0f0f0f] dark:text-[#f1f1f1]">
                    <DeviceIcon type={d.deviceType} />
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-[#0f0f0f] dark:text-[#f1f1f1]">
                        {d.deviceName}
                      </span>
                      {d.isCurrent && !d.isRevoked && !d.isExpired && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          Current device
                        </span>
                      )}
                      {d.isRevoked && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300">
                          Revoked
                        </span>
                      )}
                      {!d.isRevoked && d.isExpired && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          Expired
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                      {d.browserName} {d.browserVersion} • {d.os} •{' '}
                      {[d.location?.city, d.location?.state, d.location?.country]
                        .filter((v) => v && v !== 'Unknown')
                        .join(', ') || 'Approx. location unavailable'}
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      Last active: {formatDateTime(d.lastActiveAt)} • Expires:{' '}
                      {formatDateTime(d.expiresAt)}
                    </div>
                  </div>
                </div>

                {!d.isRevoked && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setConfirmAction({
                        key: `dev-${d._id}`,
                        type: 'revoke_device',
                        id: d._id,
                        title: 'Revoke trusted device',
                        description: `Require OTP next time ${d.deviceName} signs in?`
                      })
                    }
                    className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400 self-start sm:self-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Revoke</span>
                  </Button>
                )}
              </div>
            ))}
            {trustedDevices.length === 0 && (
              <div className="text-center py-8 text-sm text-[#606060] dark:text-[#aaaaaa]">
                No trusted devices registered yet.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Login History & Security Activity */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {[
                { id: 'all', label: 'All Activity' },
                { id: 'security_events', label: 'Security Alerts & OTP' },
                { id: 'success', label: 'Successful' },
                { id: 'failed', label: 'Failed' }
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setHistoryFilter(f.id);
                    loadAll(1, f.id);
                  }}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                    historyFilter === f.id
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-neutral-300 dark:border-neutral-700 text-[#606060] dark:text-[#aaaaaa]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-neutral-500 flex items-center gap-1">
              <Globe className="w-3.5 h-3.5" />
              Locations are approximate IP estimates (not GPS)
            </span>
          </div>

          <div className="space-y-2.5">
            {history.map((item) => (
              <div
                key={item._id}
                className="bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase ${
                        STATUS_BADGE[item.status] || 'bg-neutral-200 text-neutral-700'
                      }`}
                    >
                      {item.status.replace('_', ' ')}
                    </span>
                    <span className="text-sm font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                      {item.browserName} {item.browserVersion} on {item.os} ({item.deviceType})
                    </span>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 uppercase">
                      {item.authMethod}
                    </span>
                  </div>

                  <div className="text-xs text-[#606060] dark:text-[#aaaaaa] flex flex-wrap gap-x-3 gap-y-1">
                    <span>IP: {item.ipAddress}</span>
                    <span>
                      Approx. Location:{' '}
                      {[item.location?.city, item.location?.state, item.location?.country]
                        .filter((v) => v && v !== 'Unknown')
                        .join(', ') || 'Unavailable'}
                    </span>
                    <span>OTP: {item.otpStatus}</span>
                    <span>Trust: {item.deviceTrustStatus}</span>
                  </div>

                  {(item.failureReason || item.riskSignals?.length > 0) && (
                    <div className="text-[11px] text-amber-700 dark:text-amber-300">
                      {item.failureReason ? `Reason: ${item.failureReason}` : ''}
                      {item.failureReason && item.riskSignals?.length > 0 ? ' • ' : ''}
                      {item.riskSignals?.length > 0
                        ? `Signals: ${item.riskSignals.join(', ')}`
                        : ''}
                    </div>
                  )}
                </div>

                <div className="text-xs text-neutral-500 whitespace-nowrap">
                  {formatDateTime(item.loginAt)}
                </div>
              </div>
            ))}
            {history.length === 0 && (
              <div className="text-center py-8 text-sm text-[#606060] dark:text-[#aaaaaa]">
                No login activity records match this filter.
              </div>
            )}
          </div>

          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs">
              <span className="text-[#606060] dark:text-[#aaaaaa]">
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} events)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={pagination.page <= 1}
                  onClick={() => loadAll(pagination.page - 1, historyFilter)}
                >
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => loadAll(pagination.page + 1, historyFilter)}
                >
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default SecurityPage;
