/**
 * Multilingual Comment Translation Service
 * Integrates configurable real translation providers with MongoDB TTL caching,
 * request validation, mention preservation, timeout protection, and honest error handling.
 */
const crypto = require('crypto');
const TranslationCache = require('../models/TranslationCache');
const { config } = require('../config/env');
const { ApiError } = require('../utils/apiError');
const { detectLanguage, isSupportedLanguage } = require('./language.service');
const { logger } = require('../utils/logger');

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
      translatedText: item.translatedText,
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
    const src =
      sourceLanguage && sourceLanguage !== 'auto' && sourceLanguage !== 'und'
        ? sourceLanguage
        : detectLanguage(text) || 'en';
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`${src}|${targetLanguage}`)}${
      config.translation.myMemoryEmail ? `&de=${encodeURIComponent(config.translation.myMemoryEmail)}` : ''
    }`;

    const res = await fetchWithTimeout(url, { method: 'GET' });
    const data = await res.json().catch(() => ({}));

    if (res.status === 429 || data?.responseStatus === 429) {
      throw new ApiError(429, 'Translation rate limit exceeded. Please try again later.');
    }
    if (!res.ok || (data?.responseStatus && Number(data.responseStatus) >= 400)) {
      throw new ApiError(
        Number(data?.responseStatus) === 403 ? 403 : 502,
        data?.responseDetails || 'Translation provider failed to translate this text.'
      );
    }

    const translated = data?.responseData?.translatedText;
    if (!translated) {
      throw new ApiError(502, 'Translation provider returned empty text.');
    }

    return {
      translatedText: translated,
      detectedSourceLanguage: src,
      provider: 'mymemory'
    };
  }

  throw new ApiError(503, `Unsupported or unconfigured translation provider: "${provider}".`);
};

/**
 * Translate text into targetLanguage with cache lookup and store.
 * Preserves @mentions and never modifies the original comment document text.
 */
const translateText = async ({ text, sourceLanguage = '', targetLanguage }) => {
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new ApiError(400, 'Comment text is required for translation.');
  }

  const normalizedTarget = (targetLanguage || '').trim().toLowerCase();
  if (!isSupportedLanguage(normalizedTarget)) {
    throw new ApiError(400, `Unsupported target language "${targetLanguage}".`);
  }

  const trimmed = text.trim();
  const detectedSource = (
    sourceLanguage && sourceLanguage !== 'auto'
      ? sourceLanguage
      : detectLanguage(trimmed)
  ).toLowerCase();

  // Identity short-circuit if comment is already in the target language
  if (detectedSource === normalizedTarget && detectedSource !== 'und') {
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
  const cachedEntry = await TranslationCache.findOne({
    originalTextHash: textHash,
    sourceLanguage: { $in: [detectedSource, 'auto'] },
    targetLanguage: normalizedTarget,
    expiresAt: { $gt: new Date() }
  }).lean();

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

  // 2. Mask mentions & call genuine backend translation provider
  const { maskedText, mentions } = maskMentions(trimmed);
  const providerResult = await callProviderTranslate({
    text: maskedText,
    sourceLanguage: detectedSource,
    targetLanguage: normalizedTarget
  });

  const finalTranslatedText = unmaskMentions(providerResult.translatedText, mentions);
  const resolvedSource = (providerResult.detectedSourceLanguage || detectedSource || 'auto').toLowerCase();

  // 3. Persist successful translation into TranslationCache with TTL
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
};

module.exports = {
  translateText,
  hashText,
  maskMentions,
  unmaskMentions
};
