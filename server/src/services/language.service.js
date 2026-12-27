/**
 * Language Detection & Metadata Service
 * Deterministic Unicode script + lexical heuristic detector with regional code normalization,
 * 21 supported languages (including all Indian & global languages), and Thanglish/mixed handling.
 */
const { SUPPORTED_LANGUAGES } = require('../constants/appConstants');

const LANGUAGE_MAP = new Map(SUPPORTED_LANGUAGES.map((l) => [l.code, l]));

const REGIONAL_ALIASES = Object.freeze({
  'zh-cn': 'zh',
  'zh-sg': 'zh',
  'zh-tw': 'zh',
  'zh-hk': 'zh',
  'zh-hans': 'zh',
  'zh-hant': 'zh',
  'pt-br': 'pt',
  'pt-pt': 'pt',
  'es-419': 'es',
  'es-es': 'es',
  'en-us': 'en',
  'en-gb': 'en',
  'en-in': 'en',
  'ta-in': 'ta',
  'hi-in': 'hi',
  'te-in': 'te',
  'ml-in': 'ml',
  'kn-in': 'kn',
  'bn-in': 'bn',
  'bn-bd': 'bn',
  'mr-in': 'mr',
  'gu-in': 'gu',
  'pa-in': 'pa',
  'pa-pk': 'pa',
  'ur-pk': 'ur',
  'ur-in': 'ur',
  'ja-jp': 'ja',
  'ko-kr': 'ko',
  'fr-fr': 'fr',
  'de-de': 'de'
});

const LATIN_STOPWORDS = {
  es: ['que', 'para', 'con', 'una', 'por', 'los', 'las', 'del', 'como', 'pero', 'muy', 'gracias', 'hola', 'bueno', 'video', 'esto', 'esta', 'amigos', 'amigo', 'bien', 'buenas', 'tardes', 'dias'],
  fr: ['que', 'pour', 'avec', 'une', 'dans', 'les', 'des', 'est', 'pas', 'mais', 'merci', 'bonjour', 'tres', 'cette', 'vous', 'video', 'salut', 'bien', 'superbe'],
  de: ['und', 'der', 'die', 'das', 'nicht', 'mit', 'für', 'fur', 'ist', 'ein', 'eine', 'danke', 'hallo', 'sehr', 'gutes', 'ich', 'toll', 'super'],
  pt: ['que', 'para', 'com', 'uma', 'por', 'não', 'nao', 'muito', 'obrigado', 'olá', 'ola', 'bom', 'isso', 'voce', 'você'],
  it: ['che', 'per', 'con', 'una', 'non', 'grazie', 'ciao', 'molto', 'questo', 'questa', 'sono', 'bello', 'amici']
};

const ENGLISH_STOPWORDS = [
  'the', 'is', 'and', 'this', 'that', 'for', 'with', 'you', 'are', 'very',
  'good', 'great', 'nice', 'love', 'awesome', 'thanks', 'thank', 'video',
  'please', 'what', 'how', 'amazing', 'best', 'wonderful', 'super'
];

const THANGLISH_STOPWORDS = new Set([
  'semma', 'sema', 'nalla', 'nallathu', 'iruku', 'irukku', 'irukinga', 'nanba', 'nanbaa',
  'machan', 'machi', 'thala', 'thalaiva', 'paatu', 'padam', 'azhagu', 'arputham',
  'supera', 'massu', 'romba', 'konjam', 'kandippa', 'anna', 'akka', 'thambi',
  'enna', 'epdi', 'eppadi', 'illa', 'panna', 'sollu', 'sollunga', 'vanakkam',
  'nandri', 'kalakkal', 'ponga', 'vaanga', 'seri', 'therila', 'paravala', 'vera',
  'ungal', 'ennaiku', 'nandri', 'vazhthukkal'
]);

const MARATHI_WORDS = new Set([
  'आहे', 'आहेत', 'नाही', 'खूप', 'छान', 'व्हिडिओ', 'धन्यवाद', 'मला', 'माझा', 'तुम्ही', 'कसा', 'कसे'
]);

const URDU_WORDS = new Set([
  'ہے', 'ہیں', 'اور', 'بہت', 'اچھا', 'ویڈیو', 'شکریہ', 'مجھے', 'کیسا', 'کیا', 'نہیں'
]);

const DIACRITIC_HINTS = {
  es: /[ñ¿¡áéíóúü]/i,
  fr: /[çœæàâèéêëîïôùûü]/i,
  de: /[äöüß]/i,
  pt: /[ãõçáàâêéíóôú]/i
};

/**
 * Normalize full or regional BCP-47 language codes to supported canonical VidTube code
 */
const normalizeLanguageCode = (code) => {
  if (!code || typeof code !== 'string') return '';
  const cleaned = code.trim().toLowerCase().replace(/_/g, '-');
  if (LANGUAGE_MAP.has(cleaned)) return cleaned;
  if (REGIONAL_ALIASES[cleaned]) return REGIONAL_ALIASES[cleaned];
  const base = cleaned.split('-')[0];
  if (LANGUAGE_MAP.has(base)) return base;
  return cleaned;
};

/**
 * Check if a language code (or regional variant) is supported by VidTube
 */
const isSupportedLanguage = (code) => {
  const normalized = normalizeLanguageCode(code);
  return Boolean(normalized && LANGUAGE_MAP.has(normalized));
};

/**
 * Return metadata for all supported languages
 */
const getSupportedLanguages = () => SUPPORTED_LANGUAGES;

/**
 * Detailed language analysis supporting Unicode scripts, Marathi/Urdu disambiguation,
 * emojis/symbols-only protection, mixed-language detection, and Tamil-English Thanglish.
 */
const detectLanguageDetailed = (text) => {
  if (!text || typeof text !== 'string') {
    return {
      language: 'en',
      hasTranslatableText: false,
      isMixed: false,
      isThanglish: false,
      isUncertain: true
    };
  }

  const cleaned = text
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/(^|\s)@[a-zA-Z0-9_]+/g, ' ')
    .trim();

  if (!cleaned) {
    return {
      language: 'und',
      hasTranslatableText: false,
      isMixed: false,
      isThanglish: false,
      isUncertain: true
    };
  }

  // Require at least one letter/ideograph to consider comment translatable (ignore pure emojis/numbers/punctuation)
  const letterMatches = cleaned.match(/\p{L}/gu);
  if (!letterMatches || letterMatches.length === 0) {
    return {
      language: 'und',
      hasTranslatableText: false,
      isMixed: false,
      isThanglish: false,
      isUncertain: true
    };
  }

  const scriptChecks = [
    { code: 'ta', regex: /[\u0B80-\u0BFF]/g }, // Tamil
    { code: 'devanagari', regex: /[\u0900-\u097F]/g }, // Hindi / Marathi
    { code: 'te', regex: /[\u0C00-\u0C7F]/g }, // Telugu
    { code: 'kn', regex: /[\u0C80-\u0CFF]/g }, // Kannada
    { code: 'ml', regex: /[\u0D00-\u0D7F]/g }, // Malayalam
    { code: 'bn', regex: /[\u0980-\u09FF]/g }, // Bengali
    { code: 'gu', regex: /[\u0A80-\u0AFF]/g }, // Gujarati
    { code: 'pa', regex: /[\u0A00-\u0A7F]/g }, // Punjabi (Gurmukhi)
    { code: 'perso_arabic', regex: /[\u0600-\u06FF]/g }, // Arabic / Urdu
    { code: 'ru', regex: /[\u0400-\u04FF]/g }, // Russian / Cyrillic
    { code: 'ko', regex: /[\uAC00-\uD7AF\u1100-\u11FF]/g }, // Korean Hangul
    { code: 'ja', regex: /[\u3040-\u309F\u30A0-\u30FF]/g }, // Japanese Hiragana/Katakana
    { code: 'zh', regex: /[\u4E00-\u9FFF]/g } // Chinese / CJK Unified Ideographs
  ];

  let topScript = null;
  let topCount = 0;
  let totalNonLatinCount = 0;
  const matchedScripts = [];

  for (const check of scriptChecks) {
    const matches = cleaned.match(check.regex);
    const count = matches ? matches.length : 0;
    if (count > 0) {
      totalNonLatinCount += count;
      matchedScripts.push({ code: check.code, count });
    }
    if (count > topCount) {
      topCount = count;
      topScript = check.code;
    }
  }

  const latinMatches = cleaned.match(/[a-zA-ZÀ-ÿ]/g);
  const latinCount = latinMatches ? latinMatches.length : 0;
  const hasKana = matchedScripts.some((s) => s.code === 'ja' && s.count > 0);
  if (topScript === 'zh' && hasKana) {
    // Japanese commonly uses Kanji (\u4E00-\u9FFF) alongside Hiragana/Katakana
    topScript = 'ja';
  }

  // Resolve Devanagari (Marathi vs Hindi) and Perso-Arabic (Urdu vs Arabic)
  const resolveScriptLanguage = (scriptCode) => {
    if (scriptCode === 'devanagari') {
      if (/\u0933/.test(cleaned)) return 'mr'; // Distinctive Marathi 'ळ'
      const devTokens = cleaned.split(/\s+/);
      let mrHits = 0;
      for (const tok of devTokens) {
        if (MARATHI_WORDS.has(tok.replace(/[^\u0900-\u097F]/g, ''))) mrHits += 1;
      }
      return mrHits >= 1 ? 'mr' : 'hi';
    }
    if (scriptCode === 'perso_arabic') {
      if (/[\u0679\u0688\u0691\u06BA\u06BE\u06C1\u06D2]/.test(cleaned)) return 'ur';
      const arTokens = cleaned.split(/\s+/);
      for (const tok of arTokens) {
        if (URDU_WORDS.has(tok.replace(/[^\u0600-\u06FF]/g, ''))) return 'ur';
      }
      return 'ar';
    }
    return scriptCode;
  };

  if (topScript && topCount >= 2) {
    const resolved = resolveScriptLanguage(topScript);
    const isMixed = latinCount >= 4 && totalNonLatinCount >= 2;
    return {
      language: resolved,
      hasTranslatableText: true,
      isMixed,
      isThanglish: false,
      isUncertain: isMixed
    };
  }

  if (latinCount === 0) {
    return {
      language: topScript ? resolveScriptLanguage(topScript) : 'und',
      hasTranslatableText: true,
      isMixed: false,
      isThanglish: false,
      isUncertain: true
    };
  }

  const tokens = cleaned
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  // Detect Tamil-English Thanglish (romanized Tamil)
  let thanglishHits = 0;
  for (const tok of tokens) {
    if (THANGLISH_STOPWORDS.has(tok)) thanglishHits += 1;
  }
  if (thanglishHits >= 2 || (thanglishHits >= 1 && tokens.length <= 4 && !ENGLISH_STOPWORDS.includes(tokens[0]))) {
    return {
      language: 'ta',
      hasTranslatableText: true,
      isMixed: true,
      isThanglish: true,
      isUncertain: true
    };
  }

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

  for (const token of tokens) {
    if (ENGLISH_STOPWORDS.includes(token)) {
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

  const isUncertain = bestScore === 0 || (tokens.length <= 2 && bestScore < 2);

  return {
    language: bestLang,
    hasTranslatableText: true,
    isMixed: totalNonLatinCount > 0,
    isThanglish: false,
    isUncertain
  };
};

/**
 * Detect original comment language ISO code (backward-compatible string signature)
 */
const detectLanguage = (text) => detectLanguageDetailed(text).language;

module.exports = {
  detectLanguage,
  detectLanguageDetailed,
  normalizeLanguageCode,
  isSupportedLanguage,
  getSupportedLanguages
};
