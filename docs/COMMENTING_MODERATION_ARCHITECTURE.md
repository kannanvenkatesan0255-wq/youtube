# VidTube Advanced Multilingual Commenting, Anti-Spam & Moderation Architecture

This document details the architecture, schemas, API endpoints, security rules, translation pipeline, and testing procedures for VidTube's upgraded commenting and community moderation system.

---

## 1. System Overview

The system upgrades VidTube video (`/watch/:videoId`) and Shorts (`/shorts/:shortId`) discussions into a multilingual, real-time, anti-abuse platform while preserving complete backward compatibility with Phases 1–10.

---

## 2. Database Models & Relationships

| Collection | Model File | Responsibility & Key Indexes |
|---|---|---|
| `comments` | `server/src/models/Comment.js` | Top-level & 1-level replies; stores `content`, `originalContent`, `detectedLanguage`, `isEdited`, `editedAt`, `version` (optimistic locking), `isDeleted`, `deletedAt`, `mentions`, `moderationStatus`, `moderationFlags`, `reportCount`, `spamScore`. Indexed by `(contentId, contentType, parentComment, createdAt)` and `(likesCount)`. |
| `translationcaches` | `server/src/models/TranslationCache.js` | Caches successful translations keyed by `(originalTextHash, sourceLanguage, targetLanguage)` with MongoDB TTL `expiresAt` (default 30 days). |
| `commentmentions` | `server/src/models/CommentMention.js` | Validated links between comments and registered mentioned users `(comment, mentionedUser)` unique index + `notificationSent`. |
| `commentedithistories` | `server/src/models/CommentEditHistory.js` | Immutable history of edits (`previousText`, `updatedText`, `version`, `editor`, `editedAt`). |
| `moderationrecords` | `server/src/models/ModerationRecord.js` | Audit trail for automated safety events (`auto_blocked`, `auto_flagged`, `captcha_challenge_triggered`, `rate_limit_*`) and manual moderator decisions (`internalNotes` never exposed publicly). |
| `reports` | `server/src/models/Report.js` | User-submitted safety reports with duplicate prevention, `assignedModerator`, and atomic resolution status locking. |
| `abusettrackers` | `server/src/models/AbuseTracker.js` | Shared MongoDB TTL store for distributed rate limits and per-user/IP suspicious attempt scoring + CAPTCHA challenge triggers. |
| `users` | `server/src/models/User.js` | Extended with `preferredLanguage`, `publicLocation`, `showLocationPublicly` (opt-in privacy flag), `notificationPreferences`, `commentRestrictedUntil`, `warningCount`, and `role: 'moderator'` support. |

---

## 3. Multilingual Translation & Cache Pipeline

1. **Language Detection (`language.service.js`)**: Deterministic Unicode script detection (`ta`, `hi`, `te`, `kn`, `ml`, `bn`, `ar`, `ru`, `ko`, `ja`, `zh`) combined with Latin stopword & diacritic analysis (`es`, `fr`, `de`, `pt`, `it`, `en`).
2. **Translation Providers (`translation.service.js`)**: Configured via `TRANSLATION_PROVIDER` (`google` | `deepl` | `libretranslate` | `mymemory`) keeping all credentials strictly in `server/.env`.
3. **Mention Preservation**: `@username` tokens are masked before external translation and restored deterministically afterward so usernames never get corrupted across languages.
4. **Honest Error Handling**: Timeouts (`504`), provider rate limits (`429`), unsupported languages (`400`), and unconfigured provider credentials (`503`) fail cleanly while keeping original text visible with a Retry UI.
5. **Caching**: Successful provider responses are cached in `TranslationCache` by SHA-256 text hash + `(sourceLanguage, targetLanguage)` with TTL expiration.

---

## 4. Automated Profanity, Spam, Link Safety & Rate Limiting

### Profanity & Abuse (`contentSafety.service.js`)
- Evaluates Unicode NFKC-normalized text and leetspeak-normalized variants (`@->a`, `3->e`, `1->i`, `0->o`, `$->s`).
- Supports English, Tamil, Hindi, Spanish, French, German wordlists plus live admin-managed `PlatformSetting.profanityWordList`.
- Uses word-boundary checks so harmless words (e.g., `"classic"`, `"assessment"`, `"pass"`) are never blocked by careless substring matching.

### Spam & Link Safety
- Rejects `<script>`, HTML event handlers, `javascript:`, `data:text/html` payloads.
- Rejects known URL shorteners (`bit.ly`, `tinyurl.com`, `t.co`, etc.), obfuscated links (`evil[.]com`), executable links, IP phishing URLs, and admin-blocked domains.
- Rejects excessive special-character runs, repetitive emoji flooding (`>=8` repeated identical emojis or `>=20` total), and near-duplicate comments posted within `COMMENT_DUPLICATE_WINDOW_SECONDS`.

### Distributed Rate Limiting & CAPTCHA (`rateLimiter.js`, `captcha.service.js`)
- MongoDB-backed limiters return **HTTP 429** with `Retry-After` headers across creation, replies, edits, reports, translation, and mention lookup.
- After repeated blocked attempts (`CAPTCHA_SUSPICIOUS_THRESHOLD`, default 3), requests require server-verified Cloudflare Turnstile or Google reCAPTCHA tokens (`POST /api/comments/captcha/verify` or `captchaToken` in payload). Verification rejects forged or unconfigured server tokens rather than faking passes.

---

## 5. Sorting & Deleted Parent Behavior

- **Sorting Options**: `newest`, `oldest`, `most_liked`, and `most_relevant` (transparent aggregation scoring likes, replies, recency decay, and substance without using dislikes alone; tied consistently on `_id`).
- **Deleted Parent Comments**: Deleting a parent comment that has existing replies triggers soft deletion (`isDeleted: true`), masks content as `"This comment has been deleted."`, preserves all child replies, and rejects new replies (`400`) on that deleted parent.
- **Simultaneous Edit Concurrency**: `PATCH /api/comments/:commentId` performs atomic conditional matching on `version`. Stale edits receive **HTTP 409 `EDIT_CONFLICT`** with `{ latestComment }` so the user can reload and avoid overwriting changes.

---

## 6. Moderator vs Administrator Permissions

| Capability | Ordinary User | Moderator (`moderator`) | Admin / Super Admin |
|---|---|---|---|
| Create/Edit/Delete own comments (within time limit) | Yes | Yes | Yes |
| Report inappropriate comments / append context | Yes | Yes | Yes |
| View comment moderation queue, full context & moderation records | No | Yes | Yes |
| Approve, flag, warn, restrict, remove, restore comments | No | Yes | Yes |
| Resolve / reject user safety reports | No | Yes | Yes |
| Manage user accounts, roles, global settings, announcements, audit logs | No | **No (403)** | Yes |

---

## 7. API Endpoints Summary

- `GET /api/comments/languages` — Supported languages & public config
- `GET /api/comments/mentions/search?q=` — Registered user autocomplete for `@mentions`
- `POST /api/comments/captcha/verify` — Backend CAPTCHA verification
- `GET /api/comments/:contentType/:contentId?sort=&page=&limit=` — Paginated & sorted comments
- `POST /api/comments/:contentType/:contentId` — Post validated multilingual comment
- `POST /api/comments/:commentId/replies` — Reply (1-level depth max)
- `GET /api/comments/:commentId/replies` — Paginated replies
- `PATCH /api/comments/:commentId` — Time-limited & concurrency-checked edit
- `DELETE /api/comments/:commentId` — Soft delete with reply preservation
- `POST /api/comments/:commentId/translate` — Cached backend translation
- `GET /api/comments/:commentId/history` — Author edit history & moderator records
- `POST /api/comments/:commentId/reaction` — Toggle/switch like or dislike
- `POST /api/reports` & `PATCH /api/reports/:contentId/append` — Community safety reports
- `GET /api/admin/comments/:commentId` & `GET /api/admin/moderation-records` — Full moderation context & logs
- `PATCH /api/admin/users/:userId/comment-restriction` — Temporary user commenting restriction

---

## 8. Running Automated Tests

```bash
# Run full Advanced Multilingual Commenting & Moderation Suite (42 checks)
npm run test:comments --workspace=server

# Run full platform regression suites
npm run test:e2e --workspace=server
npm run test:phase9 --workspace=server
npm run test:engagement --workspace=server
```
