/**
 * Two-Step Security OTP Verification Panel
 * Shared cleanly across Password Sign-In and Google Sign-In when risk signals require verification.
 */
import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  Mail,
  Smartphone,
  MapPin,
  RefreshCw,
  ArrowLeft,
  AlertCircle,
  CheckCircle2
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import Button from '../common/Button';

const RISK_LABELS = {
  new_browser: 'New browser detected',
  new_device: 'New device or operating system',
  unrecognized_device_fingerprint: 'Unrecognized device',
  different_city: 'Different approximate city',
  different_state: 'Different approximate state/region',
  new_public_ip: 'New public IP address',
  revoked_device_trust: 'Previous device trust was revoked',
  expired_device_trust: 'Previous device trust expired',
  no_active_trusted_device: 'No active trusted device found',
  unrecognized_trust_token: 'Unrecognized device trust token'
};

export const OtpVerificationPanel = ({ challenge, onSuccess, onCancel }) => {
  const { verifyLoginOtp, sendLoginOtp } = useAuth();

  const [otp, setOtp] = useState('');
  const [selectedChannel, setSelectedChannel] = useState(challenge?.selectedChannel || 'email');
  const [maskedDestination, setMaskedDestination] = useState(challenge?.maskedDestination || '');
  const [trustDevice, setTrustDevice] = useState(true);
  const [cooldown, setCooldown] = useState(challenge?.resendCooldownSeconds || 60);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');

    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMsg('Please enter the 6-digit numeric verification code.');
      return;
    }

    setIsVerifying(true);
    const result = await verifyLoginOtp(challenge.pendingToken, cleanOtp, trustDevice);
    setIsVerifying(false);

    if (result.success) {
      onSuccess?.(result);
    } else {
      setErrorMsg(result.error || 'Invalid or expired verification code.');
    }
  };

  const handleChannelChangeOrResend = async (targetChannel, isResend = true) => {
    setErrorMsg('');
    setInfoMsg('');
    setIsResending(true);
    const res = await sendLoginOtp(challenge.pendingToken, targetChannel, isResend);
    setIsResending(false);

    if (res.success) {
      setSelectedChannel(res.data?.channel || targetChannel);
      if (res.data?.maskedDestination) {
        setMaskedDestination(res.data.maskedDestination);
      }
      setCooldown(res.data?.resendCooldownSeconds || 60);
      setInfoMsg(res.message || 'Verification code sent.');
    } else {
      setErrorMsg(res.error || 'Unable to send verification code.');
    }
  };

  const availableMethods = challenge?.availableMethods || [
    { channel: 'email', label: 'Email', destination: maskedDestination, available: true }
  ];

  const locParts = [
    challenge?.approximateLocation?.city,
    challenge?.approximateLocation?.state,
    challenge?.approximateLocation?.country
  ].filter((v) => v && v !== 'Unknown');

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/50">
        <ShieldCheck className="w-5 h-5 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-0.5" />
        <div className="text-xs text-blue-900 dark:text-blue-200 space-y-1">
          <p className="font-semibold">Extra security check required</p>
          <p className="text-blue-700 dark:text-blue-300 leading-relaxed">
            {(challenge?.riskSignals || [])
              .map((sig) => RISK_LABELS[sig] || sig)
              .slice(0, 3)
              .join(' • ') || 'Unrecognized sign-in environment'}
          </p>
          {locParts.length > 0 && (
            <p className="flex items-center gap-1 text-[11px] text-blue-700/90 dark:text-blue-300/90 pt-0.5">
              <MapPin className="w-3.5 h-3.5 flex-shrink-0" />
              <span>Approx. IP location: {locParts.join(', ')}</span>
            </p>
          )}
        </div>
      </div>

      {/* Contact Method Picker */}
      {availableMethods.length > 1 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-400">
            Verification method
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {availableMethods.map((method) => {
              const active = selectedChannel === method.channel;
              const disabled = !method.available;
              return (
                <button
                  key={method.channel}
                  type="button"
                  disabled={disabled || isResending}
                  onClick={() => handleChannelChangeOrResend(method.channel, false)}
                  className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-left text-xs transition ${
                    active
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-neutral-200 dark:border-neutral-700 text-[#0f0f0f] dark:text-[#f1f1f1]'
                  } ${disabled ? 'opacity-50 cursor-not-allowed' : 'hover:border-blue-400'}`}
                >
                  {method.channel === 'sms' ? (
                    <Smartphone className="w-4 h-4 flex-shrink-0" />
                  ) : (
                    <Mail className="w-4 h-4 flex-shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold">{method.label}</div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                      {method.destination}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 flex items-start gap-2 text-red-600 dark:text-red-400 text-xs">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {infoMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 flex items-start gap-2 text-emerald-700 dark:text-emerald-300 text-xs">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span>{infoMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="login-otp-input"
            className="block text-xs font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-400 mb-1.5"
          >
            6-digit code sent to {maskedDestination || 'your contact'}
          </label>
          <input
            id="login-otp-input"
            type="text"
            inputMode="numeric"
            maxLength={6}
            autoFocus
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            className="w-full px-4 py-3 text-center tracking-[0.45em] font-mono text-lg font-bold rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-[#0f0f0f] dark:text-[#f1f1f1] focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
          />
        </div>

        <label className="flex items-start gap-2.5 cursor-pointer text-xs text-neutral-600 dark:text-neutral-400">
          <input
            type="checkbox"
            checked={trustDevice}
            onChange={(e) => setTrustDevice(e.target.checked)}
            className="w-4 h-4 mt-0.5 rounded border-neutral-300 text-blue-600 focus:ring-blue-500"
          />
          <span>
            Trust this browser and device for 30 days (you won&apos;t need OTP here unless your
            browser, device, or approximate location changes)
          </span>
        </label>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          isLoading={isVerifying}
          className="w-full justify-center text-sm font-semibold rounded-full py-3"
        >
          Verify &amp; Sign in
        </Button>
      </form>

      <div className="flex items-center justify-between pt-1 text-xs">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-400 hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1] font-medium"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Use another account</span>
        </button>

        <button
          type="button"
          disabled={cooldown > 0 || isResending}
          onClick={() => handleChannelChangeOrResend(selectedChannel, true)}
          className="inline-flex items-center gap-1.5 font-semibold text-blue-600 dark:text-blue-400 disabled:opacity-50 disabled:cursor-not-allowed hover:underline"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isResending ? 'animate-spin' : ''}`} />
          <span>{cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}</span>
        </button>
      </div>
    </div>
  );
};

export default OtpVerificationPanel;
