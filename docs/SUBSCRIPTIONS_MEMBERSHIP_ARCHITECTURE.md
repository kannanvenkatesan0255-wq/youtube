# VidTube Complete Subscription, Membership, Razorpay & Entitlements Architecture

## 1. Tiers, Billing Durations & Central Configuration
VidTube configures four tiers (`free`, `bronze`, `silver`, `gold`) inside the MongoDB `MembershipPlan` collection:
- Supports **Monthly (`30d`)**, **Quarterly (`90d`)**, and **Yearly (`365d`)** pricing & validity durations (`billingDurations`).
- Supports tier entitlements:
  - `maxStreamingQuality` & `allowedStreamingQualities` (`360p`, `480p`, `720p`, `1080p`, `auto`)
  - `dailyWatchLimitMinutes` (`0` = unlimited, tracked atomically in `QuotaBucket` under `periodType: 'daily_watch'`)
  - `dailyDownloadLimit`, `monthlyDownloadLimit`, `maxConcurrentDownloads`, `maxDevices`
  - `premiumContentAccess` / `allowedContentTiers`, `courseAccess`, `priorityAccess`, `adFree`, `fasterStreamingPriority`
- Paid tier commercial values are seeded as configurable placeholders (`isDefaultPlaceholder: true`) editable by Administrators (`ADMIN` / `SUPER_ADMIN`) in `/admin/subscriptions`.

## 2. Razorpay Orders API vs Subscriptions API
- **One-Time Period Billing (Razorpay Orders API):** Default when `razorpayPlanId` is omitted on a plan duration. Calls `razorpay.orders.create(...)`, opens Razorpay Checkout (`rzp_test_*` in Test Mode), and verifies timing-safe HMAC-SHA256 over `razorpay_order_id|razorpay_payment_id` against `RAZORPAY_KEY_SECRET`.
- **Recurring Billing (Razorpay Subscriptions API):** Used automatically when an administrator populates a tier's `razorpayPlanId` and auto-renewal is selected. Calls `razorpay.subscriptions.create(...)`, verifies `razorpay_payment_id|razorpay_subscription_id`, and handles `subscription.charged`, `subscription.cancelled`, and `subscription.halted` webhooks.
- **Note:** Internally tracked manual/one-time expiries are never misrepresented as automatic recurring Razorpay charges (`renewalStatus: 'manual'` vs `'scheduled'`).

## 3. Payment Reconciliation, PDF Invoices & Email Retries
- Every captured payment idempotently generates an `Invoice` document (`VT-INV-YYYYMMDD-XXXXXX`) with genuine PDF rendering via `pdfkit` (`GET /api/memberships/invoices/:invoiceId/pdf`).
- Tax/GST registration lines are included ONLY when configured by Admin in **Admin -> Subscriptions -> Invoice Business/Tax Config** (`PlatformSetting.invoiceBusinessDetails`); VidTube never fabricates tax IDs.
- Transactional emails queue into `EmailJob` with unique `idempotencyKey`, attaching the generated PDF invoice. When SMTP is unconfigured (`SMTP_*` blank), jobs record `skipped_unconfigured` honestly; transient SMTP errors trigger exponential-backoff retries via `scheduler.service.js`.

## 4. Automated Lifecycle & Entitlements
- Background scheduler (`scheduler.service.js`) runs periodic batches to expire elapsed paid memberships idempotently, downgrade to Free preserving all user watch history, playlists, download history, and invoices, issue renewal reminders, reconcile stale pending Razorpay orders, and retry failed emails.
- Centralized entitlement checks (`entitlement.service.js`) gate `/api/videos/:id/playback`, `/api/videos/:id`, `/api/courses/:courseId`, `/api/downloads/*`, and client HLS level capping (`VideoPlayer.jsx`).
