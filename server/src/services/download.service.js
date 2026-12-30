/**
 * Video Download Authorization, Streaming Proxy & Lifecycle Service
 * Enforces subscription eligibility, atomic daily/monthly quotas, duplicate download rules,
 * short-lived HMAC-signed stream tokens, Range byte streaming, and audit logging.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const Video = require('../models/Video');
const Channel = require('../models/Channel');
const User = require('../models/User');
const AbuseTracker = require('../models/AbuseTracker');
const ModerationRecord = require('../models/ModerationRecord');
const { DownloadSession } = require('../models/DownloadSession');
const { DownloadHistory } = require('../models/DownloadHistory');
const { generateSignedDownloadUrl } = require('./cloudinary.service');
const { config } = require('../config/env');
const {
  ACCOUNT_STATUS,
  VIDEO_VISIBILITY,
  VIDEO_PROCESSING_STATUS,
  MODERATION_STATUS,
  DOWNLOAD_STATUS,
  DOWNLOAD_ELIGIBILITY_CODES
} = require('../constants/appConstants');
const {
  TIER_RANK,
  resolveEffectiveMembership,
  getDownloadPolicySettings
} = require('./membership.service');
const {
  ACTIVE_SESSION_STATUSES,
  getQuotaSnapshot,
  reserveQuotaAtomically,
  rollbackQuota
} = require('./quota.service');
const { registerOrVerifyDevice, parseUserAgent, resolveDeviceKey } = require('./device.service');
const { ApiError } = require('../utils/apiError');

const QUALITY_RANK = Object.freeze({
  '240p': 1,
  '360p': 2,
  '480p': 3,
  '720p': 4,
  '1080p': 5,
  auto: 6
});

/**
 * Resolve highest allowed download quality below or matching the video's native resolution
 */
const resolveRequestedQuality = ({ requestedQuality, video, allowedQualities = ['360p', '480p'] }) => {
  const cleanAllowed = Array.isArray(allowedQualities) && allowedQualities.length > 0
    ? allowedQualities
    : ['360p', '480p'];

  if (requestedQuality && requestedQuality !== 'default') {
    const q = String(requestedQuality).toLowerCase().trim();
    if (!cleanAllowed.includes(q)) {
      return {
        valid: false,
        quality: q,
        allowedQualities: cleanAllowed
      };
    }
    return {
      valid: true,
      quality: q,
      allowedQualities: cleanAllowed
    };
  }

  // Pick highest plan-allowed quality capped by video resolution if numeric
  const videoRes = String(video.resolution || '720p').toLowerCase();
  const videoRank = QUALITY_RANK[videoRes] || QUALITY_RANK['720p'];

  const sortedAllowed = [...cleanAllowed].sort(
    (a, b) => (QUALITY_RANK[b] || 0) - (QUALITY_RANK[a] || 0)
  );
  const matched =
    sortedAllowed.find((q) => q !== 'auto' && (QUALITY_RANK[q] || 0) <= videoRank) ||
    sortedAllowed[sortedAllowed.length - 1] ||
    '360p';

  return {
    valid: true,
    quality: matched,
    allowedQualities: cleanAllowed
  };
};

/**
 * Generate short-lived HMAC-SHA256 signed download stream token bound to session, user, and video
 */
const signDownloadToken = ({ sessionId, userId, videoId, ttlSeconds }) => {
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, ttlSeconds || config.downloads.urlTtlSeconds);
  const payloadObj = {
    sid: sessionId.toString(),
    uid: userId.toString(),
    vid: videoId.toString(),
    exp,
    nonce: crypto.randomBytes(8).toString('hex')
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', config.downloads.tokenSecret)
    .update(payloadB64)
    .digest('base64url');

  const rawToken = `${payloadB64}.${sig}`;
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

  return {
    rawToken,
    tokenHash,
    expiresAt: new Date(exp * 1000)
  };
};

/**
 * Constant-time verification of signed stream token
 */
const verifyDownloadToken = (rawToken) => {
  if (!rawToken || typeof rawToken !== 'string' || !rawToken.includes('.')) {
    return null;
  }
  const [payloadB64, sig] = rawToken.split('.');
  if (!payloadB64 || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', config.downloads.tokenSecret)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!decoded.exp || decoded.exp * 1000 < Date.now()) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
};

/**
 * Track suspicious excessive download failures / tampered attempts
 */
const recordSuspiciousAttempt = async ({ userId, reason, metadata = {} }) => {
  try {
    const key = `dl_suspicious:${userId}:${Math.floor(Date.now() / (60 * 60 * 1000))}`;
    const doc = await AbuseTracker.findOneAndUpdate(
      { key },
      {
        $setOnInsert: { key, category: 'download_abuse', windowStart: new Date() },
        $inc: { count: 1 },
        $set: { expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) }
      },
      { upsert: true, new: true }
    );

    if (doc.count >= 5) {
      await ModerationRecord.create({
        targetType: 'User',
        targetId: userId,
        user: userId,
        actionType: 'suspicious_download_activity',
        reason,
        source: 'automated',
        metadata: { countInHour: doc.count, ...metadata }
      });
    }
  } catch {
    // Non-blocking audit telemetry
  }
};

/**
 * Evaluate video availability & authorization rules for downloads
 */
const evaluateVideoForDownload = async ({ videoId, userId }) => {
  const video = await Video.findById(videoId).populate('channel', 'name handle status').lean();
  if (!video || video.isDeleted) {
    return { ok: false, statusCode: 404, code: DOWNLOAD_ELIGIBILITY_CODES.VIDEO_NOT_FOUND, message: 'Video not found.' };
  }

  if (
    [MODERATION_STATUS.REMOVED, MODERATION_STATUS.RESTRICTED, MODERATION_STATUS.REJECTED].includes(
      video.moderationStatus
    )
  ) {
    return {
      ok: false,
      statusCode: 403,
      code: DOWNLOAD_ELIGIBILITY_CODES.VIDEO_RESTRICTED,
      message: 'This video is restricted and cannot be downloaded.',
      video
    };
  }

  if (video.processingStatus !== VIDEO_PROCESSING_STATUS.READY) {
    return {
      ok: false,
      statusCode: 409,
      code: DOWNLOAD_ELIGIBILITY_CODES.VIDEO_PROCESSING,
      message: 'This video is still processing and not ready for download.',
      video
    };
  }

  const isOwner = userId && video.owner && video.owner.toString() === userId.toString();

  if (video.visibility === VIDEO_VISIBILITY.PRIVATE && !isOwner) {
    return {
      ok: false,
      statusCode: 403,
      code: DOWNLOAD_ELIGIBILITY_CODES.VIDEO_PRIVATE,
      message: 'Private videos cannot be downloaded by other users.',
      video
    };
  }

  if (!video.isPublished && !isOwner) {
    return {
      ok: false,
      statusCode: 403,
      code: DOWNLOAD_ELIGIBILITY_CODES.VIDEO_UNAVAILABLE,
      message: 'This video is unavailable for download.',
      video
    };
  }

  if (video.channel && video.channel.status === 'suspended' && !isOwner) {
    return {
      ok: false,
      statusCode: 403,
      code: DOWNLOAD_ELIGIBILITY_CODES.VIDEO_UNAVAILABLE,
      message: 'This channel is currently suspended.',
      video
    };
  }

  if (video.allowDownload === false) {
    return {
      ok: false,
      statusCode: 403,
      code: DOWNLOAD_ELIGIBILITY_CODES.DOWNLOAD_DISABLED,
      message: 'Downloads are disabled by the creator for this video.',
      video
    };
  }

  return { ok: true, video, isOwner };
};

/**
 * Full download eligibility inspection endpoint logic (does not reserve quota)
 */
const checkDownloadEligibility = async ({ userId, videoId, requestedQuality }) => {
  const user = await User.findById(userId).select('accountStatus role').lean();
  if (!user || user.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
    return {
      eligible: false,
      statusCode: 403,
      code: DOWNLOAD_ELIGIBILITY_CODES.ACCOUNT_RESTRICTED,
      message: 'Your account is restricted and cannot initiate downloads.'
    };
  }

  const [policy, resolvedMembership, videoEval] = await Promise.all([
    getDownloadPolicySettings(),
    resolveEffectiveMembership(userId),
    evaluateVideoForDownload({ videoId, userId })
  ]);

  const { effectivePlan, membership, wasExpired, previousPaidTier } = resolvedMembership;
  const quota = await getQuotaSnapshot({ userId, plan: effectivePlan, policy });

  if (policy.downloadsGloballyEnabled === false) {
    return {
      eligible: false,
      statusCode: 503,
      code: DOWNLOAD_ELIGIBILITY_CODES.VIDEO_UNAVAILABLE,
      message: 'Downloads are temporarily paused by platform administrators.',
      quota,
      membership
    };
  }

  if (!videoEval.ok) {
    return {
      eligible: false,
      statusCode: videoEval.statusCode,
      code: videoEval.code,
      message: videoEval.message,
      quota,
      membership
    };
  }

  // Enforce subscription tier entitlement on premium / exclusive videos before download
  const requiredTier = videoEval.video.requiredTier || 'free';
  if (!videoEval.isOwner && (TIER_RANK[effectivePlan.tier] ?? 0) < (TIER_RANK[requiredTier] ?? 0)) {
    return {
      eligible: false,
      statusCode: 403,
      code: 'SUBSCRIPTION_TIER_REQUIRED',
      message: `Downloading this video requires a ${requiredTier.toUpperCase()} membership or higher.`,
      quota,
      membership
    };
  }

  const qualityCheck = resolveRequestedQuality({
    requestedQuality,
    video: videoEval.video,
    allowedQualities: effectivePlan.allowedQualities
  });

  if (!qualityCheck.valid) {
    return {
      eligible: false,
      statusCode: 403,
      code: DOWNLOAD_ELIGIBILITY_CODES.QUALITY_NOT_ALLOWED,
      message: `Your ${effectivePlan.name} plan allows up to ${effectivePlan.allowedQualities.join(', ')}. Upgrade to download ${qualityCheck.quality}.`,
      quota,
      membership,
      allowedQualities: qualityCheck.allowedQualities
    };
  }

  // Check duplicate download exemption within configured window
  const dupWindowHours = policy.duplicateDownloadWindowHours ?? config.downloads.duplicateWindowHours;
  let duplicateExempt = false;
  let activeReusableSession = null;

  if (dupWindowHours > 0) {
    const cutoff = new Date(Date.now() - dupWindowHours * 60 * 60 * 1000);
    const recentSame = await DownloadSession.findOne({
      user: userId,
      video: videoId,
      quality: qualityCheck.quality,
      $or: [
        { status: DOWNLOAD_STATUS.COMPLETED, completedAt: { $gte: cutoff } },
        { status: { $in: [DOWNLOAD_STATUS.AUTHORIZED, DOWNLOAD_STATUS.IN_PROGRESS] }, expiresAt: { $gt: new Date() } }
      ]
    })
      .sort({ createdAt: -1 })
      .lean();

    if (recentSame) {
      duplicateExempt = true;
      activeReusableSession = recentSame;
    }
  }

  if (!duplicateExempt && quota.dailyRemaining <= 0) {
    return {
      eligible: false,
      statusCode: 403,
      code: DOWNLOAD_ELIGIBILITY_CODES.DAILY_QUOTA_EXCEEDED,
      message:
        effectivePlan.tier === 'free'
          ? 'Free plan allows 1 eligible video download per day. Upgrade to Bronze, Silver, or Gold for higher daily limits.'
          : `Daily download limit (${quota.dailyLimit}) reached for your ${effectivePlan.name} plan.`,
      quota,
      membership,
      wasExpired,
      previousPaidTier
    };
  }

  if (!duplicateExempt && quota.monthlyRemaining <= 0) {
    return {
      eligible: false,
      statusCode: 403,
      code: DOWNLOAD_ELIGIBILITY_CODES.MONTHLY_QUOTA_EXCEEDED,
      message: `Monthly download limit (${quota.monthlyLimit}) reached for your ${effectivePlan.name} plan.`,
      quota,
      membership
    };
  }

  if (
    policy.concurrentDownloadEnforcement !== false &&
    quota.activeDownloadsCount >= effectivePlan.maxConcurrentDownloads &&
    !activeReusableSession
  ) {
    return {
      eligible: false,
      statusCode: 429,
      code: DOWNLOAD_ELIGIBILITY_CODES.CONCURRENT_LIMIT_REACHED,
      message: `Maximum concurrent downloads (${effectivePlan.maxConcurrentDownloads}) reached for your ${effectivePlan.name} plan. Wait for an active download to finish.`,
      quota,
      membership
    };
  }

  return {
    eligible: true,
    statusCode: 200,
    code: DOWNLOAD_ELIGIBILITY_CODES.ELIGIBLE,
    message: duplicateExempt
      ? `Re-downloading within ${dupWindowHours}h window does not consume additional quota.`
      : 'Video is eligible for download.',
    duplicateExempt,
    selectedQuality: qualityCheck.quality,
    allowedQualities: qualityCheck.allowedQualities,
    estimatedSizeBytes: videoEval.video.fileSize || 0,
    format: videoEval.video.format || 'mp4',
    quota,
    membership,
    wasExpired,
    previousPaidTier
  };
};

/**
 * Build safe downloadable filename
 */
const buildDownloadFilename = (video, format = 'mp4', quality = '720p') => {
  const safeTitle = String(video.title || 'vidtube_video')
    .replace(/[^a-zA-Z0-9_\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 60) || 'vidtube_video';
  const ext = String(format || 'mp4').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  return `${safeTitle}_${quality}.${ext}`;
};

/**
 * Authorize & start a download session (with idempotency, device check, atomic quota reservation, and HMAC download URL)
 */
const authorizeDownload = async ({
  userId,
  videoId,
  quality,
  idempotencyKey,
  explicitDeviceId,
  deviceName,
  ipAddress,
  userAgent
}) => {
  // Check idempotency key first so double-clicks never consume extra quota
  if (idempotencyKey) {
    const existingByIdem = await DownloadSession.findOne({
      user: userId,
      idempotencyKey: String(idempotencyKey).trim()
    });
    if (existingByIdem) {
      const signed = signDownloadToken({
        sessionId: existingByIdem._id,
        userId,
        videoId: existingByIdem.video,
        ttlSeconds: config.downloads.urlTtlSeconds
      });
      existingByIdem.tokenHash = signed.tokenHash;
      await existingByIdem.save();

      return {
        idempotentReplay: true,
        session: existingByIdem.toObject(),
        downloadUrl: `/api/downloads/stream/${existingByIdem._id}?token=${encodeURIComponent(signed.rawToken)}`,
        expiresAt: signed.expiresAt
      };
    }
  }

  const eligibility = await checkDownloadEligibility({
    userId,
    videoId,
    requestedQuality: quality
  });

  if (!eligibility.eligible) {
    if (eligibility.statusCode === 403 || eligibility.statusCode === 429) {
      await recordSuspiciousAttempt({
        userId,
        reason: `Blocked download attempt: ${eligibility.code}`,
        metadata: { videoId, code: eligibility.code, ipAddress }
      });
    }
    throw new ApiError(eligibility.statusCode, eligibility.message, [{ code: eligibility.code }]);
  }

  const [policy, resolvedMembership, video] = await Promise.all([
    getDownloadPolicySettings(),
    resolveEffectiveMembership(userId),
    Video.findById(videoId).populate('channel', 'name').lean()
  ]);
  const { effectivePlan } = resolvedMembership;

  // Device registration & limit check
  const deviceResult = await registerOrVerifyDevice({
    userId,
    plan: effectivePlan,
    enforceLimit: policy.deviceLimitEnforcement !== false,
    explicitDeviceId,
    deviceName,
    userAgent,
    ipAddress
  });

  if (!deviceResult.allowed) {
    throw new ApiError(
      403,
      `Device limit (${deviceResult.maxDevices}) reached for your ${effectivePlan.name} plan. Remove an unused device in Downloads -> Registered Devices.`,
      [{ code: DOWNLOAD_ELIGIBILITY_CODES.DEVICE_LIMIT_REACHED }]
    );
  }

  const deviceMeta = parseUserAgent(userAgent);
  const selectedQuality = eligibility.selectedQuality;
  const sessionTtlMs =
    Math.max(5, policy.downloadSessionExpiryMinutes || config.downloads.sessionTtlMinutes) * 60 * 1000;
  const expiresAt = new Date(Date.now() + sessionTtlMs);
  const fileName = buildDownloadFilename(video, video.format || 'mp4', selectedQuality);

  // Reserve quota atomically UNLESS within duplicate-download exemption window
  let reservation = null;
  let quotaCharged = false;

  if (!eligibility.duplicateExempt) {
    reservation = await reserveQuotaAtomically({
      userId,
      plan: effectivePlan,
      policy
    });

    if (!reservation.reserved) {
      await recordSuspiciousAttempt({
        userId,
        reason: `Concurrent/exceeded quota reservation rejected: ${reservation.code}`,
        metadata: { videoId, tier: effectivePlan.tier, ipAddress }
      });
      throw new ApiError(
        403,
        reservation.code === 'DAILY_QUOTA_EXCEEDED'
          ? `Daily download limit (${effectivePlan.dailyDownloadLimit}) reached.`
          : `Monthly download limit (${effectivePlan.monthlyDownloadLimit}) reached.`,
        [{ code: reservation.code }]
      );
    }
    quotaCharged = true;
  } else {
    const snapshot = eligibility.quota;
    reservation = {
      dailyPeriodKey: snapshot.dailyPeriodKey,
      monthlyPeriodKey: snapshot.monthlyPeriodKey
    };
  }

  // Create session & signed token
  let session;
  try {
    session = new DownloadSession({
      user: userId,
      video: video._id,
      membershipTier: effectivePlan.tier,
      idempotencyKey: idempotencyKey ? String(idempotencyKey).trim() : null,
      tokenHash: 'pending',
      status: DOWNLOAD_STATUS.AUTHORIZED,
      quality: selectedQuality,
      format: video.format || 'mp4',
      fileName,
      fileSizeBytes: video.fileSize || 0,
      quotaCharged,
      isDuplicateExempt: Boolean(eligibility.duplicateExempt),
      dailyPeriodKey: reservation.dailyPeriodKey,
      monthlyPeriodKey: reservation.monthlyPeriodKey,
      deviceId: deviceResult.device.deviceKey,
      deviceName: deviceResult.device.deviceName,
      deviceType: deviceMeta.deviceType,
      browser: deviceMeta.browser,
      os: deviceMeta.os,
      ipAddress: ipAddress || '',
      userAgent: String(userAgent || '').slice(0, 300),
      expiresAt
    });

    const urlTtlSec = policy.downloadUrlTtlSeconds || config.downloads.urlTtlSeconds;
    const signed = signDownloadToken({
      sessionId: session._id,
      userId,
      videoId: video._id,
      ttlSeconds: urlTtlSec
    });
    session.tokenHash = signed.tokenHash;
    await session.save();

    await DownloadHistory.create({
      session: session._id,
      user: userId,
      video: video._id,
      videoTitleSnapshot: video.title,
      videoThumbnailSnapshot: video.thumbnailUrl || '',
      channelNameSnapshot: video.channel?.name || '',
      membershipTier: effectivePlan.tier,
      status: DOWNLOAD_STATUS.AUTHORIZED,
      quality: selectedQuality,
      format: video.format || 'mp4',
      fileSizeBytes: video.fileSize || 0,
      quotaConsumed: quotaCharged,
      deviceId: deviceResult.device.deviceKey,
      deviceName: deviceResult.device.deviceName,
      deviceType: deviceMeta.deviceType,
      browser: deviceMeta.browser,
      os: deviceMeta.os,
      ipAddress: ipAddress || ''
    });

    const updatedQuota = await getQuotaSnapshot({ userId, plan: effectivePlan, policy });

    return {
      idempotentReplay: false,
      duplicateExempt: Boolean(eligibility.duplicateExempt),
      session: session.toObject(),
      downloadUrl: `/api/downloads/stream/${session._id}?token=${encodeURIComponent(signed.rawToken)}`,
      urlExpiresAt: signed.expiresAt,
      quota: updatedQuota
    };
  } catch (err) {
    // Compensate quota if session persistence failed after reservation
    if (quotaCharged) {
      await rollbackQuota({
        sessionId: session?._id,
        userId,
        dailyPeriodKey: reservation.dailyPeriodKey,
        monthlyPeriodKey: reservation.monthlyPeriodKey
      });
    }
    throw err;
  }
};

/**
 * Validate stream token and session before serving video bytes
 */
const validateStreamAccess = async ({ sessionId, token, requesterUserId = null }) => {
  const decoded = verifyDownloadToken(token);
  if (!decoded || decoded.sid !== String(sessionId)) {
    throw new ApiError(403, 'Invalid or expired download authorization token.');
  }

  if (requesterUserId && decoded.uid !== String(requesterUserId)) {
    await recordSuspiciousAttempt({
      userId: requesterUserId,
      reason: 'Attempted to use another user download token',
      metadata: { sessionId }
    });
    throw new ApiError(403, 'Download token belongs to another account.');
  }

  const session = await DownloadSession.findById(sessionId);
  if (!session) {
    throw new ApiError(404, 'Download session not found.');
  }

  const incomingHash = crypto.createHash('sha256').update(token).digest('hex');
  if (session.tokenHash !== incomingHash) {
    throw new ApiError(403, 'Download authorization token has been superseded or revoked.');
  }

  if (session.expiresAt <= new Date() || [DOWNLOAD_STATUS.EXPIRED, DOWNLOAD_STATUS.CANCELLED].includes(session.status)) {
    throw new ApiError(410, 'Download session has expired or been cancelled.');
  }

  const videoEval = await evaluateVideoForDownload({
    videoId: session.video,
    userId: session.user
  });
  if (!videoEval.ok) {
    throw new ApiError(videoEval.statusCode, videoEval.message);
  }

  return { session, video: videoEval.video, decoded };
};

/**
 * Resolve remote upstream URL (Cloudinary signed URL or stored URL) vs local path
 */
const resolveVideoSourceTarget = (video, session) => {
  if (video.publicId || (video.videoUrl && video.videoUrl.includes('res.cloudinary.com'))) {
    const signedUrl = generateSignedDownloadUrl(video.publicId, video.videoUrl, {
      attachmentName: session.fileName,
      ttlSeconds: config.downloads.urlTtlSeconds,
      format: session.format
    });
    return { type: 'remote', url: signedUrl };
  }

  if (video.videoUrl && /^https?:\/\//i.test(video.videoUrl)) {
    return { type: 'remote', url: video.videoUrl };
  }

  if (video.videoUrl) {
    const localCandidate = path.isAbsolute(video.videoUrl)
      ? video.videoUrl
      : path.join(process.cwd(), video.videoUrl.replace(/^\/+/, ''));
    if (fs.existsSync(localCandidate)) {
      return { type: 'local', filePath: localCandidate };
    }
  }

  return null;
};

/**
 * Stream authorized video bytes to client with Range (206) support and lifecycle tracking
 */
const streamAuthorizedVideo = async ({ req, res, sessionId, token }) => {
  const { session, video } = await validateStreamAccess({
    sessionId,
    token,
    requesterUserId: req.user?._id || null
  });

  const target = resolveVideoSourceTarget(video, session);
  if (!target) {
    await failSessionAndRollback({
      sessionId: session._id,
      userId: session.user,
      reason: 'Video asset location is unavailable.'
    });
    throw new ApiError(404, 'Video media file is currently unavailable for download.');
  }

  // HEAD preflight must not mutate download session lifecycle or mark 0 bytes as completed
  if (req.method === 'HEAD') {
    res.setHeader('Content-Disposition', `attachment; filename="${session.fileName}"`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('X-Download-Session', session._id.toString());
    if (target.type === 'local') {
      const stat = fs.statSync(target.filePath);
      res.status(200);
      res.setHeader('Content-Type', `video/${session.format || 'mp4'}`);
      res.setHeader('Content-Length', String(stat.size));
    } else {
      res.status(200);
      res.setHeader('Content-Type', `video/${session.format || 'mp4'}`);
    }
    res.end();
    return;
  }

  // Mark session in_progress cleanly
  if (session.status !== DOWNLOAD_STATUS.IN_PROGRESS) {
    session.status = DOWNLOAD_STATUS.IN_PROGRESS;
    session.startedAt = session.startedAt || new Date();
    await session.save();
    await DownloadHistory.updateOne(
      { session: session._id },
      { $set: { status: DOWNLOAD_STATUS.IN_PROGRESS } }
    );
  }

  res.setHeader('Content-Disposition', `attachment; filename="${session.fileName}"`);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('X-Download-Session', session._id.toString());

  if (target.type === 'local') {
    const stat = fs.statSync(target.filePath);
    const totalSize = stat.size;
    const rangeHeader = req.headers.range;

    let start = 0;
    let end = totalSize - 1;
    let statusCode = 200;

    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const [rawStart, rawEnd] = rangeHeader.replace(/bytes=/, '').split('-');
      start = rawStart ? parseInt(rawStart, 10) : 0;
      end = rawEnd ? Math.min(totalSize - 1, parseInt(rawEnd, 10)) : totalSize - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    }

    const chunkLength = end - start + 1;
    res.status(statusCode);
    res.setHeader('Content-Type', `video/${session.format || 'mp4'}`);
    res.setHeader('Content-Length', String(chunkLength));

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    let bytesSent = 0;
    let aborted = false;
    const readStream = fs.createReadStream(target.filePath, { start, end });

    req.on('close', () => {
      if (!res.writableEnded) {
        aborted = true;
        readStream.destroy();
      }
    });

    readStream.on('data', (chunk) => {
      bytesSent += chunk.length;
    });

    readStream.on('error', async (err) => {
      if (bytesSent === 0) {
        await failSessionAndRollback({
          sessionId: session._id,
          userId: session.user,
          reason: `Stream read error: ${err.message}`
        });
      }
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: 'Failed reading video file.' });
      } else {
        res.end();
      }
    });

    res.on('finish', async () => {
      if (!aborted) {
        const finalDownloaded = Math.max(session.downloadedBytes || 0, start + bytesSent);
        const isComplete = finalDownloaded >= totalSize || !rangeHeader;
        await DownloadSession.updateOne(
          { _id: session._id },
          {
            $set: {
              fileSizeBytes: totalSize,
              downloadedBytes: finalDownloaded,
              status: isComplete ? DOWNLOAD_STATUS.COMPLETED : DOWNLOAD_STATUS.IN_PROGRESS,
              completedAt: isComplete ? new Date() : null
            }
          }
        );
        await DownloadHistory.updateOne(
          { session: session._id },
          {
            $set: {
              fileSizeBytes: totalSize,
              downloadedBytes: finalDownloaded,
              status: isComplete ? DOWNLOAD_STATUS.COMPLETED : DOWNLOAD_STATUS.IN_PROGRESS,
              completedAt: isComplete ? new Date() : null
            }
          }
        );
      }
    });

    readStream.pipe(res);
    return;
  }

  // Remote HTTP/HTTPS streaming proxy (masks signed Cloudinary URL & enforces byte counting)
  await new Promise((resolve, reject) => {
    const parsedUrl = new URL(target.url);
    const client = parsedUrl.protocol === 'https:' ? https : http;
    const headers = {};
    if (req.headers.range) {
      headers.Range = req.headers.range;
    }

    const upstreamReq = client.request(
      parsedUrl,
      { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers },
      (upstreamRes) => {
        if (upstreamRes.statusCode >= 400) {
          if (session.downloadedBytes === 0) {
            failSessionAndRollback({
              sessionId: session._id,
              userId: session.user,
              reason: `Upstream storage responded with HTTP ${upstreamRes.statusCode}`
            }).catch(() => {});
          }
          res.status(upstreamRes.statusCode === 416 ? 416 : 502).json({
            success: false,
            message: 'Unable to retrieve media from storage provider.'
          });
          upstreamRes.resume();
          resolve();
          return;
        }

        res.status(upstreamRes.statusCode || 200);
        if (upstreamRes.headers['content-type']) {
          res.setHeader('Content-Type', upstreamRes.headers['content-type']);
        }
        if (upstreamRes.headers['content-length']) {
          res.setHeader('Content-Length', upstreamRes.headers['content-length']);
        }
        if (upstreamRes.headers['content-range']) {
          res.setHeader('Content-Range', upstreamRes.headers['content-range']);
        }

        if (req.method === 'HEAD') {
          upstreamRes.resume();
          res.end();
          resolve();
          return;
        }

        let streamedBytes = 0;
        let clientClosedEarly = false;

        req.on('close', () => {
          if (!res.writableEnded) {
            clientClosedEarly = true;
            upstreamRes.destroy();
          }
        });

        upstreamRes.on('data', (chunk) => {
          streamedBytes += chunk.length;
        });

        res.on('finish', async () => {
          if (!clientClosedEarly) {
            const declaredLen = parseInt(upstreamRes.headers['content-length'] || '0', 10);
            const updatedBytes = Math.max(session.downloadedBytes || 0, streamedBytes);
            await DownloadSession.updateOne(
              { _id: session._id },
              {
                $set: {
                  fileSizeBytes: session.fileSizeBytes || declaredLen,
                  downloadedBytes: updatedBytes,
                  status: DOWNLOAD_STATUS.COMPLETED,
                  completedAt: new Date()
                }
              }
            );
            await DownloadHistory.updateOne(
              { session: session._id },
              {
                $set: {
                  fileSizeBytes: session.fileSizeBytes || declaredLen,
                  downloadedBytes: updatedBytes,
                  status: DOWNLOAD_STATUS.COMPLETED,
                  completedAt: new Date()
                }
              }
            );
          }
          resolve();
        });

        upstreamRes.pipe(res);
      }
    );

    upstreamReq.on('error', async (err) => {
      await failSessionAndRollback({
        sessionId: session._id,
        userId: session.user,
        reason: `Upstream network error: ${err.message}`
      });
      reject(new ApiError(502, `Media streaming error: ${err.message}`));
    });

    upstreamReq.end();
  });
};

/**
 * Mark download failed and perform safe quota rollback if failure happened cleanly
 */
const failSessionAndRollback = async ({ sessionId, userId, reason = 'Download failed' }) => {
  const session = await DownloadSession.findOne({ _id: sessionId, user: userId });
  if (!session) {
    throw new ApiError(404, 'Download session not found.');
  }

  if (session.status === DOWNLOAD_STATUS.COMPLETED) {
    return { session: session.toObject(), quotaRolledBack: false };
  }

  session.status = DOWNLOAD_STATUS.FAILED;
  session.failureReason = reason;
  await session.save();

  await DownloadHistory.updateOne(
    { session: session._id },
    { $set: { status: DOWNLOAD_STATUS.FAILED, failureReason: reason } }
  );

  // Safe rollback when nothing substantial completed
  const rolledBack = await rollbackQuota({
    sessionId: session._id,
    userId: session.user,
    dailyPeriodKey: session.dailyPeriodKey,
    monthlyPeriodKey: session.monthlyPeriodKey
  });

  return { session: session.toObject(), quotaRolledBack: rolledBack };
};

/**
 * Update client-reported progress / interruption state cleanly
 */
const updateDownloadProgress = async ({ sessionId, userId, status, downloadedBytes, fileSizeBytes, reason }) => {
  const session = await DownloadSession.findOne({ _id: sessionId, user: userId });
  if (!session) {
    throw new ApiError(404, 'Download session not found.');
  }

  if (downloadedBytes !== undefined) {
    session.downloadedBytes = Math.max(session.downloadedBytes || 0, Number(downloadedBytes) || 0);
  }
  if (fileSizeBytes !== undefined && Number(fileSizeBytes) > 0) {
    session.fileSizeBytes = Number(fileSizeBytes);
  }

  if (status === DOWNLOAD_STATUS.COMPLETED) {
    session.status = DOWNLOAD_STATUS.COMPLETED;
    session.completedAt = new Date();
  } else if (status === DOWNLOAD_STATUS.INTERRUPTED) {
    session.status = DOWNLOAD_STATUS.INTERRUPTED;
    session.failureReason = reason || 'Download interrupted';
  } else if (status === DOWNLOAD_STATUS.CANCELLED) {
    session.status = DOWNLOAD_STATUS.CANCELLED;
    session.failureReason = reason || 'Cancelled by user';
    if (session.downloadedBytes === 0) {
      await rollbackQuota({
        sessionId: session._id,
        userId,
        dailyPeriodKey: session.dailyPeriodKey,
        monthlyPeriodKey: session.monthlyPeriodKey
      });
    }
  } else if (status === DOWNLOAD_STATUS.FAILED) {
    if (session.downloadedBytes === 0 && session.status !== DOWNLOAD_STATUS.COMPLETED) {
      return failSessionAndRollback({ sessionId, userId, reason: reason || 'Client reported failure' });
    }
    session.status = DOWNLOAD_STATUS.FAILED;
    session.failureReason = reason || 'Client reported failure';
  } else {
    session.status = DOWNLOAD_STATUS.IN_PROGRESS;
    session.startedAt = session.startedAt || new Date();
  }

  await session.save();

  await DownloadHistory.updateOne(
    { session: session._id },
    {
      $set: {
        status: session.status,
        downloadedBytes: session.downloadedBytes,
        fileSizeBytes: session.fileSizeBytes,
        completedAt: session.completedAt,
        failureReason: session.failureReason
      }
    }
  );

  return session.toObject();
};

/**
 * Retry/resume an interrupted or failed session (within expiration or re-validating access without unfair double-charge)
 */
const retryOrResumeSession = async ({ sessionId, userId, ipAddress, userAgent }) => {
  const session = await DownloadSession.findOne({ _id: sessionId, user: userId });
  if (!session) {
    throw new ApiError(404, 'Download session not found.');
  }

  const videoEval = await evaluateVideoForDownload({ videoId: session.video, userId });
  if (!videoEval.ok) {
    throw new ApiError(videoEval.statusCode, videoEval.message);
  }

  const resolved = await resolveEffectiveMembership(userId);
  const policy = await getDownloadPolicySettings();

  // If the prior session's quota had been rolled back, re-authorize cleanly
  if (session.quotaRolledBack) {
    return authorizeDownload({
      userId,
      videoId: session.video,
      quality: session.quality,
      explicitDeviceId: session.deviceId,
      deviceName: session.deviceName,
      ipAddress,
      userAgent
    });
  }

  // Extend session window and issue fresh signed token for resume
  const sessionTtlMs =
    Math.max(5, policy.downloadSessionExpiryMinutes || config.downloads.sessionTtlMinutes) * 60 * 1000;
  session.expiresAt = new Date(Date.now() + sessionTtlMs);
  session.status = DOWNLOAD_STATUS.AUTHORIZED;
  session.retryCount += 1;
  session.failureReason = '';

  const signed = signDownloadToken({
    sessionId: session._id,
    userId,
    videoId: session.video,
    ttlSeconds: policy.downloadUrlTtlSeconds || config.downloads.urlTtlSeconds
  });
  session.tokenHash = signed.tokenHash;
  await session.save();

  await DownloadHistory.updateOne(
    { session: session._id },
    { $set: { status: DOWNLOAD_STATUS.AUTHORIZED, failureReason: '' } }
  );

  const quota = await getQuotaSnapshot({ userId, plan: resolved.effectivePlan, policy });

  return {
    resumed: true,
    session: session.toObject(),
    downloadUrl: `/api/downloads/stream/${session._id}?token=${encodeURIComponent(signed.rawToken)}`,
    urlExpiresAt: signed.expiresAt,
    quota
  };
};

/**
 * Fetch user's searchable/filterable download history dashboard
 */
const getUserDownloadHistory = async (
  userId,
  { page = 1, limit = 20, status = 'all', tier = 'all', search = '', fromDate, toDate } = {}
) => {
  const skip = (Math.max(1, Number(page)) - 1) * Math.min(50, Math.max(1, Number(limit)));
  const lim = Math.min(50, Math.max(1, Number(limit)));

  const query = { user: userId, hiddenByUser: false };
  if (status && status !== 'all') query.status = status;
  if (tier && tier !== 'all') query.membershipTier = tier;
  if (search && search.trim()) {
    const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    query.$or = [{ videoTitleSnapshot: regex }, { channelNameSnapshot: regex }];
  }
  if (fromDate || toDate) {
    query.downloadedAt = {};
    if (fromDate) query.downloadedAt.$gte = new Date(fromDate);
    if (toDate) query.downloadedAt.$lte = new Date(toDate);
  }

  const [items, total, completedCount, totalBytesAgg] = await Promise.all([
    DownloadHistory.find(query)
      .populate('video', 'title thumbnailUrl duration visibility allowDownload isDeleted moderationStatus')
      .sort({ downloadedAt: -1 })
      .skip(skip)
      .limit(lim)
      .lean(),
    DownloadHistory.countDocuments(query),
    DownloadHistory.countDocuments({ user: userId, hiddenByUser: false, status: DOWNLOAD_STATUS.COMPLETED }),
    DownloadHistory.aggregate([
      { $match: { user: userId, status: DOWNLOAD_STATUS.COMPLETED } },
      { $group: { _id: null, totalBytes: { $sum: '$downloadedBytes' } } }
    ])
  ]);

  return {
    items,
    total,
    page: Number(page),
    limit: lim,
    summary: {
      completedDownloads: completedCount,
      totalDownloadedBytes: totalBytesAgg[0]?.totalBytes || 0
    }
  };
};

/**
 * Hide an entry from user Downloads view without deleting admin audit logs
 */
const hideUserHistoryEntry = async ({ userId, historyId }) => {
  const updated = await DownloadHistory.findOneAndUpdate(
    { _id: historyId, user: userId },
    { $set: { hiddenByUser: true } },
    { new: true }
  );
  if (!updated) {
    throw new ApiError(404, 'Download history entry not found.');
  }
  return updated.toObject();
};

module.exports = {
  signDownloadToken,
  verifyDownloadToken,
  evaluateVideoForDownload,
  checkDownloadEligibility,
  authorizeDownload,
  validateStreamAccess,
  streamAuthorizedVideo,
  failSessionAndRollback,
  updateDownloadProgress,
  retryOrResumeSession,
  getUserDownloadHistory,
  hideUserHistoryEntry
};
