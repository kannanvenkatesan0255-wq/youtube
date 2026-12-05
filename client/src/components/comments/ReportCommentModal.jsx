/**
 * Comment & Reply Reporting Dialog
 * Predefined community safety reasons, optional details, and duplicate-report safe handling
 */
import React, { useState } from 'react';
import { Flag, X, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import adminService from '../../services/adminService';

const REPORT_REASONS = [
  { value: 'spam', label: 'Spam', desc: 'Unwanted commercial content, scams, or repetitive posting' },
  { value: 'harassment', label: 'Harassment', desc: 'Targeted bullying, insults, or unwanted harassment' },
  { value: 'offensive', label: 'Offensive content', desc: 'Profanity, vulgarity, or inappropriate remarks' },
  { value: 'hate', label: 'Hate or abusive language', desc: 'Slurs, discrimination, or abusive hostility' },
  { value: 'threatening', label: 'Threatening content', desc: 'Violent threats, intimidation, or harm' },
  { value: 'misleading_links', label: 'Misleading or harmful links', desc: 'Phishing, malware, or obfuscated dangerous URLs' },
  { value: 'other', label: 'Other', desc: 'Other community guidelines violation' }
];

export const ReportCommentModal = ({ isOpen, onClose, commentId, commentPreview = '' }) => {
  const [reason, setReason] = useState('spam');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [isDuplicate, setIsDuplicate] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');

    try {
      await adminService.submitReport({
        contentType: 'Comment',
        contentId: commentId,
        reason,
        description: description.trim()
      });
      setSubmitted(true);
    } catch (err) {
      const status = err.response?.status;
      const msg = err.response?.data?.message || err.message || 'Failed to submit report.';
      if (status === 409) {
        setIsDuplicate(true);
        setError('You have already submitted a pending report for this comment.');
      } else {
        setError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleAppendDetails = async () => {
    if (!description.trim()) return;
    setSubmitting(true);
    setError('');
    try {
      await adminService.appendReportDetails(commentId, description.trim());
      setSubmitted(true);
      setIsDuplicate(false);
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Could not update existing report.');
    } finally {
      setSubmitting(false);
    }
  };

  const resetAndClose = () => {
    setSubmitted(false);
    setIsDuplicate(false);
    setError('');
    setDescription('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-dialog-title"
    >
      <div className="bg-white dark:bg-[#212121] rounded-2xl w-full max-w-md border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
          <div className="flex items-center gap-2">
            <Flag className="w-4 h-4 text-red-500" />
            <h3 id="report-dialog-title" className="text-sm font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
              Report comment
            </h3>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close report dialog"
            className="p-1.5 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
          >
            <X className="w-4 h-4 text-neutral-500" />
          </button>
        </div>

        {submitted ? (
          <div className="p-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h4 className="text-base font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
              Report submitted
            </h4>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Thank you for helping keep VidTube safe. Our moderation team will review this comment and record a decision.
            </p>
            <button
              type="button"
              onClick={resetAndClose}
              className="mt-2 px-5 py-2 rounded-full bg-[#0f0f0f] dark:bg-[#f1f1f1] text-white dark:text-[#0f0f0f] text-xs font-semibold hover:opacity-90 transition"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {commentPreview && (
              <div className="p-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 italic line-clamp-2">
                "{commentPreview}"
              </div>
            )}

            {error && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-600 dark:text-red-400 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
                {isDuplicate && description.trim() && (
                  <button
                    type="button"
                    onClick={handleAppendDetails}
                    disabled={submitting}
                    className="underline font-semibold hover:opacity-80"
                  >
                    Append your additional explanation to existing report
                  </button>
                )}
              </div>
            )}

            <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-2">
                Why are you reporting this comment?
              </p>
              {REPORT_REASONS.map((r) => (
                <label
                  key={r.value}
                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${
                    reason === r.value
                      ? 'border-red-500 bg-red-50/40 dark:bg-red-950/20'
                      : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                  }`}
                >
                  <input
                    type="radio"
                    name="reportReason"
                    value={r.value}
                    checked={reason === r.value}
                    onChange={(e) => setReason(e.target.value)}
                    className="mt-0.5 accent-red-600"
                  />
                  <div>
                    <div className="text-xs font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                      {r.label}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {r.desc}
                    </div>
                  </div>
                </label>
              ))}
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Additional details (optional)
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Provide extra context for our moderation team..."
                className="w-full px-3 py-2 text-xs rounded-xl bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-[#0f0f0f] dark:text-[#f1f1f1] focus:outline-none focus:border-blue-500 resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={resetAndClose}
                className="px-4 py-2 rounded-full text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-semibold bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 transition"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Submit Report
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default ReportCommentModal;
