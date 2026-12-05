/**
 * Video Download Modal
 * Shows subscription plan, daily/monthly quota, resolution selector,
 * duplicate download exemption feedback, real stream download initiation, and upgrade prompt.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Download,
  X,
  CheckCircle2,
  AlertTriangle,
  Crown,
  Loader2,
  RefreshCw,
  HardDrive
} from 'lucide-react';
import downloadService from '../../services/downloadService';
import { formatFileSize } from '../../utils/formatters';

export const DownloadModal = ({ isOpen, onClose, video }) => {
  const [loading, setLoading] = useState(true);
  const [eligibility, setEligibility] = useState(null);
  const [selectedQuality, setSelectedQuality] = useState('');
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const fetchEligibility = useCallback(
    async (qualityOverride) => {
      if (!video?._id) return;
      setLoading(true);
      setErrorMsg('');
      try {
        const res = await downloadService.checkEligibility(video._id, qualityOverride);
        const data = res.data?.data || res.data;
        setEligibility(data);
        if (!qualityOverride && data?.selectedQuality) {
          setSelectedQuality(data.selectedQuality);
        }
      } catch (err) {
        setErrorMsg(
          err?.response?.data?.message || 'Unable to verify download eligibility right now.'
        );
      } finally {
        setLoading(false);
      }
    },
    [video?._id]
  );

  useEffect(() => {
    if (isOpen) {
      setSuccessMsg('');
      setDownloadProgress(null);
      fetchEligibility();
    }
  }, [isOpen, fetchEligibility]);

  if (!isOpen || !video) return null;

  const handleQualityChange = async (q) => {
    setSelectedQuality(q);
    await fetchEligibility(q);
  };

  const handleStartDownload = async () => {
    setIsDownloading(true);
    setErrorMsg('');
    setSuccessMsg('');
    setDownloadProgress({ status: 'authorizing', percent: 15 });

    const idempotencyKey = `dl-${video._id}-${selectedQuality || 'auto'}-${Math.floor(Date.now() / 5000)}`;

    try {
      const authRes = await downloadService.authorizeDownload({
        videoId: video._id,
        quality: selectedQuality || undefined,
        idempotencyKey
      });

      const payload = authRes.data?.data || authRes.data;
      const fullStreamUrl = downloadService.resolveStreamFullUrl(payload.downloadUrl);
      const session = payload.session;

      setDownloadProgress({ status: 'streaming', percent: 45 });

      // Attempt streamed fetch to surface accurate byte progress & save locally cleanly
      const response = await fetch(fullStreamUrl, {
        credentials: 'include'
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        await downloadService
          .updateSessionState(session._id, {
            status: 'failed',
            reason: `HTTP ${response.status}: ${errText.slice(0, 120)}`
          })
          .catch(() => {});
        throw new Error(`Download stream returned HTTP ${response.status}. Quota rolled back.`);
      }

      const contentLength = parseInt(response.headers.get('content-length') || '0', 10);
      const reader = response.body?.getReader ? response.body.getReader() : null;

      if (reader) {
        const chunks = [];
        let received = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.length;
          const pct = contentLength > 0 ? Math.min(98, Math.round((received / contentLength) * 100)) : 75;
          setDownloadProgress({ status: 'streaming', percent: pct, received });
        }

        const blob = new Blob(chunks, { type: response.headers.get('content-type') || 'video/mp4' });
        const blobUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = blobUrl;
        anchor.download = session.fileName || `${video.title || 'video'}.mp4`;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(blobUrl);

        await downloadService
          .updateSessionState(session._id, {
            status: 'completed',
            downloadedBytes: received,
            fileSizeBytes: contentLength || received
          })
          .catch(() => {});
      } else {
        // Fallback native download anchor
        const anchor = document.createElement('a');
        anchor.href = fullStreamUrl;
        anchor.download = session.fileName || 'video.mp4';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      }

      setDownloadProgress({ status: 'completed', percent: 100 });
      setSuccessMsg(
        payload.duplicateExempt
          ? 'Download started (duplicate exemption — no extra quota charged).'
          : 'Download completed cleanly!'
      );
      await fetchEligibility(selectedQuality);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.message || err.message || 'Download failed. Please try again.'
      );
      setDownloadProgress(null);
    } finally {
      setIsDownloading(false);
    }
  };

  const quota = eligibility?.quota;
  const planName = quota?.planName || eligibility?.membership?.tier || 'Free';
  const allowedQualities = eligibility?.allowedQualities || quota?.allowedQualities || ['360p', '480p'];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                Download Video
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 line-clamp-1">
                {video.title}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {loading ? (
            <div className="py-8 flex flex-col items-center justify-center gap-2 text-neutral-500">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
              <span className="text-xs font-medium">Checking subscription & download quota...</span>
            </div>
          ) : (
            <>
              {/* Active Plan & Quota Banner */}
              {quota && (
                <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Crown className="w-4 h-4 text-amber-500" />
                      <span className="text-xs font-bold uppercase tracking-wide text-[#0f0f0f] dark:text-[#f1f1f1]">
                        {planName} Plan
                      </span>
                    </div>
                    <Link
                      to="/plans"
                      onClick={onClose}
                      className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Manage Plan
                    </Link>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="flex justify-between text-neutral-600 dark:text-neutral-400 mb-1">
                        <span>Daily Quota</span>
                        <span className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                          {quota.dailyUsed}/{quota.dailyLimit}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                        <div
                          className="h-full bg-blue-600 rounded-full transition-all"
                          style={{
                            width: `${Math.min(100, (quota.dailyUsed / Math.max(1, quota.dailyLimit)) * 100)}%`
                          }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-neutral-600 dark:text-neutral-400 mb-1">
                        <span>Monthly Quota</span>
                        <span className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                          {quota.monthlyUsed}/{quota.monthlyLimit}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 rounded-full transition-all"
                          style={{
                            width: `${Math.min(100, (quota.monthlyUsed / Math.max(1, quota.monthlyLimit)) * 100)}%`
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Expired fallback notice */}
              {eligibility?.wasExpired && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
                  Your previous <strong>{eligibility.previousPaidTier}</strong> subscription expired and reverted to Free (1 download/day).
                </div>
              )}

              {/* Duplicate exemption notice */}
              {eligibility?.duplicateExempt && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 flex-shrink-0" />
                  <span>{eligibility.message}</span>
                </div>
              )}

              {/* Quality & Metadata */}
              {eligibility?.eligible && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400">
                    Select Video Quality ({eligibility.format?.toUpperCase() || 'MP4'})
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {allowedQualities.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => handleQualityChange(q)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                          selectedQuality === q
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-neutral-100 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-[#0f0f0f] dark:text-[#f1f1f1] hover:border-blue-500'
                        }`}
                      >
                        {q.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  {video.fileSize > 0 && (
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5 pt-1">
                      <HardDrive className="w-3.5 h-3.5" />
                      <span>Estimated size: {formatFileSize(video.fileSize)}</span>
                    </p>
                  )}
                </div>
              )}

              {/* Ineligibility Warning + Upgrade Prompt */}
              {eligibility && !eligibility.eligible && (
                <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <span>{eligibility.message}</span>
                  </div>
                  {['DAILY_QUOTA_EXCEEDED', 'MONTHLY_QUOTA_EXCEEDED', 'QUALITY_NOT_ALLOWED'].includes(
                    eligibility.code
                  ) && (
                    <Link
                      to="/plans"
                      onClick={onClose}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold transition"
                    >
                      <Crown className="w-3.5 h-3.5" />
                      <span>Upgrade Plan</span>
                    </Link>
                  )}
                </div>
              )}

              {/* Download Progress Bar */}
              {downloadProgress && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs text-neutral-600 dark:text-neutral-300 font-medium">
                    <span className="capitalize">{downloadProgress.status}...</span>
                    <span>{downloadProgress.percent}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                    <div
                      className="h-full bg-blue-600 rounded-full transition-all duration-300"
                      style={{ width: `${downloadProgress.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
                  {errorMsg}
                </div>
              )}

              {successMsg && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span>{successMsg}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-neutral-50 dark:bg-neutral-900 border-t border-neutral-200 dark:border-neutral-800">
          <Link
            to="/downloads"
            onClick={onClose}
            className="text-xs font-semibold text-neutral-600 dark:text-neutral-400 hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1]"
          >
            View My Downloads
          </Link>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full text-xs font-semibold bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 text-[#0f0f0f] dark:text-[#f1f1f1] transition"
            >
              Close
            </button>
            <button
              type="button"
              disabled={loading || isDownloading || !eligibility?.eligible}
              onClick={handleStartDownload}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white transition"
            >
              {isDownloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{isDownloading ? 'Downloading...' : 'Download Now'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DownloadModal;
