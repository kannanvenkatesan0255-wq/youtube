/**
 * VidTube Custom HTML5 Player Backend Integration Tests
 * Verifies configurable completion percentage, anti-seek-cheat guard,
 * sticky completed state without accidental overwrite, duplicate completion
 * analytics protection, short session filtering, subtitles exposure, and autoplay persistence.
 * Run via: npm run test:player --workspace=server
 */
const assert = require('assert');
const axios = require('axios');
const mongoose = require('mongoose');
const app = require('../app');
const { config } = require('../config/env');
const User = require('../models/User');
const Channel = require('../models/Channel');
const Video = require('../models/Video');
const WatchHistory = require('../models/WatchHistory');
const AnalyticsEvent = require('../models/AnalyticsEvent');

const CREATED_USER_IDS = [];
const CREATED_CHANNEL_IDS = [];
const CREATED_VIDEO_IDS = [];

async function runTests() {
  let server;
  try {
    console.log('\n===============================================================');
    console.log('   VIDTUBE CUSTOM VIDEO PLAYER BACKEND & PROGRESS TEST SUITE');
    console.log('===============================================================\n');

    await mongoose.connect(config.mongodbUri);

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const port = server.address().port;
    const client = axios.create({
      baseURL: `http://127.0.0.1:${port}/api`,
      proxy: false,
      validateStatus: () => true
    });

    const stamp = Date.now();
    const creatorReg = await client.post('/auth/register', {
      name: 'Player Creator',
      username: `plcre_${stamp}`,
      email: `plcre_${stamp}@vidtube.test`,
      password: 'Password@2026',
      confirmPassword: 'Password@2026'
    });
    assert.strictEqual(creatorReg.status, 201);
    CREATED_USER_IDS.push(creatorReg.data.data.user._id);
    CREATED_CHANNEL_IDS.push(creatorReg.data.data.channel._id);

    const viewerReg = await client.post('/auth/register', {
      name: 'Player Viewer',
      username: `plview_${stamp}`,
      email: `plview_${stamp}@vidtube.test`,
      password: 'Password@2026',
      confirmPassword: 'Password@2026'
    });
    assert.strictEqual(viewerReg.status, 201);
    const viewerId = viewerReg.data.data.user._id;
    const viewerHeaders = { headers: { Authorization: `Bearer ${viewerReg.data.data.accessToken}` } };
    CREATED_USER_IDS.push(viewerId);
    CREATED_CHANNEL_IDS.push(viewerReg.data.data.channel._id);

    // Create sample video with WebVTT subtitle tracks and preview sprite metadata
    const vid = await Video.create({
      title: `Custom HTML5 Player Test Video ${stamp}`,
      description: 'Testing custom HTML5 player progress & completion',
      videoUrl: 'https://res.cloudinary.com/demo/video/upload/elephants.mp4',
      thumbnailUrl: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
      duration: 600,
      visibility: 'public',
      processingStatus: 'ready',
      channel: creatorReg.data.data.channel._id,
      owner: creatorReg.data.data.user._id,
      subtitles: [
        { language: 'en', label: 'English', url: 'https://example.com/en.vtt', isDefault: true },
        { language: 'ta', label: 'Tamil', url: 'https://example.com/ta.vtt', isDefault: false }
      ],
      previewThumbnails: {
        spriteUrl: 'https://example.com/sprite.jpg',
        intervalSeconds: 10,
        width: 160,
        height: 90,
        columns: 10
      }
    });
    CREATED_VIDEO_IDS.push(vid._id);

    // 1. Playback info returns subtitles, preview thumbnails & completionThresholdPercent
    const pbRes = await client.get(`/videos/${vid._id}/playback`, viewerHeaders);
    assert.strictEqual(pbRes.status, 200);
    assert.strictEqual(pbRes.data.data.subtitles.length, 2);
    assert.strictEqual(pbRes.data.data.subtitles[0].language, 'en');
    assert.strictEqual(pbRes.data.data.previewThumbnails.spriteUrl, 'https://example.com/sprite.jpg');
    assert.strictEqual(pbRes.data.data.completionThresholdPercent, config.playback.completionThresholdPercent);
    console.log('[PASS] Playback metadata returns subtitles, preview sprite info & configurable completion threshold');

    // 2. Very short invalid session (< 3s) does not pollute WatchHistory
    const shortRes = await client.post(
      `/videos/${vid._id}/progress`,
      { progress: 1, duration: 600, cumulativeWatchedSeconds: 1 },
      viewerHeaders
    );
    assert.strictEqual(shortRes.status, 200);
    assert.strictEqual(shortRes.data.data.ignoredShortSession, true);
    const shortCheck = await WatchHistory.findOne({ user: viewerId, video: vid._id });
    assert.strictEqual(shortCheck, null, 'Short < 3s session did not create WatchHistory record');
    console.log('[PASS] Ultra-short session (<3s) ignored cleanly without creating WatchHistory');

    // 3. Seek directly to end (seekedToEnd: true OR tiny cumulativeWatchedSeconds) MUST NOT mark completed
    const cheatRes1 = await client.post(
      `/videos/${vid._id}/progress`,
      { progress: 580, duration: 600, cumulativeWatchedSeconds: 4, seekedToEnd: true },
      viewerHeaders
    );
    assert.strictEqual(cheatRes1.status, 200);
    assert.strictEqual(cheatRes1.data.data.completed, false, 'seekedToEnd blocked false completion');

    const cheatRes2 = await client.post(
      `/videos/${vid._id}/progress`,
      { progress: 560, duration: 600, cumulativeWatchedSeconds: 12 },
      viewerHeaders
    );
    assert.strictEqual(cheatRes2.status, 200);
    assert.strictEqual(cheatRes2.data.data.completed, false, 'Low cumulative watch time blocked false completion');
    console.log('[PASS] Anti-seek completion guard blocks marking completed when seeking straight to the end');

    // 4. Genuine watch >= 90% marks completed and records completion analytics ONCE
    const completeRes1 = await client.post(
      `/videos/${vid._id}/progress`,
      { progress: 545, duration: 600, cumulativeWatchedSeconds: 510, seekedToEnd: false },
      viewerHeaders
    );
    assert.strictEqual(completeRes1.status, 200);
    assert.strictEqual(completeRes1.data.data.completed, true);
    assert(completeRes1.data.data.completedAt, 'completedAt timestamp recorded');

    // Replay / repeated complete ping does NOT emit duplicate completion analytics event or erase completed state
    const completeRes2 = await client.post(
      `/videos/${vid._id}/progress`,
      { progress: 2, duration: 600, cumulativeWatchedSeconds: 515 },
      viewerHeaders
    );
    assert.strictEqual(completeRes2.status, 200);
    assert.strictEqual(completeRes2.data.data.completed, true, 'Completed state remains sticky');
    assert.strictEqual(
      completeRes2.data.data.progress,
      545,
      'Completed watch position was NOT overwritten by short 2s restart ping'
    );

    // Wait briefly for fire-and-forget analytics event flush
    await new Promise((r) => setTimeout(r, 150));
    const completionEvents = await AnalyticsEvent.countDocuments({
      contentId: vid._id,
      viewer: viewerId,
      eventType: 'completion'
    });
    assert.strictEqual(completionEvents, 1, 'Completion analytics event recorded exactly once (no duplicates)');
    console.log('[PASS] Completion tracked at 90% threshold, sticky across replays & deduplicated in analytics');

    // 5. Autoplay preference persistence on User profile
    assert.strictEqual(viewerReg.data.data.user.autoplayNext, true, 'Default autoplayNext is true');
    const prefUpdate = await client.patch(
      '/users/profile',
      { autoplayNext: false },
      viewerHeaders
    );
    assert.strictEqual(prefUpdate.status, 200);
    assert.strictEqual(prefUpdate.data.data.user.autoplayNext, false);

    const meRes = await client.get('/auth/me', viewerHeaders);
    assert.strictEqual(meRes.data.data.user.autoplayNext, false, 'autoplayNext persisted in MongoDB');
    console.log('[PASS] User autoplayNext preference persisted across API sessions');

    // 6. Cross-user privacy: another user cannot read viewer's progress
    const creatorProgGet = await client.get(`/videos/${vid._id}/progress`, {
      headers: { Authorization: `Bearer ${creatorReg.data.data.accessToken}` }
    });
    assert.strictEqual(creatorProgGet.status, 200);
    assert.strictEqual(creatorProgGet.data.data.hasHistory, false, 'Watch history isolated per user');
    console.log('[PASS] Watch progress strictly isolated per authenticated user');

    console.log('\nALL CUSTOM VIDEO PLAYER BACKEND TESTS PASSED!\n');
  } finally {
    await Promise.all([
      WatchHistory.deleteMany({ video: { $in: CREATED_VIDEO_IDS } }),
      AnalyticsEvent.deleteMany({ contentId: { $in: CREATED_VIDEO_IDS } }),
      Video.deleteMany({ _id: { $in: CREATED_VIDEO_IDS } }),
      Channel.deleteMany({ _id: { $in: CREATED_CHANNEL_IDS } }),
      User.deleteMany({ _id: { $in: CREATED_USER_IDS } })
    ]);
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('PLAYER TEST FAILURE:', err);
  process.exit(1);
});
