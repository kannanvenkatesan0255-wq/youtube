# VidTube Subscription-Based Video Download Management Architecture

## Overview
VidTube supports database-backed, quota-enforced offline video downloads gated by tiered subscription memberships (`Free`, `Bronze`, `Silver`, `Gold`) integrated with **Razorpay** (`checkout.js`, server-side order creation, HMAC-SHA256 payment verification, and idempotent webhooks).

## Tiers & Configurable Plan Policy
- **Free (`free`)**: **Mandatory fixed limit of 1 eligible video download per day**, 30/month, up to 480p, 1 device.
- **Bronze (`bronze`) / Silver (`silver`) / Gold (`gold`)**: Seeded with administrator-configurable placeholder defaults (`isDefaultPlaceholder: true`). Administrators (`ADMIN` / `SUPER_ADMIN`) can tune prices (in paise), billing cycles, daily/monthly quotas, allowed resolutions, max concurrent downloads, and max registered devices directly from **Admin Control Center -> Plans & Downloads (`/admin/downloads`)** without editing source code.

## Security & Quota Guarantees
1. **Server-Authoritative Timezone & Quotas**: Daily (`YYYY-MM-DD`) and monthly (`YYYY-MM`) buckets in `QuotaBucket` derive strictly from `PlatformSetting.platformTimezone` (default `UTC`). Client clocks are never trusted.
2. **Atomic Concurrency-Safe Reservation**: Uses conditional atomic `findOneAndUpdate({ used: { $lt: limit } }, { $inc: { used: 1 } })` on daily then monthly buckets (compensating daily if monthly fails), guaranteeing concurrent requests/tabs cannot exceed remaining quota even on standalone MongoDB instances without replica sets.
3. **Short-Lived Signed Download Stream URLs**: `POST /api/downloads/authorize` issues a short-lived HMAC-SHA256 token tied to `(sessionId, userId, videoId, exp)` and stores its SHA-256 hash on `DownloadSession`. `GET /api/downloads/stream/:sessionId?token=...` enforces `Range` (`206 Partial Content`), hides underlying storage/Cloudinary URLs, counts transferred bytes, and triggers safe rollback if upstream delivery fails at 0 bytes.
4. **Duplicate & Idempotent Handling**: Repeat downloads of the same `(video, quality)` within `duplicateDownloadWindowHours` (default 24h) do not consume extra quota; `Idempotency-Key` headers prevent double-charges on duplicate clicks.
5. **Genuine Razorpay Verification**: No simulated payments are permitted when Razorpay keys are absent (`503`). Live/test upgrades require timing-safe HMAC verification of `razorpay_order_id|razorpay_payment_id` against `RAZORPAY_KEY_SECRET` and signed `x-razorpay-signature` verification over exact raw request bytes for webhooks (`/api/webhooks/razorpay`).

## Key API Endpoints
- `GET /api/memberships/plans` — Public tier comparison & configuration status
- `GET /api/memberships/me` — Active user membership & daily/monthly quota summary
- `POST /api/memberships/orders` — Create Razorpay checkout order
- `POST /api/memberships/verify` — Verify Razorpay payment HMAC & activate tier
- `POST /api/memberships/cancel` / `downgrade` — Period-end cancellation / downgrade scheduling
- `POST /api/webhooks/razorpay` — Idempotent signed Razorpay webhook handler
- `GET /api/downloads/eligibility/:videoId` — Full eligibility & quota check
- `POST /api/downloads/authorize` — Reserve quota & issue signed stream URL
- `GET /api/downloads/stream/:sessionId` — Authenticated HMAC stream with `Range` support
- `GET /api/downloads/history` & `DELETE /api/downloads/history/:historyId` — User download history (hides from user without deleting admin audit logs)
- `GET /api/downloads/devices` & `DELETE /api/downloads/devices/:deviceId` — Registered download devices
- `GET /api/admin/downloads/overview`, `/logs`, `/payments`, `PATCH /api/admin/plans/:tier`, `PATCH /api/admin/downloads/sessions/:sessionId/revoke` — Strict `ADMIN`/`SUPER_ADMIN` governance
