/**
 * Video Download Controller
 * Handles eligibility checking, download authorization, signed streaming with Range support,
 * progress/retry/cancellation lifecycle, download history, and registered devices.
 */
const { ApiResponse } = require('../utils/apiResponse');
const {
  checkDownloadEligibility,
  authorizeDownload,
  streamAuthorizedVideo,
  updateDownloadProgress,
  retryOrResumeSession,
  getUserDownloadHistory,
  hideUserHistoryEntry
} = require('../services/download.service');
const {
  listUserDevices,
  removeUserDevice
} = require('../services/device.service');
const {
  resolveEffectiveMembership,
  getDownloadPolicySettings
} = require('../services/membership.service');
const { getQuotaSnapshot } = require('../services/quota.service');

/**
 * GET /api/downloads/quota
 */
const getMyQuota = async (req, res, next) => {
  try {
    const [resolved, policy] = await Promise.all([
      resolveEffectiveMembership(req.user._id),
      getDownloadPolicySettings()
    ]);

    const quota = await getQuotaSnapshot({
      userId: req.user._id,
      plan: resolved.effectivePlan,
      policy
    });

    return res.status(200).json(
      ApiResponse.success(
        {
          quota,
          membership: resolved.membership,
          plan: resolved.effectivePlan
        },
        'Download quota retrieved.'
      )
    );
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/downloads/eligibility/:videoId
 */
const getVideoEligibility = async (req, res, next) => {
  try {
    const { videoId } = req.params;
    const { quality } = req.query;
    const result = await checkDownloadEligibility({
      userId: req.user._id,
      videoId,
      requestedQuality: quality
    });

    return res.status(200).json(
      ApiResponse.success(result, result.message)
    );
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/downloads/authorize
 */
const authorizeVideoDownload = async (req, res, next) => {
  try {
    const { videoId, quality, deviceName } = req.body;
    const idempotencyKey =
      req.headers['idempotency-key'] || req.body.idempotencyKey || null;
    const explicitDeviceId =
      req.headers['x-device-id'] || req.body.deviceId || null;

    const result = await authorizeDownload({
      userId: req.user._id,
      videoId,
      quality,
      idempotencyKey,
      explicitDeviceId,
      deviceName: req.headers['x-device-name'] || deviceName,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });

    return res.status(201).json(
      ApiResponse.created(result, 'Download authorized.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/downloads/stream/:sessionId?token=...
 */
const streamVideoDownload = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const { token } = req.query;
    await streamAuthorizedVideo({
      req,
      res,
      sessionId,
      token
    });
  } catch (err) {
    if (!res.headersSent) {
      next(err);
    }
  }
};

/**
 * PATCH /api/downloads/sessions/:sessionId
 */
const updateSessionState = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const { status, downloadedBytes, fileSizeBytes, reason } = req.body;

    const result = await updateDownloadProgress({
      sessionId,
      userId: req.user._id,
      status,
      downloadedBytes,
      fileSizeBytes,
      reason
    });

    return res.status(200).json(
      ApiResponse.success(result, 'Download session updated.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/downloads/sessions/:sessionId/retry
 */
const retrySession = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const result = await retryOrResumeSession({
      sessionId,
      userId: req.user._id,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });

    return res.status(200).json(
      ApiResponse.success(result, 'Download session resumed.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/downloads/history
 */
const getHistory = async (req, res, next) => {
  try {
    const { page = 1, limit = 20, status = 'all', tier = 'all', search = '', fromDate, toDate } = req.query;
    const result = await getUserDownloadHistory(req.user._id, {
      page,
      limit,
      status,
      tier,
      search,
      fromDate,
      toDate
    });

    return res.status(200).json(
      ApiResponse.success(result, 'Download history retrieved.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/downloads/history/:historyId
 */
const hideHistoryItem = async (req, res, next) => {
  try {
    const { historyId } = req.params;
    const result = await hideUserHistoryEntry({
      userId: req.user._id,
      historyId
    });

    return res.status(200).json(
      ApiResponse.success(result, 'Removed from your Downloads list.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/downloads/devices
 */
const getDevices = async (req, res, next) => {
  try {
    const devices = await listUserDevices(req.user._id);
    return res.status(200).json(
      ApiResponse.success({ devices }, 'Registered devices retrieved.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/downloads/devices/:deviceId
 */
const deleteDevice = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const removed = await removeUserDevice({
      userId: req.user._id,
      deviceId
    });

    return res.status(200).json(
      ApiResponse.success(removed, 'Device revoked and active sessions cancelled.')
    );
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getMyQuota,
  getVideoEligibility,
  authorizeVideoDownload,
  streamVideoDownload,
  updateSessionState,
  retrySession,
  getHistory,
  hideHistoryItem,
  getDevices,
  deleteDevice
};
