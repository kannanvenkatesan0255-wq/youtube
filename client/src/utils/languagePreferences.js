/**
 * VidTube Client Language Preferences & Browser Language Detection
 * Mirrors backend SUPPORTED_LANGUAGES (21 languages including all Indian & global scripts)
 */

export const DEFAULT_SUPPORTED_LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు' },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം' },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी' },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી' },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ' },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو' },
  { code: 'es', name: 'Spanish', nativeName: 'Español' },
  { code: 'fr', name: 'French', nativeName: 'Français' },
  { code: 'de', name: 'German', nativeName: 'Deutsch' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語' },
  { code: 'ko', name: 'Korean', nativeName: '한국어' },
  { code: 'zh', name: 'Chinese', nativeName: '中文' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский' }
];

const GUEST_LANG_STORAGE_KEY = 'vidtube_preferred_language';
const SUGGESTION_DISMISSED_KEY = 'vidtube_lang_suggestion_dismissed';

export const normalizeLanguageCode = (raw, supported = DEFAULT_SUPPORTED_LANGUAGES) => {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.trim().toLowerCase().replace(/_/g, '-');
  const codes = new Set(supported.map((l) => l.code));
  if (codes.has(cleaned)) return cleaned;
  const base = cleaned.split('-')[0];
  if (codes.has(base)) return base;
  return '';
};

export const detectBrowserLanguage = (supported = DEFAULT_SUPPORTED_LANGUAGES) => {
  if (typeof navigator === 'undefined') return 'en';
  const candidates = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : [navigator.language];
  for (const tag of candidates) {
    const match = normalizeLanguageCode(tag, supported);
    if (match) return match;
  }
  return 'en';
};

export const getLanguageMeta = (code, supported = DEFAULT_SUPPORTED_LANGUAGES) => {
  const norm = normalizeLanguageCode(code, supported) || String(code || 'en').toLowerCase();
  return (
    supported.find((l) => l.code === norm) || {
      code: norm,
      name: norm.toUpperCase(),
      nativeName: norm.toUpperCase()
    }
  );
};

export const loadGuestPreferredLanguage = (supported = DEFAULT_SUPPORTED_LANGUAGES) => {
  try {
    const saved = localStorage.getItem(GUEST_LANG_STORAGE_KEY);
    const norm = normalizeLanguageCode(saved, supported);
    if (norm) return norm;
  } catch {
    // ignore storage restriction
  }
  return detectBrowserLanguage(supported);
};

export const saveGuestPreferredLanguage = (code) => {
  try {
    if (code) localStorage.setItem(GUEST_LANG_STORAGE_KEY, code);
  } catch {
    // ignore storage restriction
  }
};

export const isLangSuggestionDismissed = () => {
  try {
    return localStorage.getItem(SUGGESTION_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
};

export const dismissLangSuggestion = () => {
  try {
    localStorage.setItem(SUGGESTION_DISMISSED_KEY, '1');
  } catch {
    // ignore
  }
};
