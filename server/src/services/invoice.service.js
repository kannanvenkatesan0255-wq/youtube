/**
 * Invoice Generation & PDF Rendering Service
 * Creates immutable invoice records for verified payments and renders genuine binary PDFs with PDFKit.
 * Never fabricates GST/tax registration numbers or business addresses unless configured by Admin.
 */
const PDFDocument = require('pdfkit');
const { Invoice } = require('../models/Invoice');
const { PaymentTransaction } = require('../models/PaymentTransaction');
const PlatformSetting = require('../models/PlatformSetting');
const User = require('../models/User');
const { config } = require('../config/env');
const { ApiError } = require('../utils/apiError');

const formatPaise = (paise, currency = 'INR') => {
  const num = ((Number(paise) || 0) / 100).toFixed(2);
  return `${currency} ${num}`;
};

/**
 * Generate unique chronological invoice number
 */
const generateInvoiceNumber = (prefix = 'VT-INV') => {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
};

/**
 * Create an immutable Invoice record idempotently for a verified captured PaymentTransaction
 */
const issueInvoiceForTransaction = async ({ transaction, membership, plan }) => {
  if (!transaction) return null;

  const existing = await Invoice.findOne({ transaction: transaction._id }).lean();
  if (existing) {
    return existing;
  }

  const [user, settings] = await Promise.all([
    User.findById(transaction.user).select('name email username').lean(),
    PlatformSetting.findOne({ key: 'platform_config' }).lean()
  ]);

  const biz = settings?.invoiceBusinessDetails || {};
  const prefix = (biz.invoicePrefix || 'VT-INV').trim();
  const invoiceNumber = transaction.invoiceNumber || generateInvoiceNumber(prefix);

  // Only compute tax line if Admin configured taxRatePercent > 0; never invent tax values
  const taxRatePercent = Number(biz.taxRatePercent) || 0;
  const totalAmountPaise = Number(transaction.amountInPaise) || 0;
  let subtotalPaise = totalAmountPaise;
  let taxAmountPaise = 0;
  if (taxRatePercent > 0 && totalAmountPaise > 0) {
    subtotalPaise = Math.round(totalAmountPaise / (1 + taxRatePercent / 100));
    taxAmountPaise = totalAmountPaise - subtotalPaise;
  }

  const invoice = await Invoice.create({
    invoiceNumber,
    user: transaction.user,
    membership: membership?._id || transaction.membership || null,
    transaction: transaction._id,
    planTier: transaction.planTier,
    planNameSnapshot: plan?.name || membership?.planNameSnapshot || transaction.planTier,
    billingCycle: transaction.billingCycle || membership?.billingCycle || 'monthly',
    startDate: membership?.startDate || new Date(),
    expiryDate: membership?.endDate || new Date(Date.now() + 30 * 86400000),
    nextRenewalDate: membership?.nextRenewalDate || null,
    subtotalPaise,
    taxAmountPaise,
    totalAmountPaise,
    currency: transaction.currency || 'INR',
    taxLabel: biz.taxLabel || '',
    taxId: biz.taxId || '',
    taxRatePercent,
    businessSnapshot: {
      companyName: biz.companyName || config.subscriptions.platformName || 'VidTube',
      supportEmail: biz.supportEmail || config.subscriptions.supportEmail || '',
      supportPhone: biz.supportPhone || '',
      businessAddress: biz.businessAddress || ''
    },
    customerSnapshot: {
      name: user?.name || 'VidTube Member',
      email: user?.email || '',
      username: user?.username || ''
    },
    razorpayPaymentId: transaction.razorpayPaymentId || '',
    razorpayOrderId: transaction.razorpayOrderId || '',
    paymentStatus: transaction.status || 'captured',
    status: transaction.status === 'refunded' ? 'refunded' : 'issued',
    issuedAt: transaction.capturedAt || new Date()
  });

  await PaymentTransaction.updateOne(
    { _id: transaction._id, invoiceNumber: null },
    { $set: { invoiceNumber: invoice.invoiceNumber } }
  );

  return invoice.toObject();
};

/**
 * Render an Invoice record into a real PDF Buffer using PDFKit
 */
const renderInvoicePdfBuffer = (invoice) =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const company = invoice.businessSnapshot?.companyName || 'VidTube';

    // Header
    doc.fontSize(22).font('Helvetica-Bold').text(company, 50, 50);
    doc.fontSize(10).font('Helvetica').fillColor('#555555').text('SUBSCRIPTION PAYMENT INVOICE', 50, 78);

    doc.fillColor('#000000').fontSize(10).font('Helvetica-Bold').text(`Invoice #: ${invoice.invoiceNumber}`, 340, 50, { align: 'right' });
    doc.font('Helvetica').text(`Issued: ${new Date(invoice.issuedAt).toUTCString()}`, 300, 66, { align: 'right' });
    doc.text(`Status: ${String(invoice.status).toUpperCase()}`, 340, 82, { align: 'right' });

    doc.moveTo(50, 110).lineTo(545, 110).strokeColor('#dddddd').stroke();

    // Seller & Customer blocks
    let y = 128;
    doc.font('Helvetica-Bold').fontSize(10).text('From:', 50, y);
    doc.font('Helvetica').fontSize(9.5).text(company, 50, y + 15);
    if (invoice.businessSnapshot?.businessAddress) {
      doc.text(invoice.businessSnapshot.businessAddress, 50, y + 29, { width: 220 });
    }
    if (invoice.businessSnapshot?.supportEmail) {
      doc.text(`Support: ${invoice.businessSnapshot.supportEmail}`, 50, y + 55);
    }
    if (invoice.taxId) {
      doc.text(`${invoice.taxLabel || 'Tax ID'}: ${invoice.taxId}`, 50, y + 69);
    }

    doc.font('Helvetica-Bold').fontSize(10).text('Billed To:', 320, y);
    doc.font('Helvetica').fontSize(9.5).text(invoice.customerSnapshot?.name || 'Member', 320, y + 15);
    if (invoice.customerSnapshot?.email) {
      doc.text(invoice.customerSnapshot.email, 320, y + 29);
    }
    if (invoice.customerSnapshot?.username) {
      doc.text(`@${invoice.customerSnapshot.username}`, 320, y + 43);
    }

    // Payment references
    y = 225;
    doc.rect(50, y, 495, 58).fillColor('#f7f7f7').fill();
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(9.5).text('Razorpay Transaction Details', 62, y + 10);
    doc.font('Helvetica').fontSize(9).text(`Order ID: ${invoice.razorpayOrderId || 'N/A'}`, 62, y + 26);
    doc.text(`Payment ID: ${invoice.razorpayPaymentId || 'N/A'}`, 260, y + 26);
    doc.text(
      `Subscription Period: ${new Date(invoice.startDate).toISOString().slice(0, 10)} to ${new Date(invoice.expiryDate).toISOString().slice(0, 10)}`,
      62,
      y + 41
    );

    // Line items table
    y = 305;
    doc.font('Helvetica-Bold').fontSize(10).text('Description', 50, y);
    doc.text('Billing Cycle', 290, y);
    doc.text('Amount', 440, y, { align: 'right', width: 105 });
    doc.moveTo(50, y + 16).lineTo(545, y + 16).strokeColor('#cccccc').stroke();

    y += 28;
    doc.font('Helvetica').fontSize(10).text(`VidTube ${invoice.planNameSnapshot} Membership`, 50, y);
    doc.text(String(invoice.billingCycle).toUpperCase(), 290, y);
    doc.text(formatPaise(invoice.subtotalPaise, invoice.currency), 440, y, { align: 'right', width: 105 });

    y += 32;
    doc.moveTo(50, y).lineTo(545, y).strokeColor('#eeeeee').stroke();

    // Totals
    y += 14;
    doc.font('Helvetica').fontSize(9.5).text('Subtotal:', 340, y);
    doc.text(formatPaise(invoice.subtotalPaise, invoice.currency), 440, y, { align: 'right', width: 105 });

    if (invoice.taxAmountPaise > 0) {
      y += 18;
      doc.text(`${invoice.taxLabel || 'Tax'} (${invoice.taxRatePercent}%):`, 340, y);
      doc.text(formatPaise(invoice.taxAmountPaise, invoice.currency), 440, y, { align: 'right', width: 105 });
    }

    y += 22;
    doc.font('Helvetica-Bold').fontSize(11).text('Total Paid:', 340, y);
    doc.text(formatPaise(invoice.totalAmountPaise, invoice.currency), 440, y, { align: 'right', width: 105 });

    // Footer
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#666666')
      .text(
        `This is a computer-generated invoice issued by ${company}. For billing questions contact ${invoice.businessSnapshot?.supportEmail || 'platform support'}.`,
        50,
        740,
        { width: 495, align: 'center' }
      );

    doc.end();
  });

/**
 * Fetch user invoices or single invoice PDF with ownership check
 */
const listUserInvoices = async (userId, { page = 1, limit = 20 } = {}) => {
  const skip = (Math.max(1, Number(page)) - 1) * Math.min(50, Math.max(1, Number(limit)));
  const lim = Math.min(50, Math.max(1, Number(limit)));

  const [items, total] = await Promise.all([
    Invoice.find({ user: userId }).sort({ issuedAt: -1 }).skip(skip).limit(lim).lean(),
    Invoice.countDocuments({ user: userId })
  ]);

  return { items, total, page: Number(page), limit: lim };
};

const getInvoiceForDownload = async ({ invoiceId, userId, isAdmin = false }) => {
  const invoice = await Invoice.findById(invoiceId).lean();
  if (!invoice) {
    throw new ApiError(404, 'Invoice not found.');
  }
  if (!isAdmin && invoice.user.toString() !== userId.toString()) {
    throw new ApiError(403, 'You are not authorized to access this invoice.');
  }
  const pdfBuffer = await renderInvoicePdfBuffer(invoice);
  return { invoice, pdfBuffer };
};

module.exports = {
  generateInvoiceNumber,
  issueInvoiceForTransaction,
  renderInvoicePdfBuffer,
  listUserInvoices,
  getInvoiceForDownload
};
