/**
 * SMS OTP Delivery Provider Interface
 * Uses Twilio when explicitly configured; refuses fake delivery when unconfigured.
 */
const { config } = require('../config/env');
const { ApiError } = require('../utils/apiError');

let testSmsSender = null;

const _setSmsSenderForTest = (fn) => {
  testSmsSender = typeof fn === 'function' ? fn : null;
};

const getSmsProviderStatus = () => ({
  provider: config.sms.provider,
  isConfigured: Boolean(config.sms.isConfigured || testSmsSender),
  requiredEnvVariables: [
    'SMS_PROVIDER=twilio',
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_FROM_NUMBER'
  ]
});

const maskPhoneNumber = (phone = '') => {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  if (raw.length <= 4) return '****';
  return `${raw.slice(0, Math.min(3, raw.length - 4))}****${raw.slice(-4)}`;
};

const sendOtpSms = async ({ to, otp, expiresInMinutes = 5, context = {} }) => {
  if (!to) {
    throw new ApiError(400, 'No verified mobile number is available for SMS OTP delivery.');
  }

  if (testSmsSender) {
    return testSmsSender({ to, otp, expiresInMinutes, context });
  }

  if (!config.sms.isConfigured) {
    throw new ApiError(
      503,
      'SMS OTP provider is not configured on the server. Use Email verification or ask the administrator to configure SMS_PROVIDER, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER.'
    );
  }

  if (config.sms.provider === 'twilio') {
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
      config.sms.twilioAccountSid
    )}/Messages.json`;
    const authHeader = Buffer.from(
      `${config.sms.twilioAccountSid}:${config.sms.twilioAuthToken}`
    ).toString('base64');

    const body = new URLSearchParams({
      From: config.sms.twilioFromNumber,
      To: to,
      Body: `VidTube security verification code: ${otp}. Valid for ${expiresInMinutes} minutes. Do not share this code with anyone.`
    });

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: body.toString()
    });

    if (!res.ok) {
      throw new ApiError(502, 'Failed to deliver SMS verification code through SMS provider.');
    }

    return { delivered: true, provider: 'twilio' };
  }

  throw new ApiError(503, 'Configured SMS provider is unsupported.');
};

module.exports = {
  getSmsProviderStatus,
  maskPhoneNumber,
  sendOtpSms,
  _setSmsSenderForTest
};
