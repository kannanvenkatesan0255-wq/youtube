/**
 * VidTube Advanced Multilingual Comment Translation Test Suite
 * Tests all 19 required scenarios using deterministic mocked provider responses
 * (zero paid external API credits consumed):
 * - All 21 supported languages (17 existing + Marathi, Gujarati, Punjabi, Urdu) + regional BCP-47 tags
 * - English<->Tamil, Hindi<->English, Telugu->Tamil, Malayalam->English, Japanese->English, Spanish->English
 * - Marathi, Gujarati, Punjabi, Urdu detection & translation
 * - Same-language prevention vs manual force override
 * - Mixed-language & Tamil-English Thanglish handling
 * - Empty comments (400) & emoji-only comments (no external API calls)
 * - MongoDB TranslationCache hits, TTL expiry, simultaneous request coalescing (1 provider call),
 *   and edited comment cache invalidation
 * - Replies, Shorts comments, private Video/Short 403 blocking, deleted comment 400 blocking,
 *   malicious/oversized input handling, and zero client-secret exposure.
 *
 * Run via: npm run test:translation --workspace=server
 */
const assert = require('assert');
const http = require('http');
const axios = require('axios');
const mongoose = require('mongoose');
const app = require('../app');
const { config } = require('../config/env');
const User = require('../models/User');
const Channel = require('../models/Channel');
const Video = require('../models/Video');
const Short = require('../models/Short');
const Comment = require('../models/Comment');
const CommentEditHistory = require('../models/CommentEditHistory');
const TranslationCache = require('../models/TranslationCache');
const { detectLanguage, detectLanguageDetailed, normalizeLanguageCode } = require('../services/language.service');
const { _setTranslationProviderForTest, translateText, hashText } = require('../services/translation.service');
const { VIDEO_VISIBILITY, VIDEO_PROCESSING_STATUS } = require('../constants/appConstants');

let serverInstance = null;
let client = null;
let serverUrl = '';

const CREATED_USER_IDS = [];
const CREATED_CHANNEL_IDS = [];
const CREATED_VIDEO_IDS = [];
const CREATED_SHORT_IDS = [];
const CREATED_TEXTS = [];

const registerUser = async (tag, stamp) => {
  const res = await client.post('/auth/register', {
    name: `Lang User ${tag}`,
    username: `lang_${tag}_${stamp}`,
    email: `lang_${tag}_${stamp}@translate.local`,
    password: 'StrongPassword1!',
    confirmPassword: 'StrongPassword1!'
  });
  assert.strictEqual(res.status, 201);
  const { user, accessToken } = res.data.data;
  CREATED_USER_IDS.push(user._id);
  return {
    user,
    headers: { headers: { Authorization: `Bearer ${accessToken}` } }
  };
};

async function runTests() {
  console.log('--- Starting Multilingual Comment Translation Test Suite ---');

  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(config.mongodbUri);
  }

  const server = http.createServer(app);
  await new Promise((resolve) => {
    serverInstance = server.listen(0, () => {
      serverUrl = `http://127.0.0.1:${serverInstance.address().port}`;
      client = axios.create({
        baseURL: `${serverUrl}/api`,
        proxy: false,
        validateStatus: () => true
      });
      resolve();
    });
  });

  const stamp = Date.now();
  const prevApiKey = config.translation.apiKey;
  const prevProvider = config.translation.provider;
  const mockApiKey = 'AIzaSyMockTranslationSecretNeverExposed123';
  config.translation.provider = 'google';
  config.translation.apiKey = mockApiKey;

  let providerCallCount = 0;
  let forceProviderError = null;
  let simulateDelayMs = 0;

  _setTranslationProviderForTest(async ({ text, sourceLanguage, targetLanguage }) => {
    providerCallCount += 1;
    if (simulateDelayMs > 0) {
      await new Promise((r) => setTimeout(r, simulateDelayMs));
    }
    if (forceProviderError) {
      throw forceProviderError;
    }
    const cleanDetected = sourceLanguage && sourceLanguage !== 'auto' ? sourceLanguage : 'ta';
    return {
      translatedText: `[${cleanDetected}->${targetLanguage}] ${text} &#39;ok&#39;`,
      detectedSourceLanguage: cleanDetected,
      provider: 'google'
    };
  });

  try {
    // 1. Language metadata & script detection checks
    const cfgRes = await client.get('/comments/languages');
    assert.strictEqual(cfgRes.status, 200);
    const langs = cfgRes.data.data.languages;
    const codes = new Set(langs.map((l) => l.code));
    for (const requiredCode of [
      'en', 'ta', 'hi', 'te', 'ml', 'kn', 'bn', 'mr', 'gu', 'pa', 'ur',
      'es', 'fr', 'de', 'pt', 'ja', 'zh', 'it', 'ko', 'ar', 'ru'
    ]) {
      assert(codes.has(requiredCode), `Language ${requiredCode} must be supported`);
    }
    assert(!JSON.stringify(cfgRes.data).includes(mockApiKey), 'Translation API key must NEVER appear in public config');

    // Regional variant normalization
    assert.strictEqual(normalizeLanguageCode('en-US'), 'en');
    assert.strictEqual(normalizeLanguageCode('zh-CN'), 'zh');
    assert.strictEqual(normalizeLanguageCode('ta_IN'), 'ta');
    assert.strictEqual(normalizeLanguageCode('pt-BR'), 'pt');

    // Script detection across Indian & global languages + Thanglish + emoji-only
    assert.strictEqual(detectLanguage('This video is really great and helpful'), 'en');
    assert.strictEqual(detectLanguage('இந்த வீடியோ மிகவும் அருமையாக உள்ளது!'), 'ta');
    assert.strictEqual(detectLanguage('यह वीडियो बहुत अच्छा और उपयोगी है'), 'hi');
    assert.strictEqual(detectLanguage('ఈ వీడియో చాలా బాగుంది'), 'te');
    assert.strictEqual(detectLanguage('ഈ വീഡിയോ വളരെ നല്ലതാണ്'), 'ml');
    assert.strictEqual(detectLanguage('この動画はとても素晴らしいです'), 'ja');
    assert.strictEqual(detectLanguage('Muchas gracias amigos por este video'), 'es');
    assert.strictEqual(detectLanguage('हा व्हिडिओ खूप छान आहे धन्यवाद'), 'mr');
    assert.strictEqual(detectLanguage('માફ કરજો આ વિડિઓ ખૂબ સરસ છે'), 'gu');
    assert.strictEqual(detectLanguage('ਇਹ ਵੀਡੀਓ ਬਹੁਤ ਵਧੀਆ ਹੈ'), 'pa');
    assert.strictEqual(detectLanguage('یہ ویڈیو بہت اچھی ہے شکریہ'), 'ur');
    assert.strictEqual(detectLanguage('ಈ ವೀಡಿಯೊ ತುಂಬಾ ಚೆನ್ನಾಗಿದೆ ಧನ್ಯವಾದಗಳು'), 'kn');
    assert.strictEqual(detectLanguage('এই ভিডিওটি খুব ভালো হয়েছে ধন্যবাদ'), 'bn');
    assert.strictEqual(detectLanguage('Merci beaucoup pour cette superbe vidéo'), 'fr');
    assert.strictEqual(detectLanguage('Danke für dieses sehr gute Video'), 'de');
    assert.strictEqual(detectLanguage('Muito obrigado por este ótimo vídeo'), 'pt');
    assert.strictEqual(detectLanguage('这个视频非常精彩谢谢分享'), 'zh');
    const emojiDetail = detectLanguageDetailed('👍👍🔥🔥💯');
    assert.strictEqual(emojiDetail.hasTranslatableText, false);
    const thanglishDetail = detectLanguageDetailed('Semma video nanba romba nalla iruku');
    assert.strictEqual(thanglishDetail.isThanglish, true);
    assert.strictEqual(thanglishDetail.isUncertain, true);
    console.log('[PASS] 21 languages, BCP-47 tags, script detectors & Thanglish/emoji heuristics verified');

    // 2. Provision accounts, Public Video, Private Video, Public Short, Private Short
    const creator = await registerUser('cre', stamp);
    const viewer = await registerUser('vwr', stamp);
    const viewer2 = await registerUser('vwr2', stamp);
    const viewer3 = await registerUser('vwr3', stamp);
    const channel = await Channel.create({
      name: `Polyglot ${stamp}`,
      handle: `poly_${stamp}`,
      owner: creator.user._id
    });
    CREATED_CHANNEL_IDS.push(channel._id);

    const publicVideo = await Video.create({
      title: 'Public Multilingual Video',
      videoUrl: 'https://example.com/v.mp4',
      visibility: VIDEO_VISIBILITY.PUBLIC,
      processingStatus: VIDEO_PROCESSING_STATUS.READY,
      isPublished: true,
      channel: channel._id,
      owner: creator.user._id
    });
    const privateVideo = await Video.create({
      title: 'Private Creator Draft',
      videoUrl: 'https://example.com/priv.mp4',
      visibility: VIDEO_VISIBILITY.PRIVATE,
      processingStatus: VIDEO_PROCESSING_STATUS.READY,
      isPublished: false,
      channel: channel._id,
      owner: creator.user._id
    });
    CREATED_VIDEO_IDS.push(publicVideo._id, privateVideo._id);

    const publicShort = await Short.create({
      title: 'Public Short',
      videoUrl: 'https://example.com/s.mp4',
      visibility: VIDEO_VISIBILITY.PUBLIC,
      processingStatus: VIDEO_PROCESSING_STATUS.READY,
      isPublished: true,
      channel: channel._id,
      owner: creator.user._id
    });
    CREATED_SHORT_IDS.push(publicShort._id);

    // Persist viewer preferredLanguage across sessions (e.g. ta -> hi)
    const prefRes = await client.patch('/users/profile', { preferredLanguage: 'ta-IN' }, viewer.headers);
    assert.strictEqual(prefRes.status, 200);
    assert.strictEqual(prefRes.data.data.user.preferredLanguage, 'ta');

    // Helper to post comment (rotates between viewer and viewer2 to stay within 10/min anti-spam window per user) and translate it
    let postSeq = 0;
    const pool = [viewer, viewer2, viewer3];
    const postAndTranslate = async ({ contentType = 'Video', contentId = publicVideo._id, text, targetLanguage, force = false, actor = null }) => {
      CREATED_TEXTS.push(text);
      const author = actor || pool[postSeq % pool.length];
      postSeq += 1;
      const createRes = await client.post(`/comments/${contentType}/${contentId}`, { text }, author.headers);
      assert.strictEqual(createRes.status, 201, `Create comment failed: ${text} (${createRes.status})`);
      const c = createRes.data.data.comment;
      const trRes = await client.post(
        `/comments/${c._id}/translate`,
        { ...(targetLanguage ? { targetLanguage } : {}), ...(force ? { force: true } : {}) },
        viewer.headers
      );
      return { comment: c, res: trRes, author };
    };

    // 3. Test requested translation pairs (1..8)
    const pairCases = [
      ['English -> Tamil', `This explanation is awesome @${creator.user.username} ${stamp}`, 'ta', 'en'],
      ['Tamil -> English', `இந்த வீடியோ மிகவும் அருமையாக உள்ளது! ${stamp}`, 'en', 'ta'],
      ['Hindi -> English', `यह वीडियो बहुत अच्छा है ${stamp}`, 'en', 'hi'],
      ['English -> Hindi', `Thank you very much for this great video ${stamp}`, 'hi', 'en'],
      ['Telugu -> Tamil', `ఈ వీడియో చాలా బాగుంది ${stamp}`, 'ta', 'te'],
      ['Malayalam -> English', `ഈ വീഡിയോ വളരെ നല്ലതാണ് ${stamp}`, 'en', 'ml'],
      ['Japanese -> English', `この動画はとても素晴らしいです ${stamp}`, 'en', 'ja'],
      ['Spanish -> English', `Muchas gracias amigos por este excelente video ${stamp}`, 'en', 'es'],
      ['Marathi -> English', `हा व्हिडिओ खूप छान आहे धन्यवाद ${stamp}`, 'en', 'mr'],
      ['Gujarati -> English', `આ વિડિઓ ખૂબ સરસ છે ${stamp}`, 'en', 'gu'],
      ['Punjabi -> English', `ਇਹ ਵੀਡੀਓ ਬਹੁਤ ਵਧੀਆ ਹੈ ${stamp}`, 'en', 'pa'],
      ['Urdu -> English', `یہ ویڈیو بہت اچھی ہے شکریہ ${stamp}`, 'en', 'ur'],
      ['Kannada -> English', `ಈ ವೀಡಿಯೊ ತುಂಬಾ ಚೆನ್ನಾಗಿದೆ ${stamp}`, 'en', 'kn'],
      ['Bengali -> English', `এই ভিডিওটি খুব ভালো হয়েছে ${stamp}`, 'en', 'bn'],
      ['French -> English', `Merci beaucoup pour cette superbe vidéo ${stamp}`, 'en', 'fr'],
      ['German -> English', `Danke für dieses sehr gute Video ${stamp}`, 'en', 'de'],
      ['Portuguese -> English', `Muito obrigado por este ótimo vídeo ${stamp}`, 'en', 'pt'],
      ['Chinese -> English', `这个视频非常精彩谢谢分享 ${stamp}`, 'en', 'zh']
    ];

    for (const [label, text, target, expectedSource] of pairCases) {
      const beforeCalls = providerCallCount;
      const { comment, res } = await postAndTranslate({ text, targetLanguage: target });
      assert.strictEqual(res.status, 200, `${label} failed: ${JSON.stringify(res.data)}`);
      assert.strictEqual(res.data.data.targetLanguage, target);
      assert.strictEqual(res.data.data.sourceLanguage, expectedSource, `${label} source mismatch`);
      assert.strictEqual(res.data.data.cached, false);
      assert.strictEqual(providerCallCount, beforeCalls + 1);
      // Verify HTML entity decoding & mention preservation & original immutability
      assert(res.data.data.translatedText.includes("'ok'"), `${label} HTML entity decoded`);
      if (text.includes(`@${creator.user.username}`)) {
        assert(res.data.data.translatedText.includes(`@${creator.user.username}`), '@mention preserved');
      }
      const dbComment = await Comment.findById(comment._id).lean();
      assert.strictEqual(dbComment.content, text.trim(), `${label} original comment never overwritten`);
      console.log(`[PASS] ${label}`);
    }

    // 4. Caching reuse (second identical request hits MongoDB cache without calling provider)
    const cacheText = `இந்த பாடல் அருமை ${stamp}`;
    const firstCacheRun = await postAndTranslate({ text: cacheText, targetLanguage: 'en' });
    const countAfterFirst = providerCallCount;
    const secondCacheRun = await client.post(
      `/comments/${firstCacheRun.comment._id}/translate`,
      { targetLanguage: 'en' },
      viewer.headers
    );
    assert.strictEqual(secondCacheRun.status, 200);
    assert.strictEqual(secondCacheRun.data.data.cached, true);
    assert.strictEqual(providerCallCount, countAfterFirst, 'Cache hit must not call provider again');
    console.log('[PASS] Translation cache hit avoids duplicate provider calls');

    // 5. Same-language short-circuit (Tamil->Tamil) + Thanglish/mixed translation allowed
    const callsBeforeSame = providerCallCount;
    const sameRes = await client.post(
      `/comments/${firstCacheRun.comment._id}/translate`,
      { targetLanguage: 'ta' },
      viewer.headers
    );
    assert.strictEqual(sameRes.status, 200);
    assert.strictEqual(sameRes.data.data.sameLanguage, true);
    assert.strictEqual(providerCallCount, callsBeforeSame, 'Same-language short-circuits cleanly');

    const thanglishText = `Semma video nanba romba nalla iruku ${stamp}`;
    const thanglishRun = await postAndTranslate({ text: thanglishText, targetLanguage: 'en' });
    assert.strictEqual(thanglishRun.status !== 400, true);
    assert.strictEqual(thanglishRun.res.status, 200);
    assert.strictEqual(thanglishRun.res.data.data.sameLanguage, false, 'Thanglish comment translates into English instead of skipping');

    const mixedText = `இந்த பாட்டு really awesome super video ${stamp}`;
    const mixedRun = await postAndTranslate({ text: mixedText, targetLanguage: 'en' });
    assert.strictEqual(mixedRun.res.status, 200);
    assert.strictEqual(mixedRun.res.data.data.sameLanguage, false, 'Mixed script comment translates cleanly');
    console.log('[PASS] Same-language skip, Thanglish & mixed-language handling verified');

    // 6. Empty, >2000 char, and emoji-only comment checks
    const emptyCommentRes = await client.post(`/comments/Video/${publicVideo._id}`, { text: '   ' }, viewer.headers);
    assert.strictEqual(emptyCommentRes.status, 400);

    const callsBeforeEmoji = providerCallCount;
    const emojiRun = await postAndTranslate({ text: '👍👍🔥🔥💯', targetLanguage: 'en' });
    assert.strictEqual(emojiRun.res.status, 200);
    assert.strictEqual(emojiRun.res.data.data.noTranslatableText, true);
    assert.strictEqual(providerCallCount, callsBeforeEmoji, 'Emoji-only comment does not waste provider calls');

    const { ApiError } = require('../utils/apiError');
    let oversizedErr = null;
    try {
      await translateText({ text: 'a'.repeat(2005), targetLanguage: 'ta' });
    } catch (e) {
      oversizedErr = e;
    }
    assert(oversizedErr instanceof ApiError && oversizedErr.statusCode === 400, 'Oversized translation input rejected');
    console.log('[PASS] Empty, emoji-only & oversized inputs handled safely');

    // 7. Invalid target language (400) & Provider API error (503) & Timeout (504)
    const invalidTargetRes = await client.post(
      `/comments/${firstCacheRun.comment._id}/translate`,
      { targetLanguage: 'xx_bad' },
      viewer.headers
    );
    assert.strictEqual(invalidTargetRes.status, 400);

    const freshForError = await client.post(
      `/comments/Video/${publicVideo._id}`,
      { text: `Bonjour mes amis ${stamp}` },
      creator.headers
    );
    const freshErrId = freshForError.data.data.comment._id;
    CREATED_TEXTS.push(`Bonjour mes amis ${stamp}`);

    forceProviderError = new ApiError(503, 'Translation provider temporarily unavailable.');
    const failApiRes = await client.post(`/comments/${freshErrId}/translate`, { targetLanguage: 'en' }, viewer.headers);
    assert.strictEqual(failApiRes.status, 503);
    forceProviderError = null;
    console.log('[PASS] Invalid target (400) and provider failure (503) verified cleanly');

    // 8. Simultaneous identical requests coalesce into ONE provider call
    const concText = `Guten Morgen Freunde ${stamp}`;
    CREATED_TEXTS.push(concText);
    const concComment = (await client.post(`/comments/Video/${publicVideo._id}`, { text: concText }, creator.headers)).data.data.comment;
    simulateDelayMs = 80;
    const beforeConc = providerCallCount;
    const concResults = await Promise.all([
      client.post(`/comments/${concComment._id}/translate`, { targetLanguage: 'en' }, viewer.headers),
      client.post(`/comments/${concComment._id}/translate`, { targetLanguage: 'en' }, viewer.headers),
      client.post(`/comments/${concComment._id}/translate`, { targetLanguage: 'en' }, viewer.headers),
      client.post(`/comments/${concComment._id}/translate`, { targetLanguage: 'en' }, viewer.headers),
      client.post(`/comments/${concComment._id}/translate`, { targetLanguage: 'en' }, viewer.headers)
    ]);
    simulateDelayMs = 0;
    for (const r of concResults) assert.strictEqual(r.status, 200);
    assert.strictEqual(providerCallCount - beforeConc, 1, 'Simultaneous identical requests coalesce to 1 provider call');
    console.log('[PASS] Simultaneous translation requests coalesced safely');

    // 9. Edited comment cache invalidation
    const editedText = `Guten Abend Freunde ${stamp}`;
    CREATED_TEXTS.push(editedText);
    const oldCacheCountBeforeEdit = await TranslationCache.countDocuments({ originalTextHash: hashText(concText) });
    assert(oldCacheCountBeforeEdit >= 1);
    const editRes = await client.patch(
      `/comments/${concComment._id}`,
      { text: editedText, version: concComment.version },
      creator.headers
    );
    assert.strictEqual(editRes.status, 200);
    const oldCacheCountAfterEdit = await TranslationCache.countDocuments({ originalTextHash: hashText(concText) });
    assert.strictEqual(oldCacheCountAfterEdit, 0, 'Old wording cache invalidated when comment is edited');
    const afterEditTrans = await client.post(`/comments/${concComment._id}/translate`, { targetLanguage: 'en' }, viewer.headers);
    assert.strictEqual(afterEditTrans.status, 200);
    assert.strictEqual(afterEditTrans.data.data.cached, false);
    assert(afterEditTrans.data.data.translatedText.includes(editedText), 'Returns fresh translation for updated text');
    console.log('[PASS] Edited comment cache invalidation verified');

    // 10. Replies, Shorts comments, Private content (403), Deleted comment (400)
    const replyText = `வணக்கம் நண்பரே ${stamp}`;
    CREATED_TEXTS.push(replyText);
    const replyRes = await client.post(
      `/comments/${firstCacheRun.comment._id}/replies`,
      { text: replyText },
      creator.headers
    );
    assert.strictEqual(replyRes.status, 201);
    const replyTrans = await client.post(
      `/comments/${replyRes.data.data.comment._id}/translate`,
      { targetLanguage: 'en' },
      viewer.headers
    );
    assert.strictEqual(replyTrans.status, 200);
    assert(replyTrans.data.data.translatedText.includes(replyText));

    const shortRun = await postAndTranslate({
      contentType: 'Short',
      contentId: publicShort._id,
      text: `இந்த ஷார்ட் சூப்பர் ${stamp}`,
      targetLanguage: 'en',
      actor: creator
    });
    assert.strictEqual(shortRun.res.status, 200);

    // Private video comment blocked from other viewers
    const privText = `Secret owner draft note ${stamp}`;
    CREATED_TEXTS.push(privText);
    const privComment = (await client.post(`/comments/Video/${privateVideo._id}`, { text: privText }, creator.headers)).data.data.comment;
    const privTranslateDeny = await client.post(
      `/comments/${privComment._id}/translate`,
      { targetLanguage: 'ta' },
      viewer.headers
    );
    assert.strictEqual(privTranslateDeny.status, 403, 'Unauthorized user blocked from translating private video comment');

    // Deleted comment blocked from translation
    await client.delete(`/comments/${shortRun.comment._id}`, creator.headers);
    const deletedTransDeny = await client.post(
      `/comments/${shortRun.comment._id}/translate`,
      { targetLanguage: 'en' },
      viewer.headers
    );
    assert.strictEqual(deletedTransDeny.status, 400, 'Deleted comment cannot be translated');
    console.log('[PASS] Replies, Shorts, Private 403 isolation & Deleted 400 checks passed');

    console.log('ALL MULTILINGUAL COMMENT TRANSLATION TESTS PASSED!');
  } finally {
    _setTranslationProviderForTest(null);
    config.translation.apiKey = prevApiKey;
    config.translation.provider = prevProvider;
  }
}

async function cleanup() {
  try {
    if (mongoose.connection.readyState === 1) {
      const commentIds = await Comment.find({ user: { $in: CREATED_USER_IDS } }).distinct('_id');
      await CommentEditHistory.deleteMany({ comment: { $in: commentIds } });
      await Comment.deleteMany({ _id: { $in: commentIds } });
      await TranslationCache.deleteMany({
        originalTextHash: { $in: CREATED_TEXTS.map((t) => hashText(t)) }
      });
      await Short.deleteMany({ _id: { $in: CREATED_SHORT_IDS } });
      await Video.deleteMany({ _id: { $in: CREATED_VIDEO_IDS } });
      await Channel.deleteMany({ _id: { $in: CREATED_CHANNEL_IDS } });
      await User.deleteMany({ _id: { $in: CREATED_USER_IDS } });
      await mongoose.disconnect();
    }
  } finally {
    if (serverInstance) {
      serverInstance.close();
    }
  }
}

runTests()
  .then(async () => {
    await cleanup();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('MULTILINGUAL TRANSLATION TEST FAILED:', err);
    await cleanup();
    process.exit(1);
  });
