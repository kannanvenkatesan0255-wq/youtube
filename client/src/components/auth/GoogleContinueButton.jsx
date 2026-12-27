/**
 * YouTube-Style "Continue with Google" Authentication Component
 * Loads Google Identity Services (GIS) SDK dynamically, verifies ID tokens
 * strictly on the backend, and preserves VidTube's crisp white rounded button UX.
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Loader2, AlertCircle } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import authService from '../../services/authService';

const loadGsiScript = () =>
  new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve(window.google.accounts.id);
      return;
    }
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => {
        if (window.google?.accounts?.id) resolve(window.google.accounts.id);
        else reject(new Error('Google Identity Services failed to initialize.'));
      });
      existing.addEventListener('error', () =>
        reject(new Error('Network error loading Google Sign-In script.'))
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.accounts?.id) {
        resolve(window.google.accounts.id);
      } else {
        reject(new Error('Google Identity Services unavailable.'));
      }
    };
    script.onerror = () => reject(new Error('Unable to load Google Sign-In from accounts.google.com.'));
    document.head.appendChild(script);
  });

const GoogleLogoSvg = () => (
  <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.14H1.02v3.14C3.05 21.18 7.22 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.03 14.01c-.25-.73-.39-1.51-.39-2.31s.14-1.58.39-2.31V6.25H1.02A11.98 11.98 0 0 0 0 11.7c0 1.94.46 3.77 1.02 5.45l4.01-3.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.58c1.79 0 3.41.62 4.68 1.83l3.5-3.5C18.07 1.08 15.3 0 12 0 7.22 0 3.05 2.82 1.02 6.85l4.01 3.14c.98-2.95 3.73-5.14 6.97-5.14Z"
    />
  </svg>
);

export const GoogleContinueButton = ({
  onSuccess,
  onOtpRequired,
  label = 'Continue with Google'
}) => {
  const { loginWithGoogle, clearAuthError } = useAuth();
  const overlayRef = useRef(null);
  const [clientId, setClientId] = useState(
    (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
  );
  const [gsiReady, setGsiReady] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [localError, setLocalError] = useState('');

  // Discover configured Client ID safely if not provided via Vite env
  useEffect(() => {
    if (clientId) return;
    authService
      .getGoogleConfig()
      .then((res) => {
        const cfg = res?.data?.data || res?.data;
        if (cfg?.configured && cfg?.clientId) {
          setClientId(cfg.clientId);
        }
      })
      .catch(() => {});
  }, [clientId]);

  const handleCredentialCallback = useCallback(
    async (response) => {
      if (!response?.credential) {
        setLocalError('Google sign-in was cancelled or no credential was returned.');
        return;
      }

      setLocalError('');
      clearAuthError();
      setIsVerifying(true);
      const result = await loginWithGoogle(response.credential);
      setIsVerifying(false);

      if (result.requiresOtp && result.challenge) {
        onOtpRequired?.(result.challenge);
      } else if (result.success) {
        onSuccess?.(result);
      } else {
        setLocalError(result.error || 'Google authentication failed.');
      }
    },
    [loginWithGoogle, clearAuthError, onSuccess, onOtpRequired]
  );

  // Initialize Google Identity Services when Client ID exists
  useEffect(() => {
    if (!clientId) return undefined;
    let active = true;

    loadGsiScript()
      .then((gsi) => {
        if (!active) return;
        gsi.initialize({
          client_id: clientId,
          callback: handleCredentialCallback,
          auto_select: false,
          cancel_on_tap_outside: true
        });

        // Render Google's native popup trigger invisibly over our exact YouTube-style button
        if (overlayRef.current) {
          overlayRef.current.innerHTML = '';
          const btnWidth = Math.min(400, Math.max(200, overlayRef.current.offsetWidth || 360));
          gsi.renderButton(overlayRef.current, {
            type: 'standard',
            theme: 'outline',
            size: 'large',
            width: btnWidth
          });
        }
        setGsiReady(true);
      })
      .catch((err) => {
        if (!active) return;
        setGsiReady(false);
        setLocalError(err.message);
      });

    return () => {
      active = false;
    };
  }, [clientId, handleCredentialCallback]);

  const handleFallbackClick = () => {
    setLocalError('');
    clearAuthError();

    if (!clientId) {
      setLocalError(
        'Google Sign-In is not configured yet. Set VITE_GOOGLE_CLIENT_ID in client/.env and GOOGLE_CLIENT_ID in server/.env.'
      );
      return;
    }

    if (window.google?.accounts?.id) {
      window.google.accounts.id.prompt((notification) => {
        if (notification.isSkippedMoment?.() || notification.isDismissedMoment?.()) {
          setLocalError('Google Sign-In was cancelled before completion.');
        } else if (notification.isNotDisplayed?.()) {
          setLocalError(
            'Unable to open Google Sign-In prompt. Check browser popup/third-party settings and authorized origins.'
          );
        }
      });
    } else {
      setLocalError('Google Sign-In service is unavailable. Check your network connection.');
    }
  };

  return (
    <div className="space-y-3">
      {/* OR Divider */}
      <div className="relative flex items-center py-2">
        <div className="flex-grow border-t border-neutral-200 dark:border-neutral-800" />
        <span className="flex-shrink mx-3 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
          OR
        </span>
        <div className="flex-grow border-t border-neutral-200 dark:border-neutral-800" />
      </div>

      {/* Crisp White YouTube-Style Continue with Google Button */}
      <div className="relative w-full">
        <button
          type="button"
          onClick={handleFallbackClick}
          disabled={isVerifying}
          aria-label={label}
          className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-full bg-white text-[#1f1f1f] border border-neutral-300 hover:bg-neutral-50 hover:border-neutral-400 hover:shadow-sm active:scale-[0.99] transition-all text-sm font-medium disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {isVerifying ? (
            <Loader2 className="w-5 h-5 animate-spin text-neutral-600" />
          ) : (
            <GoogleLogoSvg />
          )}
          <span>{isVerifying ? 'Signing in with Google...' : label}</span>
        </button>

        {/* Transparent GIS native trigger overlay kept mounted whenever clientId exists */}
        {clientId && (
          <div
            ref={overlayRef}
            aria-hidden="true"
            className={`absolute inset-0 opacity-[0.01] overflow-hidden rounded-full flex items-center justify-center [&>*]:w-full [&>*]:scale-y-125 ${
              gsiReady && !isVerifying ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
            }`}
          />
        )}
      </div>

      {localError && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 flex items-start gap-2 text-amber-700 dark:text-amber-300 text-xs"
        >
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span className="leading-snug">{localError}</span>
        </div>
      )}
    </div>
  );
};

export default GoogleContinueButton;
