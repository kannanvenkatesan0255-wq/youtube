/**
 * Email Service (Password Recovery + Reliable Transactional Subscription Emails)
 * Sends emails via configured SMTP provider, attaches PDF invoices when available,
 * uses database-backed EmailJob idempotency & retry tracking, and never reports sent if SMTP failed/unconfigured.
 */
const nodemailer = require('nodemailer');
const { config } = require('../config/env');
const { logger } = require('../utils/logger');
const { EmailJob } = require('../models/EmailJob');
const { Invoice } = require('../models/Invoice');
const { renderInvoicePdfBuffer } = require('./invoice.service');

let transporter = null;
let testTransporterOverride = null;

if (config.smtp.isConfigured) {
  try {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: {
        user: config.smtp.user,
        pass: config.smtp.pass
      }
    });
    logger.info(`SMTP Transporter configured with host: ${config.smtp.host}`);
  } catch (error) {
    logger.error('Failed to configure SMTP Transporter:', error.message);
  }
} else {
  logger.info('SMTP service in development mode (password resets logged; subscription emails await SMTP configuration).');
}

const _setEmailTransporterForTest = (customTransporter) => {
  testTransporterOverride = customTransporter;
};

const getActiveTransporter = () => {
  if (testTransporterOverride) {
    return testTransporterOverride;
  }
  if (transporter && config.smtp.isConfigured) {
    return transporter;
  }
  return null;
};

/**
 * Send password reset email (Phase 2 preserved)
 */
const sendPasswordResetEmail = async (email, resetToken, name = 'Creator') => {
  const resetUrl = `${config.clientUrl}/reset-password/${resetToken}`;
  const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: 'Roboto', Arial, sans-serif; background-color: #f9f9f9; margin: 0; padding: 24px; color: #0f0f0f; }
        .card { max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e5e5e5; padding: 32px; }
        .btn { display: inline-block; background-color: #0f0f0f; color: #ffffff !important; padding: 12px 28px; border-radius: 24px; text-decoration: none; font-weight: 500; font-size: 14px; margin-top: 20px; }
      </style>
    </head>
    <body>
      <div class="card">
        <h2>Password Reset Request</h2>
        <p>Hi ${name}, click the button below to reset your VidTube password (valid for 15 minutes):</p>
        <p><a href="${resetUrl}" class="btn">Reset Password</a></p>
      </div>
    </body>
    </html>
  `;

  const active = getActiveTransporter();
  if (active) {
    try {
      await active.sendMail({
        from: config.smtp.from,
        to: email,
        subject: 'VidTube — Reset Your Password',
        text: `Hi ${name}, reset your password using this link: ${resetUrl}`,
        html: htmlContent
      });
      return { sent: true, mode: 'smtp' };
    } catch (error) {
      logger.error(`Failed to send email via SMTP to ${email}:`, error.message);
    }
  }

  console.log('\n======================================================');
  console.log('   VIDTUBE PASSWORD RESET LINK (DEV CONSOLE)');
  console.log('======================================================');
  console.log(`To: ${email}\nReset URL: ${resetUrl}`);
  console.log('======================================================\n');
  return { sent: false, mode: 'console_fallback' };
};

/**
 * Build email subject, HTML & text body for subscription lifecycle events
 */
const renderSubscriptionEmailContent = ({ templateType, payload = {} }) => {
  const planName = payload.planName || payload.planTier || 'VidTube Membership';
  const billingCycle = payload.billingCycle || 'monthly';
  const amountDisplay = payload.amountDisplay || '';
  const invoiceNumber = payload.invoiceNumber || '';
  const startStr = payload.startDate ? new Date(payload.startDate).toUTCString() : '';
  const endStr = payload.expiryDate ? new Date(payload.expiryDate).toUTCString() : '';
  const renewalStr = payload.nextRenewalDate ? new Date(payload.nextRenewalDate).toUTCString() : 'Manual / On Demand';
  const supportEmail = config.subscriptions.supportEmail;

  const subjectMap = {
    payment_success: `VidTube Payment Confirmed — ${planName} (${invoiceNumber || 'Receipt'})`,
    subscription_activated: `Welcome to VidTube ${planName}!`,
    renewal_success: `VidTube Subscription Renewed — ${planName}`,
    renewal_failed: `Action Required: VidTube Subscription Renewal Failed`,
    payment_failed: `VidTube Payment Failed — ${planName}`,
    upcoming_expiry: `Reminder: Your VidTube ${planName} Plan Expires Soon`,
    subscription_expired: `Your VidTube Paid Subscription Has Expired`,
    subscription_cancelled: `VidTube Subscription Cancellation Confirmed`,
    subscription_upgraded: `VidTube Plan Upgraded to ${planName}`,
    subscription_downgraded: `VidTube Plan Downgrade Notice — ${planName}`
  };

  const subject = subjectMap[templateType] || `VidTube Membership Update — ${planName}`;

  const rows = [
    planName && `<li><strong>Plan:</strong> ${planName} (${billingCycle})</li>`,
    amountDisplay && `<li><strong>Amount:</strong> ${amountDisplay}</li>`,
    invoiceNumber && `<li><strong>Invoice Number:</strong> ${invoiceNumber}</li>`,
    payload.razorpayPaymentId && `<li><strong>Razorpay Payment ID:</strong> ${payload.razorpayPaymentId}</li>`,
    payload.razorpayOrderId && `<li><strong>Razorpay Order ID:</strong> ${payload.razorpayOrderId}</li>`,
    startStr && `<li><strong>Start Date:</strong> ${startStr}</li>`,
    endStr && `<li><strong>Validity / Expiry:</strong> ${endStr}</li>`,
    payload.expiryDate && `<li><strong>Next Renewal:</strong> ${renewalStr}</li>`,
    payload.reason && `<li><strong>Details:</strong> ${payload.reason}</li>`
  ].filter(Boolean);

  const html = `
    <!DOCTYPE html>
    <html>
    <body style="font-family: Arial, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
      <div style="max-width:560px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:28px;">
        <h2 style="margin-top:0;">${subject}</h2>
        <p>Hi ${payload.userName || 'Creator'},</p>
        <p>${payload.summary || 'Here are the updated details for your VidTube membership.'}</p>
        <ul style="line-height:1.7; padding-left:20px;">${rows.join('')}</ul>
        <p style="margin-top:20px;">
          Manage your membership, download invoices, or update billing anytime at
          <a href="${config.clientUrl}/subscription">${config.clientUrl}/subscription</a>.
        </p>
        <hr style="border:none; border-top:1px solid #e2e8f0; margin:20px 0;" />
        <p style="font-size:12px; color:#64748b;">Need help? Contact ${supportEmail}</p>
      </div>
    </body>
    </html>
  `;

  const text = `${subject}\n\nHi ${payload.userName || 'Creator'},\n${payload.summary || ''}\nPlan: ${planName} (${billingCycle})\n${invoiceNumber ? `Invoice: ${invoiceNumber}\n` : ''}${amountDisplay ? `Amount: ${amountDisplay}\n` : ''}${endStr ? `Expires: ${endStr}\n` : ''}\nManage: ${config.clientUrl}/subscription\nSupport: ${supportEmail}`;

  return { subject, html, text };
};

/**
 * Attempt single EmailJob delivery via active SMTP transporter
 */
const attemptEmailJobDelivery = async (jobDoc) => {
  const active = getActiveTransporter();
  if (!active) {
    jobDoc.status = 'skipped_unconfigured';
    jobDoc.lastError = 'SMTP email provider credentials are not configured in server/.env.';
    await jobDoc.save();
    return jobDoc.toObject();
  }

  const { subject, html, text } = renderSubscriptionEmailContent({
    templateType: jobDoc.templateType,
    payload: jobDoc.payload
  });

  const attachments = [];
  if (jobDoc.invoiceId) {
    const invoice = await Invoice.findById(jobDoc.invoiceId).lean();
    if (invoice) {
      const pdfBuf = await renderInvoicePdfBuffer(invoice);
      attachments.push({
        filename: `${invoice.invoiceNumber}.pdf`,
        content: pdfBuf,
        contentType: 'application/pdf'
      });
    }
  }

  jobDoc.attempts += 1;
  try {
    await active.sendMail({
      from: config.smtp.from,
      to: jobDoc.toEmail,
      subject,
      html,
      text,
      attachments
    });
    jobDoc.status = 'sent';
    jobDoc.sentAt = new Date();
    jobDoc.lastError = '';
    await jobDoc.save();
  } catch (err) {
    jobDoc.status = 'failed';
    jobDoc.lastError = err.message || 'SMTP delivery failed';
    // Exponential backoff retry schedule
    const backoffMinutes = Math.min(60, 2 ** jobDoc.attempts);
    jobDoc.nextRetryAt = new Date(Date.now() + backoffMinutes * 60 * 1000);
    await jobDoc.save();
    logger.error(`Subscription email job [${jobDoc._id}] failed: ${jobDoc.lastError}`);
  }

  return jobDoc.toObject();
};

/**
 * Queue idempotent subscription notification email and attempt immediate dispatch
 */
const queueSubscriptionEmail = async ({
  idempotencyKey,
  userId,
  toEmail,
  templateType,
  payload = {},
  invoiceId = null
}) => {
  if (!toEmail) return null;

  const existing = await EmailJob.findOne({ idempotencyKey }).lean();
  if (existing) {
    return existing;
  }

  const { subject } = renderSubscriptionEmailContent({ templateType, payload });

  let jobDoc;
  try {
    jobDoc = await EmailJob.create({
      idempotencyKey,
      user: userId,
      toEmail,
      templateType,
      subject,
      payload,
      invoiceId,
      status: 'pending'
    });
  } catch (err) {
    if (err.code === 11000) {
      return EmailJob.findOne({ idempotencyKey }).lean();
    }
    throw err;
  }

  return attemptEmailJobDelivery(jobDoc);
};

/**
 * Background retry worker for failed or pending subscription emails
 */
const processPendingEmailJobs = async (limit = 20) => {
  const active = getActiveTransporter();
  if (!active) return { processed: 0, skipped: true };

  const now = new Date();
  const jobs = await EmailJob.find({
    status: { $in: ['pending', 'failed'] },
    $expr: { $lt: ['$attempts', '$maxAttempts'] },
    nextRetryAt: { $lte: now }
  }).limit(limit);

  let sentCount = 0;
  for (const job of jobs) {
    const res = await attemptEmailJobDelivery(job);
    if (res.status === 'sent') sentCount += 1;
  }

  return { processed: jobs.length, sent: sentCount };
};

module.exports = {
  sendPasswordResetEmail,
  queueSubscriptionEmail,
  processPendingEmailJobs,
  renderSubscriptionEmailContent,
  _setEmailTransporterForTest
};
