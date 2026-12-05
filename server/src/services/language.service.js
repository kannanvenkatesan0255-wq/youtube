/**
 * Language Detection & Metadata Service
 * Deterministic Unicode script + lexical heuristic detector with provider support
 */
const { SUPPORTED_LANGUAGES } = require('../constants/appConstants');

const LANGUAGE_MAP = new Map(SUPPORTED_LANGUAGES.map((l) => [l.code, l]));

const LATIN_STOPWORDS = {
  es: ['que', 'para', 'con', 'una', 'por', 'los', 'las', 'del', 'como', 'pero', 'muy', 'gracias', 'hola', 'bueno', 'video', 'esto', 'esta', 'amigos', 'amigo', 'bien', 'buenas', 'tardes', 'dias'],
  fr: ['que', 'pour', 'avec', 'une', 'dans', 'les', 'des', 'est', 'pas', 'mais', 'merci', 'bonjour', 'tres', 'cette', 'vous', 'video', 'salut', 'bien', 'superbe'],
  de: ['und', 'der', 'die', 'das', 'nicht', 'mit', 'für', 'fur', 'ist', 'ein', 'eine', 'danke', 'hallo', 'sehr', 'gutes', 'ich', 'toll', 'super'],
  pt: ['que', 'para', 'com', 'uma', 'por', 'não', 'nao', 'muito', 'obrigado', 'olá', 'ola', 'bom', 'isso', 'voce', 'você'],
  it: ['che', 'per', 'con', 'una', 'non', 'grazie', 'ciao', 'molto', 'questo', 'questa', 'sono', 'bello', 'amici']
};

const DIACRITIC_HINTS = {
  es: /[ñ¿¡áéíóúü]/i,
  fr: /[çœæàâèéêëîïôùûü]/i,
  de: /[äöüß]/i,
  pt: /[ãõçáàâêéíóôú]/i
};

/**
 * Check if a language code is supported by VidTube
 */
const isSupportedLanguage = (code) => {
  if (!code || typeof code !== 'string') return false;
  return LANGUAGE_MAP.has(code.trim().toLowerCase());
};

/**
 * Return metadata for all supported languages
 */
const getSupportedLanguages = () => SUPPORTED_LANGUAGES;

/**
 * Detect original comment language using Unicode script blocks and Latin stopwords
 * Returns ISO 639-1 code (e.g. 'en', 'ta', 'hi', 'es', 'fr', 'de') or 'und' for emoji/symbol-only
 */
const detectLanguage = (text) => {
  if (!text || typeof text !== 'string') return 'en';

  // Strip @mentions and URLs before script analysis
  const cleaned = text
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/(^|\s)@[a-zA-Z0-9_]+/g, ' ')
    .trim();

  if (!cleaned) return 'und';

  // Unicode Script Counts
  const scriptChecks = [
    { code: 'ta', regex: /[\u0B80-\u0BFF]/g }, // Tamil
    { code: 'hi', regex: /[\u0900-\u097F]/g }, // Devanagari (Hindi)
    { code: 'te', regex: /[\u0C00-\u0C7F]/g }, // Telugu
    { code: 'kn', regex: /[\u0C80-\u0CFF]/g }, // Kannada
    { code: 'ml', regex: /[\u0D00-\u0D7F]/g }, // Malayalam
    { code: 'bn', regex: /[\u0980-\u09FF]/g }, // Bengali
    { code: 'ar', regex: /[\u0600-\u06FF]/g }, // Arabic
    { code: 'ru', regex: /[\u0400-\u04FF]/g }, // Cyrillic
    { code: 'ko', regex: /[\uAC00-\uD7AF\u1100-\u11FF]/g }, // Korean Hangul
    { code: 'ja', regex: /[\u3040-\u309F\u30A0-\u30FF]/g }, // Japanese Hiragana/Katakana
    { code: 'zh', regex: /[\u4E00-\u9FFF]/g } // CJK Unified Ideographs
  ];

  let topScript = null;
  let topCount = 0;

  for (const check of scriptChecks) {
    const matches = cleaned.match(check.regex);
    const count = matches ? matches.length : 0;
    if (count > topCount) {
      topCount = count;
      topScript = check.code;
    }
  }

  if (topScript && topCount >= 2) {
    return topScript;
  }

  // Check if there are Latin letters at all
  const latinMatches = cleaned.match(/[a-zA-ZÀ-ÿ]/g);
  if (!latinMatches || latinMatches.length === 0) {
    // Only single non-Latin char or emojis/numbers
    return topScript || 'und';
  }

  // Latin script language heuristics (stopwords + distinctive characters)
  const tokens = cleaned
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const scores = { en: 0, es: 0, fr: 0, de: 0, pt: 0, it: 0 };

  for (const [lang, pattern] of Object.entries(DIACRITIC_HINTS)) {
    if (pattern.test(cleaned)) {
      scores[lang] += 2;
    }
  }

  for (const [lang, words] of Object.entries(LATIN_STOPWORDS)) {
    for (const token of tokens) {
      if (words.includes(token)) {
        scores[lang] += 1;
      }
    }
  }

  const enStopwords = ['the', 'is', 'and', 'this', 'that', 'for', 'with', 'you', 'are', 'very', 'good', 'great', 'nice', 'love', 'awesome', 'thanks', 'thank', 'video', 'please', 'what', 'how'];
  for (const token of tokens) {
    if (enStopwords.includes(token)) {
      scores.en += 1;
    }
  }

  let bestLang = 'en';
  let bestScore = scores.en;

  for (const [lang, score] of Object.entries(scores)) {
    if (score > bestScore && score >= 2) {
      bestScore = score;
      bestLang = lang;
    }
  }

  return bestLang;
};

module.exports = {
  detectLanguage,
  isSupportedLanguage,
  getSupportedLanguages
};
