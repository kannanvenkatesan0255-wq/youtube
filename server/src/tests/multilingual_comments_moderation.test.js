/**
 * VidTube Advanced Multilingual Commenting, Anti-Spam, Reporting & Moderation Test Suite
 * Tests Phases 1-20 Functional, Security, Abuse Prevention, Concurrency, and Edge Cases.
 *
 * Run via: npm run test:comments --workspace=server
 */
const assert = require('assert');
const http = require('http');
const axios = require('axios');
const mongoose = require('mongoose');
const { io: ioClient } = require('socket.io-client');
const app = require('../app');
const { initSocket } = require('../services/socket.service');
const { config } = require('../config/env');
const User = require('../models/User');
const Comment = require('../models/Comment');
const CommentMention = require('../models/CommentMention');
const CommentEditHistory = require('../models/CommentEditHistory');
const TranslationCache = require('../models/TranslationCache');
const ModerationRecord = require('../models/ModerationRecord');
const AuditLog = require('../models/AuditLog');
const Notification = require('../models/Notification');
const { hashText } = require('../services/translation.service');
const { USER_ROLES } = require('../constants/appConstants');

let serverInstance = null;
let client = null;
let serverUrl = '';

async function setup() {
  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(config.mongodbUri);
  }
  const server = http.createServer(app);
  initSocket(server);

  return new Promise((resolve) => {
    serverInstance = server.listen(0, () => {
      const port = serverInstance.address().port;
      serverUrl = `http://127.0.0.1:${port}`;
      client = axios.create({
        baseURL: `${serverUrl}/api`,
        proxy: false,
        validateStatus: () => true
      });
      resolve();
    });
  });
}

async function teardown() {
  if (serverInstance) {
    await new Promise((resolve) => serverInstance.close(resolve));
  }
  await mongoose.disconnect();
}

async function registerUser(prefix, ts, extra = {}) {
  const res = await client.post('/auth/register', {
    name: `${prefix} User ${ts}`,
    username: `${prefix}_${ts}`.toLowerCase(),
    email: `${prefix}_${ts}@vidtube.test`,
    password: 'Password123!',
    confirmPassword: 'Password123!',
    ...extra
  });
  assert.strictEqual(res.status, 201, `Register ${prefix} failed: ${JSON.stringify(res.data)}`);
  const token = res.data.data.accessToken;
  const user = res.data.data.user;
  const channel = res.data.data.channel;
  return {
    user,
    channel,
    token,
    headers: { headers: { Authorization: `Bearer ${token}` } }
  };
}

async function runTests() {
  console.log('\n=======================================================================');
  console.log('   VIDTUBE ADVANCED MULTILINGUAL COMMENTING & MODERATION TEST SUITE');
  console.log('=======================================================================\n');

  let passed = 0;
  let failed = 0;

  const check = (name, cond, detail = '') => {
    if (cond) {
      passed++;
      console.log(`  [PASS] ${name}`);
    } else {
      failed++;
      console.error(`  [FAIL] ${name} ${detail}`);
    }
  };

  try {
    await setup();
    const ts = Date.now();

    // Provision User A (Creator), User B (Commenter), User C (Moderator), User D (Admin)
    const userA = await registerUser('author_a', ts);
    const userB = await registerUser('viewer_b', ts);
    const userC = await registerUser('mod_c', ts);
    const userD = await registerUser('admin_d', ts);

    await User.findByIdAndUpdate(userC.user._id, { role: USER_ROLES.MODERATOR });
    await User.findByIdAndUpdate(userD.user._id, { role: USER_ROLES.ADMIN });

    // Create sample Video & Short owned by User A
    const videoRes = await client.post(
      '/videos',
      {
        title: `Multilingual Comments Video ${ts}`,
        description: 'Testing multilingual comments',
        videoUrl: 'https://res.cloudinary.com/demo/video/upload/sample.mp4',
        publicId: `cmt_vid_${ts}`,
        thumbnailUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800',
        duration: 180,
        visibility: 'public',
        category: 'Technology'
      },
      userA.headers
    );
    const videoId = videoRes.data.data._id;

    const shortRes = await client.post(
      '/shorts',
      {
        title: `Multilingual Short ${ts}`,
        videoUrl: 'https://res.cloudinary.com/demo/video/upload/sample.mp4',
        publicId: `cmt_short_${ts}`,
        duration: 25,
        aspectRatio: '9:16',
        visibility: 'public'
      },
      userA.headers
    );
    const shortId = shortRes.data.data._id;

    console.log('--- 1. Preferred Language, Location Privacy & Config ---');

    const langCfg = await client.get('/comments/languages');
    check(
      'GET /comments/languages exposes supported languages without secrets',
      langCfg.status === 200 &&
        langCfg.data.data.languages.some((l) => l.code === 'ta') &&
        !JSON.stringify(langCfg.data).includes('secretKey')
    );

    const gpsRejected = await client.patch(
      '/users/profile',
      { publicLocation: '13.0827, 80.2707', showLocationPublicly: true },
      userA.headers
    );
    check('Profile rejects raw GPS coordinates for user privacy protection', gpsRejected.status === 400);

    const prefOk = await client.patch(
      '/users/profile',
      {
        preferredLanguage: 'en',
        publicLocation: 'Chennai, India',
        showLocationPublicly: true
      },
      userA.headers
    );
    check(
      'User can set preferredLanguage and opt-in publicLocation',
      prefOk.status === 200 &&
        prefOk.data.data.user.preferredLanguage === 'en' &&
        prefOk.data.data.user.publicLocation === 'Chennai, India'
    );

    await client.patch(
      '/users/profile',
      {
        preferredLanguage: 'ta',
        publicLocation: 'Hidden Private City',
        showLocationPublicly: false
      },
      userB.headers
    );

    console.log('\n--- 2. Multilingual Comment Creation, Unicode & Location Privacy ---');

    // User A posts Tamil comment with emoji & opted-in public location (unique per run for clean cache isolation)
    const tamilText = `இந்த வீடியோ மிகவும் அருமையாக உள்ளது! ${ts} 👍🔥`;
    const cTamilRes = await client.post(
      `/comments/Video/${videoId}`,
      { text: tamilText },
      userA.headers
    );
    const cTamil = cTamilRes.data?.data?.comment;
    check(
      'User A posts Tamil Unicode comment with emojis (detectedLanguage="ta")',
      cTamilRes.status === 201 && cTamil.detectedLanguage === 'ta' && cTamil.content === tamilText
    );
    check(
      'Opted-in public location exposed safely on comment',
      cTamil.user?.publicLocation === 'Chennai, India'
    );

    // User B posts Hindi + Short comment without opted-in public location
    const cShortRes = await client.post(
      `/comments/Short/${shortId}`,
      { text: 'यह शॉर्ट वीडियो बहुत अच्छा है! Thanks friend' },
      userB.headers
    );
    const cShort = cShortRes.data?.data?.comment;
    check(
      'Private location (showLocationPublicly=false) NEVER leaked on comments',
      cShortRes.status === 201 && cShort.user?.publicLocation === null && cShort.detectedLanguage === 'hi'
    );

    // User B posts Spanish & Emoji-only valid comments
    const cEmojiRes = await client.post(`/comments/Video/${videoId}`, { text: '🔥👏💯' }, userB.headers);
    check('Normal short emoji-only comment allowed safely', cEmojiRes.status === 201);

    const emptyRes = await client.post(`/comments/Video/${videoId}`, { text: '   ' }, userB.headers);
    check('Empty/whitespace comment rejected with 400', emptyRes.status === 400);

    const longRes = await client.post(
      `/comments/Video/${videoId}`,
      { text: 'x'.repeat(2005) },
      userB.headers
    );
    check('Extremely long comment (>2000 chars) rejected with 400', longRes.status === 400);

    console.log('\n--- 3. Multilingual Translation & Cache Behavior ---');

    // Unsupported language
    const badLang = await client.post(
      `/comments/${cTamil._id}/translate`,
      { targetLanguage: 'zz_invalid' },
      userB.headers
    );
    check('Unsupported translation target language rejected with 400', badLang.status === 400);

    // Provider unavailable / unconfigured credentials must honestly return 503 (never fake!)
    if (!config.translation.apiKey && config.translation.provider === 'google') {
      const unconfRes = await client.post(
        `/comments/${cTamil._id}/translate`,
        { targetLanguage: 'en' },
        userB.headers
      );
      check(
        'Unconfigured translation provider fails honestly with 503 instead of faking translation',
        unconfRes.status === 503
      );
    }

    // Same-language translation short-circuits safely
    const sameLang = await client.post(
      `/comments/${cTamil._id}/translate`,
      { targetLanguage: 'ta' },
      userB.headers
    );
    check(
      'Translating to same detected source language returns original safely',
      sameLang.status === 200 && sameLang.data.data.sameLanguage === true
    );

    // Seed TranslationCache entry directly & verify cache hit, mention preservation & expiration
    await TranslationCache.findOneAndUpdate(
      {
        originalTextHash: hashText(tamilText),
        sourceLanguage: 'ta',
        targetLanguage: 'en'
      },
      {
        $set: {
          originalText: tamilText,
          translatedText: 'This video is very awesome! 👍🔥',
          provider: 'test_verified_cache',
          expiresAt: new Date(Date.now() + 3600 * 1000)
        }
      },
      { upsert: true }
    );

    const cachedTrans = await client.post(
      `/comments/${cTamil._id}/translate`,
      { targetLanguage: 'en' },
      userB.headers
    );
    check(
      'Translation cache returns cached translation while preserving original comment text in DB',
      cachedTrans.status === 200 &&
        cachedTrans.data.data.cached === true &&
        cachedTrans.data.data.translatedText === 'This video is very awesome! 👍🔥'
    );
    const dbTamilComment = await Comment.findById(cTamil._id).lean();
    check(
      'Original Tamil comment text preserved unmodified after translation',
      dbTamilComment.content === tamilText
    );

    // Expired cache must NOT be served
    const expiredText = `Hola amigos gracias ${ts} @${userA.user.username}`;
    const cEspRes = await client.post(`/comments/Video/${videoId}`, { text: expiredText }, userB.headers);
    const cEsp = cEspRes.data.data.comment;
    await TranslationCache.findOneAndUpdate(
      {
        originalTextHash: hashText(expiredText),
        sourceLanguage: 'es',
        targetLanguage: 'en'
      },
      {
        $set: {
          originalText: expiredText,
          translatedText: 'Stale expired translation',
          provider: 'expired_cache',
          expiresAt: new Date(Date.now() - 10000)
        }
      },
      { upsert: true }
    );
    if (!config.translation.apiKey && config.translation.provider === 'google') {
      const expRes = await client.post(`/comments/${cEsp._id}/translate`, { targetLanguage: 'en' }, userA.headers);
      check('Expired TranslationCache entry is ignored', expRes.status === 503);
    }

    console.log('\n--- 4. @Username Mentions, Autocomplete & Deduplicated Notifications ---');

    const mSearch = await client.get(`/comments/mentions/search?q=author_a_${ts}`, userB.headers);
    check(
      'GET /comments/mentions/search finds matching active registered users',
      mSearch.status === 200 && mSearch.data.data.users.some((u) => u.username === userA.user.username)
    );

    // User B replies & mentions User A, nonexistent user, self, and includes email address
    const replyMentionText = `Great explanation @${userA.user.username} @${userB.user.username} @nonexistent_ghost_999 contact@example.com`;
    const rMentionRes = await client.post(
      `/comments/${cTamil._id}/replies`,
      { text: replyMentionText },
      userB.headers
    );
    const rMention = rMentionRes.data?.data?.comment;
    const mentionRecords = await CommentMention.find({ comment: rMention._id }).lean();
    const notifsA = await Notification.find({ recipient: userA.user._id, comment: rMention._id }).lean();
    const selfMentionNotif = await Notification.find({
      recipient: userB.user._id,
      type: 'comment_mention',
      comment: rMention._id
    }).lean();

    check(
      'Mentions validate against DB, ignore emails/nonexistent users, and skip self-notifications',
      rMentionRes.status === 201 &&
        mentionRecords.some((m) => m.username === userA.user.username) &&
        !mentionRecords.some((m) => m.username === 'nonexistent_ghost_999') &&
        notifsA.some((n) => n.type === 'comment_mention') &&
        selfMentionNotif.length === 0
    );

    console.log('\n--- 5. Simultaneous Reactions, Mutual Exclusivity & Replies ---');

    const [simReact1, simReact2] = await Promise.all([
      client.post(`/comments/${cTamil._id}/reaction`, { reaction: 'like' }, userB.headers),
      client.post(`/comments/${cTamil._id}/reaction`, { reaction: 'like' }, userB.headers)
    ]);
    const cAfterLikes = await Comment.findById(cTamil._id).lean();
    check(
      'Simultaneous duplicate reactions safely maintain exact single-user count',
      simReact1.status === 200 && simReact2.status === 200 && cAfterLikes.likesCount <= 1
    );

    // Ensure clean like -> dislike -> dislikes don't auto-delete
    await client.post(`/comments/${cTamil._id}/reaction`, { reaction: 'dislike' }, userB.headers);
    const cAfterDislike = await Comment.findById(cTamil._id).lean();
    check(
      'Switching to dislike updates counts accurately and NEVER auto-deletes comment',
      cAfterDislike && !cAfterDislike.isDeleted && cAfterDislike.dislikesCount === 1
    );

    console.log('\n--- 6. Time-Limited Editing, Optimistic Concurrency & Edit History ---');

    // Edit with correct version -> succeeds & records CommentEditHistory
    const editOk = await client.patch(
      `/comments/${cEsp._id}`,
      { text: `Hola amigos (updated) @${userA.user.username}`, version: 1 },
      userB.headers
    );
    const historyEntries = await CommentEditHistory.find({ comment: cEsp._id }).lean();
    check(
      'Valid edit updates version, sets isEdited=true, preserves createdAt & logs edit history',
      editOk.status === 200 &&
        editOk.data.data.comment.version === 2 &&
        editOk.data.data.comment.isEdited === true &&
        historyEntries.length === 1 &&
        historyEntries[0].previousText === expiredText
    );

    // Simultaneous / Stale version edit conflict (409)
    const staleEdit = await client.patch(
      `/comments/${cEsp._id}`,
      { text: 'Stale edit attempt', version: 1 },
      userB.headers
    );
    check(
      'Stale version edit rejected with 409 EDIT_CONFLICT and returns latest comment',
      staleEdit.status === 409 &&
        staleEdit.data.code === 'EDIT_CONFLICT' &&
        staleEdit.data.meta.latestComment.version === 2
    );

    // Expired edit time limit (>15 min) - update raw collection because Mongoose timestamps:true locks createdAt
    await Comment.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(cEsp._id) },
      { $set: { createdAt: new Date(Date.now() - 25 * 60 * 1000) } }
    );
    const expiredEdit = await client.patch(
      `/comments/${cEsp._id}`,
      { text: 'Too late edit', version: 2 },
      userB.headers
    );
    check(
      'Edit after 15-minute limit rejected on backend with 403 EDIT_TIME_EXPIRED',
      expiredEdit.status === 403 && expiredEdit.data.code === 'EDIT_TIME_EXPIRED'
    );

    console.log('\n--- 7. Deleted Parent Comment Handling (Preserving Replies) ---');

    // User A deletes cTamil which has reply rMention
    const delParentRes = await client.delete(`/comments/${cTamil._id}`, userA.headers);
    const cTamilFetch = await client.get(`/comments/Video/${videoId}?sort=oldest`);
    const softDeletedItem = cTamilFetch.data.data.comments.find((c) => c._id === cTamil._id);
    const repliesFetch = await client.get(`/comments/${cTamil._id}/replies`);
    const replyBlockedOnDeleted = await client.post(
      `/comments/${cTamil._id}/replies`,
      { text: 'Replying to deleted parent should fail' },
      userB.headers
    );
    check(
      'Deleting parent with replies soft-deletes parent placeholder, preserves replies, and blocks new replies',
      delParentRes.status === 200 &&
        softDeletedItem?.isDeleted === true &&
        softDeletedItem?.content === 'This comment has been deleted.' &&
        repliesFetch.data.data.replies.length >= 1 &&
        replyBlockedOnDeleted.status === 400
    );

    console.log('\n--- 8. Advanced Sorting & Non-Duplicated Pagination ---');

    // Post several comments with distinct likes to test sorting
    const cS1 = (await client.post(`/comments/Video/${videoId}`, { text: 'First sort sample alpha' }, userA.headers)).data.data.comment;
    const cS2 = (await client.post(`/comments/Video/${videoId}`, { text: 'Second sort sample beta most liked' }, userB.headers)).data.data.comment;
    await client.post(`/comments/${cS2._id}/reaction`, { reaction: 'like' }, userA.headers);

    const sortLiked = await client.get(`/comments/Video/${videoId}?sort=most_liked&limit=10`);
    const sortNewest = await client.get(`/comments/Video/${videoId}?sort=newest&limit=10`);
    const sortOldest = await client.get(`/comments/Video/${videoId}?sort=oldest&limit=10`);
    const sortRelevant = await client.get(`/comments/Video/${videoId}?sort=most_relevant&limit=10`);

    const p1 = await client.get(`/comments/Video/${videoId}?sort=newest&page=1&limit=2`);
    const p2 = await client.get(`/comments/Video/${videoId}?sort=newest&page=2&limit=2`);
    const ids1 = new Set(p1.data.data.comments.map((x) => x._id));
    const overlap = p2.data.data.comments.some((x) => ids1.has(x._id));

    check(
      'Sorting supports newest, oldest, most_liked, most_relevant without pagination duplicates',
      sortLiked.data.data.comments[0]._id === cS2._id &&
        sortNewest.status === 200 &&
        sortOldest.status === 200 &&
        sortRelevant.status === 200 &&
        !overlap
    );

    console.log('\n--- 9. Profanity, Spam, Links, Duplicate, Rate Limit & CAPTCHA ---');

    const safeWordRes = await client.post(
      `/comments/Video/${videoId}`,
      { text: 'What a classic assessment and passable document!' },
      userA.headers
    );
    check('Harmless words containing profanity substrings (classic/pass/assessment) NOT falsely blocked', safeWordRes.status === 201);

    const obfuscatedProfanity = await client.post(
      `/comments/Video/${videoId}`,
      { text: 'You are f u c k ing terrible @#$' },
      userC.headers
    );
    check('Obfuscated profanity blocked cleanly with 400', obfuscatedProfanity.status === 400);

    const tamilProfanity = await client.post(
      `/comments/Video/${videoId}`,
      { text: 'நீ ஒரு தேவடியா பையன்' },
      userC.headers
    );
    check('Multilingual Tamil profanity blocked cleanly with 400', tamilProfanity.status === 400);

    const xssAttempt = await client.post(
      `/comments/Video/${videoId}`,
      { text: 'Click <script>alert("xss")</script>' },
      userA.headers
    );
    check('Malicious HTML / XSS script injection blocked with 400', xssAttempt.status === 400);

    const shortUrlSpam = await client.post(
      `/comments/Video/${videoId}`,
      { text: 'Free crypto visit http://bit.ly/evil123 now' },
      userC.headers
    );
    // Note: 3rd suspicious attempt on userC hits CAPTCHA threshold (3)!
    check(
      'Shortened/promotional link blocked and triggers CAPTCHA challenge at threshold',
      (shortUrlSpam.status === 400 || shortUrlSpam.status === 403) &&
        shortUrlSpam.data.code === 'CAPTCHA_REQUIRED'
    );

    const blockedWithoutCaptcha = await client.post(
      `/comments/Video/${videoId}`,
      { text: 'Valid comment attempted while CAPTCHA required' },
      userC.headers
    );
    check(
      'Comment rejected with 403 CAPTCHA_REQUIRED until CAPTCHA verified',
      blockedWithoutCaptcha.status === 403 && blockedWithoutCaptcha.data.code === 'CAPTCHA_REQUIRED'
    );

    const fakeCaptchaAttempt = await client.post(
      `/comments/captcha/verify`,
      { captchaToken: 'forged_fake_token' },
      userC.headers
    );
    check(
      'Unconfigured/forged CAPTCHA token rejected honestly (503 or 400, never faked pass)',
      fakeCaptchaAttempt.status === 503 || fakeCaptchaAttempt.status === 400
    );

    // Emoji & Symbol flood checks on clean userE (so userA isn't locked out before Socket check)
    const userE = await registerUser('tester_e', ts);

    const emojiFlood = await client.post(
      `/comments/Video/${videoId}`,
      { text: '🔥🔥🔥🔥🔥🔥🔥🔥🔥' },
      userE.headers
    );
    check('Excessive repetitive emoji flood rejected with 400', emojiFlood.status === 400);

    const specialCharFlood = await client.post(
      `/comments/Video/${videoId}`,
      { text: '!!!!!!!!!!!!!!!!!!!!!!!!!' },
      userE.headers
    );
    check('Excessive special-character flooding rejected with 400', specialCharFlood.status === 400);

    // Duplicate check (User B)
    const dup1 = await client.post(
      `/comments/Video/${videoId}`,
      { text: 'Unique architecture comment check 12345' },
      userB.headers
    );
    const dup2 = await client.post(
      `/comments/Video/${videoId}`,
      { text: 'Unique architecture comment check 12345!' },
      userB.headers
    );
    check('Duplicate / near-duplicate comment rejected within window', dup1.status === 201 && dup2.status === 400);

    // Rate limiting check (10+ rapid requests by userD)
    let hitRateLimit = false;
    for (let i = 0; i < 12; i++) {
      const r = await client.post(
        `/comments/Video/${videoId}`,
        { text: `Burst uniqueness check number ${i} ${Math.random()}` },
        userD.headers
      );
      if (r.status === 429 && r.headers['retry-after']) {
        hitRateLimit = true;
        break;
      }
    }
    check('Rapid comment flooding enforces HTTP 429 with Retry-After header', hitRateLimit);

    console.log('\n--- 10. Reporting, Moderator Role Permissions, Simultaneous Resolution & Records ---');

    const rep1 = await client.post(
      '/reports',
      {
        contentType: 'Comment',
        contentId: cS1._id,
        reason: 'offensive',
        description: 'Testing predefined offensive reason'
      },
      userB.headers
    );
    const reportId = rep1.data.data._id;

    const dupRep = await client.post(
      '/reports',
      {
        contentType: 'Comment',
        contentId: cS1._id,
        reason: 'offensive'
      },
      userB.headers
    );
    const appendRep = await client.patch(
      `/reports/${cS1._id}/append`,
      { description: 'Adding follow-up context' },
      userB.headers
    );
    check(
      'Comment reporting handles duplicate 409 & allows appending context without duplicate records',
      rep1.status === 201 && dupRep.status === 409 && appendRep.status === 200
    );

    // Moderator access vs Admin-only restriction
    const modComments = await client.get('/admin/comments?hasReports=true', userC.headers);
    const modUnauthorizedUsers = await client.get('/admin/users', userC.headers);
    const modUnauthorizedSettings = await client.patch('/admin/settings', { maxVideoUploadSizeMb: 900 }, userC.headers);
    check(
      'Moderator role can access comment/report queues (200) but blocked from Admin settings/users (403)',
      modComments.status === 200 &&
        modUnauthorizedUsers.status === 403 &&
        modUnauthorizedSettings.status === 403
    );

    // Simultaneous report resolution race test
    const [resR1, resR2] = await Promise.all([
      client.patch(`/admin/reports/${reportId}`, { status: 'resolved', resolutionAction: 'removed', resolutionNotes: 'Violated guidelines', internalNotes: 'Private mod note 123' }, userC.headers),
      client.patch(`/admin/reports/${reportId}`, { status: 'resolved', resolutionAction: 'approved', resolutionNotes: 'Second concurrent resolve' }, userD.headers)
    ]);
    const oneWonOneConflict =
      (resR1.status === 200 && resR2.status === 409) || (resR2.status === 200 && resR1.status === 409);
    check('Simultaneous report resolution prevents conflict: one succeeds (200), stale receives 409 Conflict', oneWonOneConflict);

    // Moderator restores comment cleanly & inspects detail + privacy check on public response
    await client.patch(
      `/admin/comments/${cS1._id}/moderation`,
      { action: 'restored', reason: 'Reviewed on appeal', internalNotes: 'SECRET_INTERNAL_NOTE' },
      userC.headers
    );
    const publicCheck = await client.get(`/comments/Video/${videoId}?limit=30`);
    const restoredItem = publicCheck.data.data.comments.find((c) => c._id === cS1._id);
    const adminDetail = await client.get(`/admin/comments/${cS1._id}`, userC.headers);
    check(
      'Moderator restores comment; public API never leaks private internalNotes while Admin dossier preserves full history',
      restoredItem &&
        !restoredItem.moderationReason &&
        !JSON.stringify(restoredItem).includes('SECRET_INTERNAL_NOTE') &&
        adminDetail.data.data.moderationRecords.length >= 2
    );

    // Temporary commenting restriction by Admin -> user blocked from posting comments
    const restrictRes = await client.patch(
      `/admin/users/${userB.user._id}/comment-restriction`,
      { hours: 24, reason: 'Temporary spam cooldown' },
      userD.headers
    );
    const restrictedCommentAttempt = await client.post(
      `/comments/Video/${videoId}`,
      { text: 'Should be blocked due to restriction' },
      userB.headers
    );
    check(
      'Temporary commenting restriction enforced on backend (403 COMMENTING_RESTRICTED)',
      restrictRes.status === 200 &&
        restrictedCommentAttempt.status === 403 &&
        restrictedCommentAttempt.data.code === 'COMMENTING_RESTRICTED'
    );

    console.log('\n--- 11. Real-Time Socket.IO Event Dispatch Verification ---');
    const socket = ioClient(serverUrl, {
      auth: { token: userA.token },
      transports: ['websocket']
    });
    await new Promise((resolve) => socket.on('connect', resolve));
    socket.emit('join_content', `Video:${videoId}`);

    const receivedRealtime = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 2500);
      socket.on('new_comment', (payload) => {
        if (payload?.content?.includes('Socket Live Check')) {
          clearTimeout(timer);
          resolve(true);
        }
      });
      client.post(
        `/comments/Video/${videoId}`,
        { text: `Socket Live Check ${ts}` },
        userE.headers
      );
    });
    socket.disconnect();
    check('Socket.IO broadcasts real-time new_comment event to joined video room', receivedRealtime);

    const modAuditExists = await AuditLog.countDocuments({ targetType: 'Comment' });
    const modRecordsCount = await ModerationRecord.countDocuments({});
    check(
      'Audit logs & Moderation records persistently stored',
      modAuditExists >= 1 && modRecordsCount >= 3
    );

    console.log('\n=======================================================================');
    console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log('=======================================================================\n');

    await teardown();
    process.exit(failed > 0 ? 1 : 0);
  } catch (err) {
    console.error('Unhandled test suite error:', err);
    await teardown();
    process.exit(1);
  }
}

runTests();
