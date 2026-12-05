/**
 * VidTube Admin Comments Moderation & Automated Safety Center
 * Upgraded with Flag/Report filters, Full Context Inspector, Edit/Moderation History,
 * User Warnings, Temporary Comment Restrictions, and Automated Safety Logs.
 */
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  ChevronLeft,
  ChevronRight,
  X,
  ExternalLink,
  Eye,
  ShieldAlert,
  Flag,
  History,
  MessageSquare
} from 'lucide-react';
import adminService from '../../services/adminService';
import Spinner from '../../components/common/Spinner';
import { formatExactDateTime } from '../../utils/formatters';

export const AdminCommentsPage = () => {
  const [activeTab, setActiveTab] = useState('comments'); // 'comments' | 'safety_logs'
  const [comments, setComments] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [hasReportsOnly, setHasReportsOnly] = useState(false);
  const [isReplyFilter, setIsReplyFilter] = useState('');

  // Safety logs state
  const [safetyRecords, setSafetyRecords] = useState([]);
  const [safetyPagination, setSafetyPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [loadingSafety, setLoadingSafety] = useState(false);

  // Moderation Modal
  const [modalComment, setModalComment] = useState(null);
  const [modAction, setModAction] = useState('removed');
  const [modReason, setModReason] = useState('');
  const [internalNotes, setInternalNotes] = useState('');
  const [restrictHours, setRestrictHours] = useState(0);
  const [actionLoading, setActionLoading] = useState(false);

  // Context Inspector Drawer
  const [detailData, setDetailData] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const fetchComments = async (page = 1) => {
    setLoading(true);
    setError('');
    try {
      const res = await adminService.getComments({
        page,
        limit: 15,
        q: search.trim() || undefined,
        moderationStatus: statusFilter || undefined,
        hasReports: hasReportsOnly ? 'true' : undefined,
        isReply: isReplyFilter || undefined
      });
      setComments(res?.data?.comments || []);
      setPagination(res?.data?.pagination || { page: 1, totalPages: 1, total: 0 });
    } catch (err) {
      console.error('Failed to fetch comments', err);
      setError('Failed to fetch comments directory.');
    } finally {
      setLoading(false);
    }
  };

  const fetchSafetyLogs = async (page = 1) => {
    setLoadingSafety(true);
    try {
      const res = await adminService.getModerationRecords({ page, limit: 20 });
      setSafetyRecords(res?.data?.records || []);
      setSafetyPagination(res?.data?.pagination || { page: 1, totalPages: 1, total: 0 });
    } catch (err) {
      console.error('Failed to load moderation records', err);
    } finally {
      setLoadingSafety(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'comments') {
      fetchComments(1);
    } else {
      fetchSafetyLogs(1);
    }
  }, [activeTab, statusFilter, hasReportsOnly, isReplyFilter]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    fetchComments(1);
  };

  const handleOpenInspect = async (commentId) => {
    setLoadingDetail(true);
    setDetailData({ loading: true });
    try {
      const res = await adminService.getCommentDetail(commentId);
      setDetailData(res?.data || null);
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to load comment context');
      setDetailData(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleModerationSubmit = async (e) => {
    e.preventDefault();
    if (!modalComment) return;
    setActionLoading(true);

    try {
      await adminService.moderateComment(modalComment._id, {
        action: modAction,
        reason: modReason.trim(),
        internalNotes: internalNotes.trim(),
        restrictHours: Number(restrictHours) || 0
      });
      setModalComment(null);
      setModReason('');
      setInternalNotes('');
      setRestrictHours(0);
      fetchComments(pagination.page);
      if (detailData?.comment?._id === modalComment._id) {
        handleOpenInspect(modalComment._id);
      }
    } catch (err) {
      alert(err.response?.data?.message || err.message || 'Failed to moderate comment');
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Comment Moderation & Safety</h1>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
            Review reported discussions, automated profanity/spam flags, edit histories, and moderator decisions
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-gray-100 dark:bg-neutral-900 p-1 border border-gray-200 dark:border-gray-800">
          <button
            type="button"
            onClick={() => setActiveTab('comments')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'comments'
                ? 'bg-white dark:bg-[#242424] text-gray-900 dark:text-white shadow-sm'
                : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-300'
            }`}
          >
            Comments Queue ({pagination.total})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('safety_logs')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'safety_logs'
                ? 'bg-white dark:bg-[#242424] text-gray-900 dark:text-white shadow-sm'
                : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-300'
            }`}
          >
            Automated & Moderation Records
          </button>
        </div>
      </div>

      {activeTab === 'comments' ? (
        <>
          {/* Filter and Search Bar */}
          <div className="p-4 bg-white dark:bg-[#1e1e1e] rounded-2xl border border-gray-200/80 dark:border-gray-800 shadow-sm flex flex-wrap gap-3 items-center justify-between">
            <form onSubmit={handleSearchSubmit} className="relative w-full md:w-80">
              <input
                type="text"
                placeholder="Search comment content..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full text-xs pl-9 pr-4 py-2 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-gray-800 focus:outline-none focus:border-red-500"
              />
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="text-xs px-3 py-2 bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-gray-800 rounded-xl focus:outline-none"
              >
                <option value="">All Statuses</option>
                <option value="clean">Clean</option>
                <option value="flagged">Flagged</option>
                <option value="restricted">Restricted</option>
                <option value="removed">Removed</option>
              </select>

              <select
                value={isReplyFilter}
                onChange={(e) => setIsReplyFilter(e.target.value)}
                className="text-xs px-3 py-2 bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-gray-800 rounded-xl focus:outline-none"
              >
                <option value="">All Comments & Replies</option>
                <option value="false">Top-level Comments</option>
                <option value="true">Replies Only</option>
              </select>

              <label className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-gray-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasReportsOnly}
                  onChange={(e) => setHasReportsOnly(e.target.checked)}
                  className="accent-red-600"
                />
                <span>Reported Only</span>
              </label>
            </div>
          </div>

          {/* Comments Table */}
          <div className="bg-white dark:bg-[#1e1e1e] rounded-2xl border border-gray-200/80 dark:border-gray-800 overflow-hidden shadow-sm">
            {loading ? (
              <div className="py-16 flex flex-col items-center justify-center">
                <Spinner size="md" />
                <p className="mt-3 text-xs text-gray-400">Loading comments...</p>
              </div>
            ) : error ? (
              <div className="py-12 text-center text-xs text-red-500">{error}</div>
            ) : comments.length === 0 ? (
              <div className="py-16 text-center text-xs text-gray-400">No comments match current filters.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-gray-50/75 dark:bg-neutral-900/50 border-b border-gray-100 dark:border-gray-800 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-3.5">Author</th>
                      <th className="px-4 py-3.5">Comment & Signals</th>
                      <th className="px-4 py-3.5">Target</th>
                      <th className="px-4 py-3.5">Status</th>
                      <th className="px-4 py-3.5">Reports / Replies</th>
                      <th className="px-4 py-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {comments.map((c) => {
                      const author = c.user || {};
                      return (
                        <tr key={c._id} className="hover:bg-gray-50/50 dark:hover:bg-neutral-800/40 transition">
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-2">
                              <div className="w-6 h-6 rounded-full bg-gray-200 dark:bg-neutral-800 flex items-center justify-center font-bold text-[10px] uppercase shrink-0">
                                {author.name?.[0] || author.username?.[0] || 'U'}
                              </div>
                              <div className="min-w-0">
                                <p className="font-semibold text-gray-900 dark:text-gray-100 truncate max-w-[120px]">
                                  {author.name || author.username || 'User'}
                                </p>
                                <p className="text-[10px] text-gray-400">@{author.username || 'unknown'}</p>
                              </div>
                            </div>
                          </td>

                          <td className="px-4 py-3.5 max-w-sm">
                            <div className="flex items-center gap-1.5 mb-0.5">
                              {c.parentComment && (
                                <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-[10px] font-semibold">
                                  Reply
                                </span>
                              )}
                              {c.detectedLanguage && (
                                <span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-neutral-800 text-gray-500 text-[10px] uppercase">
                                  {c.detectedLanguage}
                                </span>
                              )}
                              {c.isDeleted && (
                                <span className="px-1.5 py-0.5 rounded bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200 text-[10px]">
                                  Soft Deleted
                                </span>
                              )}
                            </div>

                            <p className="text-gray-800 dark:text-gray-200 line-clamp-2 leading-relaxed">
                              {c.content || c.text}
                            </p>

                            {c.moderationFlags?.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {c.moderationFlags.map((flag, i) => (
                                  <span
                                    key={i}
                                    className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-[10px]"
                                  >
                                    {flag.replace(/_/g, ' ')}
                                  </span>
                                ))}
                              </div>
                            )}

                            {c.moderationReason && (
                              <p className="text-[10px] text-red-500 italic mt-0.5">
                                Reason: {c.moderationReason}
                              </p>
                            )}
                          </td>

                          <td className="px-4 py-3.5 text-gray-500 max-w-[150px] truncate">
                            {c.video?.title ? (
                              <Link to={`/watch/${c.video._id}`} target="_blank" className="hover:underline flex items-center gap-1">
                                <span className="truncate">{c.video.title}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </Link>
                            ) : c.short?.title ? (
                              <Link to={`/shorts/${c.short._id}`} target="_blank" className="hover:underline flex items-center gap-1">
                                <span className="truncate">{c.short.title}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </Link>
                            ) : (
                              <span className="italic">Direct</span>
                            )}
                          </td>

                          <td className="px-4 py-3.5">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                c.moderationStatus === 'removed'
                                  ? 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-400'
                                  : c.moderationStatus === 'flagged' || c.moderationStatus === 'restricted'
                                  ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400'
                                  : 'bg-green-100 dark:bg-green-950 text-green-700 dark:text-green-400'
                              }`}
                            >
                              {c.moderationStatus || 'clean'}
                            </span>
                          </td>

                          <td className="px-4 py-3.5 text-gray-500">
                            <div className="flex items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-[11px]">
                                <Flag className={`w-3 h-3 ${c.reportCount > 0 ? 'text-red-500' : 'text-gray-400'}`} />
                                {c.reportCount || 0}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[11px]">
                                <MessageSquare className="w-3 h-3 text-gray-400" />
                                {c.repliesCount || 0}
                              </span>
                            </div>
                          </td>

                          <td className="px-4 py-3.5 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleOpenInspect(c._id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-gray-100 dark:bg-neutral-800 hover:bg-blue-50 hover:text-blue-600 transition"
                            >
                              <Eye className="w-3 h-3" /> Inspect
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setModalComment(c);
                                setModAction(c.moderationStatus === 'removed' ? 'restored' : 'removed');
                                setModReason(c.moderationReason || '');
                                setInternalNotes('');
                                setRestrictHours(0);
                              }}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-gray-100 dark:bg-neutral-800 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 transition"
                            >
                              Moderate
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {pagination.totalPages > 1 && (
              <div className="p-4 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between text-xs text-gray-500">
                <span>
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    disabled={pagination.page <= 1}
                    onClick={() => fetchComments(pagination.page - 1)}
                    className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-800 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => fetchComments(pagination.page + 1)}
                    className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-800 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      ) : (
        /* Automated Safety & Manual Moderation Records Tab */
        <div className="bg-white dark:bg-[#1e1e1e] rounded-2xl border border-gray-200/80 dark:border-gray-800 overflow-hidden shadow-sm">
          {loadingSafety ? (
            <div className="py-16 flex flex-col items-center justify-center">
              <Spinner size="md" />
              <p className="mt-3 text-xs text-gray-400">Loading moderation records...</p>
            </div>
          ) : safetyRecords.length === 0 ? (
            <div className="py-16 text-center text-xs text-gray-400">No automated or manual moderation records yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-50/75 dark:bg-neutral-900/50 border-b border-gray-100 dark:border-gray-800 text-[11px] font-semibold text-gray-500 uppercase">
                  <tr>
                    <th className="px-4 py-3">Source</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">User / Moderator</th>
                    <th className="px-4 py-3">Reason & Notes</th>
                    <th className="px-4 py-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {safetyRecords.map((rec) => (
                    <tr key={rec._id}>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            rec.source === 'automated'
                              ? 'bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300'
                              : 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300'
                          }`}
                        >
                          {rec.source}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold">{rec.actionType}</td>
                      <td className="px-4 py-3 text-gray-500">
                        {rec.user?.username ? `@${rec.user.username}` : 'System'}
                        {rec.moderator?.username && (
                          <span className="block text-[10px] text-blue-500">
                            By @{rec.moderator.username}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 max-w-md">
                        <p>{rec.reason || '-'}</p>
                        {rec.internalNotes && (
                          <p className="text-[10px] text-gray-400 italic mt-0.5">
                            Internal note: {rec.internalNotes}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-400 text-[11px]">
                        {formatExactDateTime(rec.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Full Comment Context & History Inspector Modal */}
      {detailData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-white dark:bg-[#212121] rounded-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto p-6 border border-gray-200 dark:border-gray-800 space-y-5">
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-3">
              <div className="flex items-center gap-2 font-bold text-base">
                <ShieldAlert className="w-5 h-5 text-red-500" />
                <span>Comment Context & Forensic History</span>
              </div>
              <button onClick={() => setDetailData(null)}>
                <X className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            {loadingDetail || detailData.loading ? (
              <div className="py-12 text-center text-xs text-gray-400">Loading details...</div>
            ) : (
              <>
                {/* Comment Summary */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-gray-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold">@{detailData.comment?.user?.username || 'user'}</span>
                    <span className="text-gray-400">{formatExactDateTime(detailData.comment?.createdAt)}</span>
                  </div>
                  <p className="text-sm text-gray-900 dark:text-gray-100 whitespace-pre-line">
                    {detailData.comment?.content}
                  </p>
                  {detailData.comment?.parentComment && (
                    <div className="p-2 rounded bg-white dark:bg-neutral-800 text-[11px] text-gray-500">
                      In reply to: "{detailData.comment.parentComment.content}"
                    </div>
                  )}
                </div>

                {/* Reports */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase text-gray-500 flex items-center gap-1.5">
                    <Flag className="w-3.5 h-3.5 text-red-500" />
                    User Reports ({detailData.reports?.length || 0})
                  </h4>
                  {detailData.reports?.length === 0 ? (
                    <p className="text-xs text-gray-400">No reports submitted for this comment.</p>
                  ) : (
                    detailData.reports.map((r) => (
                      <div key={r._id} className="p-2.5 rounded-xl bg-red-50/50 dark:bg-red-950/20 border border-red-200/60 dark:border-red-900/50 text-xs">
                        <div className="flex justify-between">
                          <span className="font-semibold capitalize">{r.reason} ({r.status})</span>
                          <span className="text-gray-400">Reporter: @{r.reporter?.username || 'user'}</span>
                        </div>
                        {r.description && <p className="mt-1 text-gray-600 dark:text-gray-300">"{r.description}"</p>}
                      </div>
                    ))
                  )}
                </div>

                {/* Edit History */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase text-gray-500 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    Edit History ({detailData.editHistory?.length || 0})
                  </h4>
                  {detailData.editHistory?.length === 0 ? (
                    <p className="text-xs text-gray-400">Comment has not been edited.</p>
                  ) : (
                    detailData.editHistory.map((h) => (
                      <div key={h._id} className="p-2.5 rounded-xl bg-gray-50 dark:bg-neutral-900 text-xs space-y-1">
                        <div className="flex justify-between text-[11px] text-gray-400">
                          <span>Version {h.version}</span>
                          <span>{formatExactDateTime(h.editedAt)}</span>
                        </div>
                        <p className="line-through text-gray-400">Previous: {h.previousText}</p>
                        <p className="text-gray-800 dark:text-gray-200">Updated: {h.updatedText}</p>
                      </div>
                    ))
                  )}
                </div>

                {/* Replies Preview */}
                {detailData.replies?.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase text-gray-500">
                      Child Replies ({detailData.replies.length})
                    </h4>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {detailData.replies.map((rp) => (
                        <div key={rp._id} className="p-2 rounded-lg bg-gray-50 dark:bg-neutral-900 text-xs">
                          <span className="font-semibold">@{rp.user?.username || 'user'}: </span>
                          <span>{rp.content}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Moderation Records */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase text-gray-500">
                    Moderation Records ({detailData.moderationRecords?.length || 0})
                  </h4>
                  {detailData.moderationRecords?.length === 0 ? (
                    <p className="text-xs text-gray-400">No moderation actions recorded yet.</p>
                  ) : (
                    detailData.moderationRecords.map((mr) => (
                      <div key={mr._id} className="p-2.5 rounded-xl bg-gray-50 dark:bg-neutral-900 text-xs">
                        <div className="flex justify-between">
                          <span className="font-semibold">{mr.actionType} ({mr.source})</span>
                          <span className="text-gray-400">{formatExactDateTime(mr.createdAt)}</span>
                        </div>
                        {mr.reason && <p className="text-gray-600 dark:text-gray-300 mt-0.5">Reason: {mr.reason}</p>}
                        {mr.internalNotes && <p className="text-amber-600 dark:text-amber-400 mt-0.5">Internal note: {mr.internalNotes}</p>}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Moderation Decision Modal */}
      {modalComment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-white dark:bg-[#212121] rounded-2xl w-full max-w-md p-6 border border-gray-200 dark:border-gray-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Moderate Comment</h3>
              <button onClick={() => setModalComment(null)}>
                <X className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            <div className="p-3 bg-gray-50 dark:bg-neutral-900 rounded-xl text-xs text-gray-700 dark:text-gray-300 italic border border-gray-100 dark:border-gray-800 line-clamp-3">
              "{modalComment.content || modalComment.text}"
            </div>

            <form onSubmit={handleModerationSubmit} className="space-y-4">
              <div>
                <label className="text-xs font-semibold uppercase text-gray-500">Moderation Action</label>
                <select
                  value={modAction}
                  onChange={(e) => setModAction(e.target.value)}
                  className="w-full text-xs mt-1 p-2.5 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-gray-800"
                >
                  <option value="approved">Approve & Mark Clean</option>
                  <option value="restored">Restore Comment</option>
                  <option value="warning">Flag & Issue User Warning</option>
                  <option value="restricted">Restrict Comment</option>
                  <option value="removed">Remove Comment</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold uppercase text-gray-500">Reason</label>
                <textarea
                  value={modReason}
                  onChange={(e) => setModReason(e.target.value)}
                  rows={2}
                  required={modAction !== 'approved' && modAction !== 'restored'}
                  placeholder="Spam, harassment, hate speech..."
                  className="w-full text-xs mt-1 p-2.5 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-gray-800"
                />
              </div>

              <div>
                <label className="text-xs font-semibold uppercase text-gray-500">
                  Internal Moderator Notes (Private)
                </label>
                <textarea
                  value={internalNotes}
                  onChange={(e) => setInternalNotes(e.target.value)}
                  rows={2}
                  placeholder="Internal context (never visible to ordinary users)..."
                  className="w-full text-xs mt-1 p-2.5 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-gray-800"
                />
              </div>

              <div>
                <label className="text-xs font-semibold uppercase text-gray-500">
                  Temporary Author Comment Restriction
                </label>
                <select
                  value={restrictHours}
                  onChange={(e) => setRestrictHours(Number(e.target.value))}
                  className="w-full text-xs mt-1 p-2.5 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-gray-800"
                >
                  <option value={0}>None (No commenting ban)</option>
                  <option value={24}>24 Hours</option>
                  <option value={72}>3 Days</option>
                  <option value={168}>7 Days</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalComment(null)}
                  className="px-4 py-2 text-xs text-gray-500 hover:bg-gray-100 dark:hover:bg-neutral-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-xl disabled:opacity-50"
                >
                  {actionLoading ? 'Saving...' : 'Apply Decision'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminCommentsPage;
