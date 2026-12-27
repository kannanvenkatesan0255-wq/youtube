/**
 * Multilingual Comment Translation Service
 * Integrates configurable real translation providers with MongoDB TTL caching,
 * request validation, mention preservation, timeout protection, and honest error handling.
 */
const crypto = require('crypto');
const TranslationCache = require('../models/TranslationCache');
const { config } = require('../config/env');
const { ApiError } = require('../utils/apiError');
const {
  detectLanguage,
  detectLanguageDetailed,
  normalizeLanguageCode,
  isSupportedLanguage
} = require('./language.service');
const { COMMENT_CONFIG } = require('../constants/appConstants');
const { logger } = require('../utils/logger');

let testProviderOverride = null;
const inFlightTranslations = new Map();

/**
 * Set deterministic mock translation handler in automated tests only
 */
const _setTranslationProviderForTest = (fn) => {
  testProviderOverride = fn;
};

/**
 * Decode common HTML entities occasionally returned by Google Translate REST API v2
 */
const decodeHtmlEntities = (str) => {
  if (!str || typeof str !== 'string') return str;
  return str
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
};

/**
 * Compute SHA-256 cache key hash for original text
 */
const hashText = (text) => {
  return crypto.createHash('sha256').update(text.trim()).digest('hex');
};

/**
 * Mask @mentions as opaque placeholders before external translation
 * so @usernames are never altered or translated.
 */
const maskMentions = (text) => {
  const mentions = [];
  const maskedText = text.replace(/(^|[\s([{"'])@([a-zA-Z0-9_]{3,30})\b/g, (match, prefix, username) => {
    const idx = mentions.length;
    mentions.push(`@${username}`);
    return `${prefix}__VTMNT_${idx}__`;
  });
  return { maskedText, mentions };
};

const unmaskMentions = (translatedText, mentions) => {
  let result = translatedText;
  mentions.forEach((mention, idx) => {
    // Allow optional spaces inserted by external translators around underscores/tokens
    const pattern = new RegExp(`__\\s*VTMNT_\\s*${idx}\\s*__`, 'gi');
    result = result.replace(pattern, mention);
  });
  return result;
};

/**
 * Execute provider request with AbortController timeout
 */
const fetchWithTimeout = async (url, options = {}, timeoutMs = config.translation.timeoutMs) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    return response;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new ApiError(504, 'Translation request timed out. Please try again.');
    }
    throw new ApiError(503, `Translation provider unreachable: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Call configured external translation provider
 */
const callProviderTranslate = async ({ text, sourceLanguage, targetLanguage }) => {
  if (testProviderOverride) {
    return await testProviderOverride({ text, sourceLanguage, targetLanguage });
  }

  const provider = config.translation.provider;

  if (provider === 'google') {
    const apiKey = config.translation.apiKey;
    if (!apiKey) {
      throw new ApiError(
        503,
        'Translation provider (Google Translate) credentials are not configured on the server.'
      );
    }

    const url = `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(apiKey)}`;
    const body = {
      q: text,
      target: targetLanguage,
      format: 'text'
    };
    if (sourceLanguage && sourceLanguage !== 'auto' && sourceLanguage !== 'und') {
      body.source = sourceLanguage;
    }

    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    const data = await res.json().catch(() => ({}));
    if (res.status === 429) {
      throw new ApiError(429, 'Translation provider rate limit reached. Please retry shortly.');
    }
    if (res.status === 400) {
      throw new ApiError(400, data?.error?.message || 'Unsupported language pair for translation.');
    }
    if (!res.ok) {
      throw new ApiError(502, data?.error?.message || 'Translation provider returned an error.');
    }

    const item = data?.data?.translations?.[0];
    if (!item?.translatedText) {
      throw new ApiError(502, 'Translation provider returned an empty translation.');
    }

    return {
      translatedText: decodeHtmlEntities(item.translatedText),
      detectedSourceLanguage: item.detectedSourceLanguage || sourceLanguage,
      provider: 'google'
    };
  }

  if (provider === 'deepl') {
    const apiKey = config.translation.apiKey;
    if (!apiKey) {
      throw new ApiError(
        503,
        'Translation provider (DeepL) API key is not configured on the server.'
      );
    }

    const endpoint = apiKey.endsWith(':fx')
      ? 'https://api-free.deepl.com/v2/translate'
      : 'https://api.deepl.com/v2/translate';

    const params = new URLSearchParams();
    params.append('text', text);
    params.append('target_lang', targetLanguage.toUpperCase());
    if (sourceLanguage && sourceLanguage !== 'auto' && sourceLanguage !== 'und') {
      params.append('source_lang', sourceLanguage.toUpperCase());
    }

    const res = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `DeepL-Auth-Key ${apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString()
    });

    const data = await res.json().catch(() => ({}));
    if (res.status === 429 || res.status === 456) {
      throw new ApiError(429, 'DeepL translation quota or rate limit exceeded.');
    }
    if (res.status === 400) {
      throw new ApiError(400, data?.message || 'Unsupported language pair for translation.');
    }
    if (!res.ok) {
      throw new ApiError(502, data?.message || 'DeepL translation service error.');
    }

    const item = data?.translations?.[0];
    if (!item?.text) {
      throw new ApiError(502, 'DeepL returned an empty translation.');
    }

    return {
      translatedText: item.text,
      detectedSourceLanguage: item.detected_source_language?.toLowerCase() || sourceLanguage,
      provider: 'deepl'
    };
  }

  if (provider === 'libretranslate') {
    const baseUrl = config.translation.libreTranslateUrl;
    if (!baseUrl) {
      throw new ApiError(
        503,
        'Translation provider (LibreTranslate) URL is not configured on the server.'
      );
    }

    const endpoint = `${baseUrl.replace(/\/$/, '')}/translate`;
    const payload = {
      q: text,
      source: sourceLanguage && sourceLanguage !== 'und' ? sourceLanguage : 'auto',
      target: targetLanguage,
      format: 'text'
    };
    if (config.translation.libreTranslateApiKey) {
      payload.api_key = config.translation.libreTranslateApiKey;
    }

    const res = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json().catch(() => ({}));
    if (res.status === 429) {
      throw new ApiError(429, 'Translation provider rate limit reached.');
    }
    if (res.status === 400) {
      throw new ApiError(400, data?.error || 'Unsupported language pair.');
    }
    if (!res.ok || !data?.translatedText) {
      throw new ApiError(502, data?.error || 'LibreTranslate failed to translate text.');
    }

    return {
      translatedText: data.translatedText,
      detectedSourceLanguage: data.detectedLanguage?.language || sourceLanguage,
      provider: 'libretranslate'
    };
  }

  if (provider === 'mymemory') {
    const srcRaw =
      sourceLanguage && sourceLanguage !== 'auto' && sourceLanguage !== 'und'
        ? normalizeLanguageCode(sourceLanguage)
        : normalizeLanguageCode(detectLanguage(text)) || 'en';
    const src = isSupportedLanguage(srcRaw) ? srcRaw : 'en';

    // MyMemory requires two distinct language codes in langpair (src|target)
    if (src === targetLanguage) {
      return {
        translatedText: text,
        detectedSourceLanguage: src,
        provider: 'mymemory'
      };
    }

    // Split comments exceeding MyMemory's 500-char GET limit cleanly at word/sentence boundaries
    const chunkText = (input, maxChars = 420) => {
      if (input.length <= maxChars) return [input];
      const chunks = [];
      let remaining = input;
      while (remaining.length > maxChars) {
        let sliceEnd = remaining.lastIndexOf(' ', maxChars);
        if (sliceEnd < Math.floor(maxChars * 0.5)) sliceEnd = maxChars;
        chunks.push(remaining.slice(0, sliceEnd).trim());
        remaining = remaining.slice(sliceEnd).trim();
      }
      if (remaining) chunks.push(remaining);
      return chunks;
    };

    const translateChunk = async (chunk) => {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(`${src}|${targetLanguage}`)}${
        config.translation.myMemoryEmail ? `&de=${encodeURIComponent(config.translation.myMemoryEmail)}` : ''
      }`;

      const res = await fetchWithTimeout(url, { method: 'GET' });
      const data = await res.json().catch(() => ({}));

      if (res.status === 429 || Number(data?.responseStatus) === 429) {
        throw new ApiError(429, 'Translation rate limit exceeded. Please try again later.');
      }

      const translated = data?.responseData?.translatedText || '';
      if (/^MYMEMORY WARNING:/i.test(translated)) {
        throw new ApiError(429, 'Free translation quota reached for today. Please retry later.');
      }

      if (!res.ok || (data?.responseStatus && Number(data.responseStatus) >= 400)) {
        const details = data?.responseDetails || 'Translation provider failed to translate this text.';
        const statusCode = /INVALID LANGUAGE PAIR|PLEASE SELECT TWO DISTINCT LANGUAGES/i.test(details)
          ? 400
          : Number(data?.responseStatus) === 403
            ? 403
            : 502;
        throw new ApiError(statusCode, details);
      }

      if (!translated) {
        throw new ApiError(502, 'Translation provider returned empty text.');
      }

      return decodeHtmlEntities(translated);
    };

    const parts = chunkText(text);
    const translatedParts = [];
    for (const part of parts) {
      translatedParts.push(await translateChunk(part));
    }

    return {
      translatedText: translatedParts.join(' '),
      detectedSourceLanguage: src,
      provider: 'mymemory'
    };
  }

  throw new ApiError(503, `Unsupported or unconfigured translation provider: "${provider}".`);
};

/**
 * Remove cached translations when a comment is edited and no active copy remains
 */
const invalidateTranslationCacheForText = async (text) => {
  if (!text || typeof text !== 'string' || !text.trim()) return 0;
  try {
    const res = await TranslationCache.deleteMany({ originalTextHash: hashText(text) });
    return res?.deletedCount || 0;
  } catch (err) {
    logger.warn(`Translation cache invalidation notice: ${err.message}`);
    return 0;
  }
};

/**
 * Translate text into targetLanguage with cache lookup, concurrent request coalescing,
 * mention preservation, and original text immutability.
 */
const translateText = async ({ text, sourceLanguage = '', targetLanguage, force = false }) => {
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new ApiError(400, 'Comment text is required for translation.');
  }

  const trimmed = text.trim();
  const maxLen = COMMENT_CONFIG.MAX_COMMENT_LENGTH || 2000;
  if (trimmed.length > maxLen) {
    throw new ApiError(400, `Translation input cannot exceed ${maxLen} characters.`);
  }

  const normalizedTarget = normalizeLanguageCode(targetLanguage);
  if (!isSupportedLanguage(normalizedTarget)) {
    throw new ApiError(400, `Unsupported target language "${targetLanguage}".`);
  }

  const explicitSource =
    sourceLanguage && sourceLanguage !== 'auto' ? normalizeLanguageCode(sourceLanguage) : '';
  const langInfo = detectLanguageDetailed(trimmed);
  const detectedSource = (explicitSource || langInfo.language || 'und').toLowerCase();

  // Do not send pure emojis/numbers/punctuation to external translation providers
  if (!langInfo.hasTranslatableText) {
    return {
      originalText: trimmed,
      translatedText: trimmed,
      sourceLanguage: 'und',
      targetLanguage: normalizedTarget,
      provider: 'identity',
      cached: false,
      sameLanguage: true,
      noTranslatableText: true
    };
  }

  // Short-circuit high-confidence same-language requests unless user manually forced translation
  const shouldSkipSameLanguage =
    detectedSource === normalizedTarget &&
    detectedSource !== 'und' &&
    !langInfo.isUncertain &&
    !langInfo.isMixed &&
    !langInfo.isThanglish &&
    !force;

  if (shouldSkipSameLanguage) {
    return {
      originalText: trimmed,
      translatedText: trimmed,
      sourceLanguage: detectedSource,
      targetLanguage: normalizedTarget,
      provider: 'identity',
      cached: false,
      sameLanguage: true
    };
  }

  const textHash = hashText(trimmed);

  // 1. Check MongoDB TranslationCache (must not be expired)
  const cacheQuery = {
    originalTextHash: textHash,
    targetLanguage: normalizedTarget,
    expiresAt: { $gt: new Date() }
  };
  if (explicitSource && !langInfo.isMixed && !langInfo.isThanglish) {
    cacheQuery.sourceLanguage = { $in: [explicitSource, 'auto'] };
  }

  const cachedEntry = await TranslationCache.findOne(cacheQuery).lean();

  if (cachedEntry) {
    return {
      originalText: trimmed,
      translatedText: cachedEntry.translatedText,
      sourceLanguage: cachedEntry.sourceLanguage === 'auto' ? detectedSource : cachedEntry.sourceLanguage,
      targetLanguage: normalizedTarget,
      provider: cachedEntry.provider,
      cached: true,
      sameLanguage: false
    };
  }

  // 2. Coalesce simultaneous identical translation requests into a single provider call
  const inFlightKey = `${textHash}:${explicitSource || 'auto'}:${normalizedTarget}`;
  if (inFlightTranslations.has(inFlightKey)) {
    const shared = await inFlightTranslations.get(inFlightKey);
    return { ...shared, cached: true };
  }

  const executionPromise = (async () => {
    const { maskedText, mentions } = maskMentions(trimmed);
    const providerSource =
      langInfo.isThanglish || langInfo.isMixed || langInfo.isUncertain ? 'auto' : detectedSource;

    const providerResult = await callProviderTranslate({
      text: maskedText,
      sourceLanguage: providerSource,
      targetLanguage: normalizedTarget
    });

    const finalTranslatedText = unmaskMentions(
      decodeHtmlEntities(providerResult.translatedText),
      mentions
    );
    const resolvedSource = (
      providerResult.detectedSourceLanguage ||
      (providerSource === 'auto' ? detectedSource : providerSource) ||
      'auto'
    ).toLowerCase();

    const ttlMs = (config.translation.cacheTtlDays || 30) * 24 * 60 * 60 * 1000;
    const expiresAt = new Date(Date.now() + ttlMs);

    try {
      await TranslationCache.findOneAndUpdate(
        {
          originalTextHash: textHash,
          sourceLanguage: resolvedSource,
          targetLanguage: normalizedTarget
        },
        {
          $set: {
            originalText: trimmed,
            translatedText: finalTranslatedText,
            provider: providerResult.provider,
            expiresAt
          }
        },
        { upsert: true, new: true }
      );
    } catch (cacheErr) {
      logger.warn(`Translation cache write notice: ${cacheErr.message}`);
    }

    return {
      originalText: trimmed,
      translatedText: finalTranslatedText,
      sourceLanguage: resolvedSource,
      targetLanguage: normalizedTarget,
      provider: providerResult.provider,
      cached: false,
      sameLanguage: false
    };
  })();

  inFlightTranslations.set(inFlightKey, executionPromise);
  try {
    return await executionPromise;
  } finally {
    inFlightTranslations.delete(inFlightKey);
  }
};

module.exports = {
  translateText,
  hashText,
  maskMentions,
  unmaskMentions,
  invalidateTranslationCacheForText,
  _setTranslationProviderForTest
};
