/**
 * Multilingual Profanity, Spam, Duplicate & Link Safety Detection Service
 * Protects VidTube commenting from abusive language, spam flooding, obfuscated slurs,
 * malicious links, XSS payloads, and repeated emoji/symbol abuse.
 */
const crypto = require('crypto');
const Comment = require('../models/Comment');
const PlatformSetting = require('../models/PlatformSetting');
const ModerationRecord = require('../models/ModerationRecord');
const { config } = require('../config/env');

// Severe prohibited terms (English, Tamil, Hindi, Spanish, French, German) -> immediate block
const BLOCK_PROFANITY_PATTERNS = [
  // English severe slurs / threats / explicit abuse
  /\b(fuck|fucking|fucker|motherfucker|shithead|bullshit|bitch|asshole|cunt|whore|slut|dickhead|bastard|retard|faggot|nigger|nigga)\b/i,
  /\b(kill\s+yourself|kys|go\s+die|i\s+will\s+kill\s+you|bomb\s+threat|shoot\s+you)\b/i,
  // Separated/obfuscated severe English abuse (word-boundary safe)
  /(^|\s)f[\W_]+u[\W_]+c[\W_]+k(\s|$)/i,
  /(^|\s)s[\W_]+h[\W_]+i[\W_]+t(\s|$)/i,
  /(^|\s)b[\W_]+i[\W_]+t[\W_]+c[\W_]+h(\s|$)/i,
  // Tamil profanity (Tamil script + transliterated safe boundaries)
  /(?:தேவடியா|புண்டை|சுண்ணி|ஒத்தா|லூசுப்பய|நாய்\s*மாதிரி)/u,
  /\b(thevdiya|thevidiya|pundai|sunni|otha|oombu|koothi|baadu)\b/i,
  // Hindi profanity (Devanagari + transliterated safe boundaries)
  /(?:मादरचोद|बहनचोद|भोसड़ीके|चूतिया|हरामी|रंडी)/u,
  /\b(madarchod|behenchod|bhosdike|chutiya|harami|randi|gandu|laude)\b/i,
  // Spanish profanity
  /\b(puta|puto|cabron|cabrón|gilipollas|pendejo|hijodeputa|maricon|maricón|mierda)\b/i,
  // French profanity
  /\b(putain|salope|connard|connasse|encule|enculé|fdp|merde)\b/i,
  // German profanity
  /\b(arschloch|hurensohn|fotze|schlampe|wichser|scheisse|scheiße)\b/i
];

// Borderline harassment / suspicious terms -> flag for moderator review
const FLAG_PROFANITY_PATTERNS = [
  /\b(idiot|moron|stupid|dumbass|loser|trash|scammer|fraud|pathetic|shut\s+up)\b/i,
  /\b(loosu|muttal|poda|eruma)\b/i,
  /\b(bewakoof|kamina|kutta|gadha)\b/i,
  /\b(idiota|estupido|imbecil|tonto)\b/i,
  /\b(imbecile|imbécile|connard|abruti)\b/i,
  /\b(dummkopf|trottel|vollidiot)\b/i
];

// Known URL shorteners & suspicious domains
const URL_SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd',
  'buff.ly', 'rb.gy', 'cutt.ly', 'shorturl.at', 'tiny.cc', 'rebrand.ly',
  'adf.ly', 'bc.vc', 'cli.re', 'v.gd', 'soo.gd', 'x.co'
]);

const KNOWN_MALICIOUS_PATTERNS = [
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*text\/html/i,
  /<script[\s>]/i,
  /<\/script>/i,
  /<iframe[\s>]/i,
  /on(?:load|error|click|mouseover|focus|submit)\s*=/i,
  /\.(?:exe|bat|cmd|scr|msi|vbs|ps1)(?:\?|$|#)/i
];

const PROMOTIONAL_SPAM_PATTERNS = [
  /\b(free\s+(?:crypto|bitcoin|eth|robux|vbucks|money|gift\s*card|followers))\b/i,
  /\b(earn\s*\$?\d+\s*(?:daily|per\s*day|a\s*week|from\s*home))\b/i,
  /\b(whatsapp\s*(?:me|number|\+?\d{7,})|telegram\s*(?:me|channel|@)|dm\s+for\s+profit)\b/i,
  /\b(forex\s+trading\s+profit|guaranteed\s+returns|investment\s+manager\s+mrs)\b/i
];

const HARMLESS_SHORT_REPLIES = new Set([
  'thanks', 'thank you', 'thanks!', 'yes', 'no', 'ok', 'okay', 'nice',
  'cool', 'great', 'good', 'agreed', 'same', 'lol', 'wow', 'true', 'super',
  'நன்றி', 'धन्यवाद', 'gracias', 'merci', 'danke'
]);

/**
 * Normalize text for obfuscation-resistant matching
 */
const normalizeForSafety = (input) => {
  if (!input || typeof input !== 'string') return '';

  // Remove zero-width characters & apply NFKC
  const base = input
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();

  return base;
};

/**
 * Replace common leetspeak characters inside words without collapsing word boundaries
 */
const normalizeLeetspeak = (text) => {
  return text
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/3/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/0/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[7+]/g, 't');
};

/**
 * Normalize text for duplicate comparison (ignores case, extra whitespace, punctuation)
 */
const normalizeForDuplicate = (text) => {
  return normalizeForSafety(text)
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * Compute character bigram Jaccard similarity (0..1)
 */
const computeSimilarity = (a, b) => {
  if (a === b) return 1;
  if (!a || !b || a.length < 3 || b.length < 3) return 0;

  const bigrams = (str) => {
    const set = new Set();
    for (let i = 0; i < str.length - 1; i++) {
      set.add(str.slice(i, i + 2));
    }
    return set;
  };

  const s1 = bigrams(a);
  const s2 = bigrams(b);
  let intersection = 0;
  for (const bg of s1) {
    if (s2.has(bg)) intersection++;
  }
  const union = s1.size + s2.size - intersection;
  return union === 0 ? 0 : intersection / union;
};

/**
 * Detect XSS / HTML / dangerous scripts
 */
const containsDangerousMarkup = (text) => {
  return KNOWN_MALICIOUS_PATTERNS.some((rx) => rx.test(text));
};

/**
 * Extract URLs including obfuscated ones like example[.]com or example(dot)com
 */
const analyzeUrls = (text, customBlockedDomains = []) => {
  const deobfuscated = text
    .replace(/\[\s*\.\s*\]|\(\s*dot\s*\)|\{\s*\.\s*\}|\s+dot\s+/gi, '.')
    .replace(/hxxps?:\/\//gi, 'http://');

  const hadObfuscation = deobfuscated !== text && /\.[a-z]{2,}/i.test(deobfuscated);

  const urlRegex = /(?:https?:\/\/|www\.)[^\s<>"{}|\\^`[\]]+/gi;
  const bareDomainRegex = /\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|ly|co|me|xyz|top|ru|tk|cn|info|biz|gg|tv))(\/[^\s]*)?/gi;

  const urls = [];
  let match;
  while ((match = urlRegex.exec(deobfuscated)) !== null) {
    urls.push(match[0]);
  }
  while ((match = bareDomainRegex.exec(deobfuscated)) !== null) {
    const val = match[0];
    if (!urls.some((u) => u.includes(val))) {
      urls.push(`https://${val}`);
    }
  }

  const blockedSet = new Set(customBlockedDomains.map((d) => d.toLowerCase().trim()));
  const shortenedLinks = [];
  const maliciousLinks = [];

  for (const rawUrl of urls) {
    try {
      const parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

      if (blockedSet.has(host)) {
        maliciousLinks.push(rawUrl);
      }

      // Raw IPv4 phishing host or credential spoofing userinfo in URL
      if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || parsed.username) {
        maliciousLinks.push(rawUrl);
      }

      if (URL_SHORTENERS.has(host)) {
        shortenedLinks.push(rawUrl);
      }

      if (/\.(?:exe|bat|cmd|scr|msi|vbs|ps1)$/i.test(parsed.pathname)) {
        maliciousLinks.push(rawUrl);
      }
    } catch {
      maliciousLinks.push(rawUrl);
    }
  }

  return {
    totalUrls: urls.length,
    urls,
    hadObfuscation,
    shortenedLinks,
    maliciousLinks,
    hasRepeatedExternalLinks: urls.length >= 3
  };
};

/**
 * Analyze emojis and special characters for flooding/abuse
 */
const analyzeSymbolsAndEmojis = (text) => {
  const emojiMatches = text.match(/\p{Extended_Pictographic}/gu) || [];
  const emojiCount = emojiMatches.length;

  // Check repeated identical emoji runs (e.g., 🔥🔥🔥🔥🔥🔥🔥🔥)
  const emojiFreq = new Map();
  let maxSingleEmojiRun = 0;
  for (const e of emojiMatches) {
    const next = (emojiFreq.get(e) || 0) + 1;
    emojiFreq.set(e, next);
    if (next > maxSingleEmojiRun) maxSingleEmojiRun = next;
  }

  // Strip whitespace & emojis to inspect remaining text length
  const textWithoutEmojis = text
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\uFE0F/g, '')
    .replace(/\s+/g, '');

  const isEmojiOnly = emojiCount > 0 && textWithoutEmojis.length === 0;
  const isEmojiFlood = maxSingleEmojiRun >= 8 || emojiCount >= 20;

  // Repeated punctuation / symbols (e.g., !!!!!!!!, @@@@@@@@)
  const repeatedSymbolRun = /([!@#$%^&*_+=\-?~])\1{5,}/.test(text);
  const symbolChars = (text.match(/[^\p{L}\p{N}\s\p{Extended_Pictographic}]/gu) || []).length;
  const nonSpaceChars = text.replace(/\s+/g, '').length;
  const specialCharRatio = nonSpaceChars > 0 ? symbolChars / nonSpaceChars : 0;

  // Repetitive symbol-only messages or excessive special character ratio
  const alphaNumChars = (text.match(/[\p{L}\p{N}]/gu) || []).length;
  const onlySymbols = alphaNumChars === 0 && emojiCount === 0 && nonSpaceChars >= 3;
  const excessiveSpecialChars =
    repeatedSymbolRun ||
    onlySymbols ||
    (nonSpaceChars >= 12 && specialCharRatio > 0.55);

  return {
    emojiCount,
    maxSingleEmojiRun,
    isEmojiOnly,
    isEmojiFlood,
    excessiveSpecialChars,
    onlySymbols
  };
};

/**
 * Check multilingual profanity including configurable admin word list
 */
const checkProfanity = (text, customWords = []) => {
  const normalized = normalizeForSafety(text);
  // Strip @mentions before checking leetspeak profanity so usernames don't trigger
  const withoutMentions = normalized.replace(/(^|\s)@[a-zA-Z0-9_]+/g, ' ');
  const leetNormalized = normalizeLeetspeak(withoutMentions);

  for (const pattern of BLOCK_PROFANITY_PATTERNS) {
    if (pattern.test(withoutMentions) || pattern.test(leetNormalized)) {
      return { detected: true, severity: 'block', reason: 'Prohibited abusive or threatening language detected.' };
    }
  }

  for (const word of customWords) {
    const cleanedWord = (word || '').trim();
    if (!cleanedWord || cleanedWord.length < 2) continue;
    const escaped = cleanedWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundaryRegex = /^[\x00-\x7F]+$/.test(cleanedWord)
      ? new RegExp(`\\b${escaped}\\b`, 'i')
      : new RegExp(escaped, 'u');

    if (boundaryRegex.test(withoutMentions) || boundaryRegex.test(leetNormalized)) {
      return {
        detected: true,
        severity: 'block',
        reason: 'Comment violates community language policy.'
      };
    }
  }

  for (const pattern of FLAG_PROFANITY_PATTERNS) {
    if (pattern.test(withoutMentions) || pattern.test(leetNormalized)) {
      return {
        detected: true,
        severity: 'flag',
        reason: 'Comment flagged for potential harassment or offensive tone.'
      };
    }
  }

  return { detected: false, severity: 'none', reason: '' };
};

/**
 * Full Safety Evaluation Pipeline for incoming comment/reply text
 */
const evaluateCommentSafety = async ({ text, userId, contentId, isEdit = false, existingCommentId = null }) => {
  const settings = await PlatformSetting.findOne({ key: 'platform_config' }).lean().catch(() => null);
  const customProfanity = settings?.profanityWordList || [];
  const blockedDomains = settings?.blockedDomains || [];

  const normalized = normalizeForSafety(text);
  const flags = [];
  let spamScore = 0;

  // 1. HTML / XSS Script Injection Check
  if (containsDangerousMarkup(normalized)) {
    return {
      allowed: false,
      action: 'block',
      spamScore: 100,
      flags: ['xss_script_injection'],
      reason: 'Comment contains unsafe HTML, scripts, or executable payloads.'
    };
  }

  // 2. Profanity & Abusive Content Detection
  const profanity = checkProfanity(normalized, customProfanity);
  if (profanity.detected) {
    flags.push('profanity');
    if (profanity.severity === 'block') {
      return {
        allowed: false,
        action: 'block',
        spamScore: 95,
        flags,
        reason: profanity.reason
      };
    }
    spamScore += 35;
  }

  // 3. URL & Malicious Link Safety
  const urlAnalysis = analyzeUrls(normalized, blockedDomains);
  if (urlAnalysis.maliciousLinks.length > 0) {
    flags.push('malicious_link');
    return {
      allowed: false,
      action: 'block',
      spamScore: 100,
      flags,
      reason: 'Comment contains a malicious or unauthorized link.'
    };
  }
  if (urlAnalysis.hadObfuscation) {
    flags.push('obfuscated_url');
    return {
      allowed: false,
      action: 'block',
      spamScore: 90,
      flags,
      reason: 'Obfuscated URLs are not permitted in comments.'
    };
  }
  if (urlAnalysis.shortenedLinks.length > 0) {
    flags.push('shortened_url');
    return {
      allowed: false,
      action: 'block',
      spamScore: 80,
      flags,
      reason: 'Shortened URLs are blocked for viewer safety. Please use direct full URLs.'
    };
  }
  if (urlAnalysis.hasRepeatedExternalLinks) {
    flags.push('repeated_links');
    return {
      allowed: false,
      action: 'block',
      spamScore: 85,
      flags,
      reason: 'Too many external links in a single comment (spam policy).'
    };
  }

  // 4. Promotional Spam Patterns
  if (PROMOTIONAL_SPAM_PATTERNS.some((rx) => rx.test(normalized))) {
    flags.push('promotional_spam');
    return {
      allowed: false,
      action: 'block',
      spamScore: 90,
      flags,
      reason: 'Promotional or scam content is not allowed.'
    };
  }

  // 5. Symbol & Emoji Abuse Detection
  const sym = analyzeSymbolsAndEmojis(normalized);
  if (sym.excessiveSpecialChars) {
    flags.push('excessive_special_chars');
    return {
      allowed: false,
      action: 'block',
      spamScore: 75,
      flags,
      reason: 'Excessive repetitive symbols or special characters detected.'
    };
  }
  if (sym.isEmojiFlood) {
    flags.push('emoji_flood');
    return {
      allowed: false,
      action: 'block',
      spamScore: 75,
      flags,
      reason: 'Excessive or repetitive emojis detected.'
    };
  }
  if (sym.isEmojiOnly && sym.emojiCount > 5) {
    flags.push('emoji_heavy');
    spamScore += 25;
  }

  // 6. Duplicate / Repeated Comment Detection
  if (userId) {
    const dupWindowSec = config.comments.duplicateWindowSeconds || 300;
    const cutoff = new Date(Date.now() - dupWindowSec * 1000);
    const normalizedCandidate = normalizeForDuplicate(normalized);

    if (normalizedCandidate.length > 0) {
      const recentFilter = {
        user: userId,
        createdAt: { $gte: cutoff },
        isDeleted: { $ne: true }
      };
      if (existingCommentId) {
        recentFilter._id = { $ne: existingCommentId };
      }

      const recentComments = await Comment.find(recentFilter)
        .sort({ createdAt: -1 })
        .limit(10)
        .select('content contentId')
        .lean();

      const isHarmlessShort = HARMLESS_SHORT_REPLIES.has(normalizedCandidate);
      let sameShortCount = 0;

      for (const prev of recentComments) {
        const prevNorm = normalizeForDuplicate(prev.content);
        if (!prevNorm) continue;

        if (isHarmlessShort && prevNorm === normalizedCandidate) {
          sameShortCount++;
          // Allow occasional "Thanks" across videos, block only rapid flooding (>= 3 identical short comments on same content or in 5 min)
          if (sameShortCount >= 3 || (contentId && String(prev.contentId) === String(contentId))) {
            flags.push('duplicate_comment');
            return {
              allowed: false,
              action: 'block',
              spamScore: 80,
              flags,
              reason: 'Duplicate comment detected within a short time window.'
            };
          }
          continue;
        }

        if (prevNorm === normalizedCandidate || computeSimilarity(normalizedCandidate, prevNorm) >= 0.88) {
          flags.push('duplicate_comment');
          return {
            allowed: false,
            action: 'block',
            spamScore: 85,
            flags,
            reason: 'You have already posted a very similar comment recently.'
          };
        }
      }
    }
  }

  // Flag for moderator review if borderline profanity/high spam score, otherwise clean
  const action = flags.includes('profanity') || spamScore >= 35 ? 'flag' : 'clean';
  return {
    allowed: true,
    action,
    spamScore,
    flags,
    reason: action === 'flag' ? profanity.reason || 'Flagged by automated safety filter.' : ''
  };
};

/**
 * Record automated moderation or rejection event
 */
const logAutomatedSafetyEvent = async ({
  targetType = 'Comment',
  targetId = null,
  commentId = null,
  userId = null,
  actionType,
  previousStatus = '',
  newStatus = '',
  reason = '',
  metadata = {}
}) => {
  try {
    await ModerationRecord.create({
      targetType,
      targetId,
      comment: commentId,
      user: userId,
      actionType,
      previousStatus,
      newStatus,
      reason,
      source: 'automated',
      metadata
    });
  } catch {
    // Non-blocking audit record write
  }
};

module.exports = {
  evaluateCommentSafety,
  logAutomatedSafetyEvent,
  checkProfanity,
  analyzeUrls,
  analyzeSymbolsAndEmojis,
  containsDangerousMarkup,
  normalizeForDuplicate
};
