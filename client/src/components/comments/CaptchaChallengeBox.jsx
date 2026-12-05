/**
 * CAPTCHA Security Verification Box
 * Renders Cloudflare Turnstile widget when configured; displays honest setup notice otherwise.
 */
import React, { useEffect, useRef } from 'react';
import { ShieldAlert, X } from 'lucide-react';

export const CaptchaChallengeBox = ({
  captchaInfo,
  onTokenChange,
  onDismiss
}) => {
  const widgetRef = useRef(null);
  const widgetIdRef = useRef(null);

  const siteKey = captchaInfo?.siteKey || import.meta.env.VITE_CAPTCHA_SITE_KEY || '';
  const isConfigured = Boolean(siteKey && captchaInfo?.configured !== false);

  useEffect(() => {
    if (!isConfigured || !widgetRef.current) return;

    const renderWidget = () => {
      if (!window.turnstile || !widgetRef.current) return;
      if (widgetIdRef.current !== null) {
        try {
          window.turnstile.reset(widgetIdRef.current);
        } catch {}
        return;
      }
      widgetIdRef.current = window.turnstile.render(widgetRef.current, {
        sitekey: siteKey,
        callback: (token) => onTokenChange(token),
        'expired-callback': () => onTokenChange(''),
        'error-callback': () => onTokenChange('')
      });
    };

    if (window.turnstile) {
      renderWidget();
      return;
    }

    const existingScript = document.getElementById('vidtube-turnstile-script');
    if (existingScript) {
      existingScript.addEventListener('load', renderWidget);
      return () => existingScript.removeEventListener('load', renderWidget);
    }

    const script = document.createElement('script');
    script.id = 'vidtube-turnstile-script';
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.addEventListener('load', renderWidget);
    document.head.appendChild(script);

    return () => {
      script.removeEventListener('load', renderWidget);
    };
  }, [isConfigured, siteKey, onTokenChange]);

  return (
    <div className="mt-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-xs space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Security Check Required</p>
            <p className="text-[11px] opacity-90">
              Complete verification after repeated flagged or rapid posting attempts.
            </p>
          </div>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss security notice"
            className="p-1 rounded-full hover:bg-amber-100 dark:hover:bg-amber-900/40 text-amber-700 dark:text-amber-300"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isConfigured ? (
        <div ref={widgetRef} className="min-h-[65px] flex items-center" />
      ) : (
        <div className="p-2.5 rounded-lg bg-white/80 dark:bg-black/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200">
          CAPTCHA provider credentials (<code>CAPTCHA_SECRET_KEY</code> and <code>VITE_CAPTCHA_SITE_KEY</code>) are not configured in environment variables. Posting remains blocked until an administrator configures Turnstile/reCAPTCHA keys or your cooldown expires.
        </div>
      )}
    </div>
  );
};

export default CaptchaChallengeBox;
