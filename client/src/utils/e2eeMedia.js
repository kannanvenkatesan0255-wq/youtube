/**
 * WebRTC Encryption Capabilities & Optional Insertable-Streams Frame E2EE Helper
 * Clearly distinguishes mandatory WebRTC DTLS-SRTP transport security
 * from experimental browser Insertable Streams E2EE without false claims.
 */

export const isInsertableStreamsSupported = () => {
  if (typeof window === 'undefined' || typeof RTCRtpSender === 'undefined') return false;
  return Boolean(
    typeof RTCRtpSender.prototype.createEncodedStreams === 'function' ||
      'transform' in RTCRtpSender.prototype
  );
};

export const deriveAesGcmKey = async (passphrase, roomSalt) => {
  if (!passphrase || !window.crypto?.subtle) return null;
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode(`vidtube-e2ee:${roomSalt}`),
      iterations: 100000,
      hash: 'SHA-256'
    },
    baseKey,
    { name: 'AES-GCM', length: 128 },
    false,
    ['encrypt', 'decrypt']
  );
};

/**
 * Apply frame-level AES-GCM transform on RTCRtpSender when Chromium createEncodedStreams is available
 */
export const applySenderE2eeTransform = (sender, cryptoKey) => {
  if (!sender || !cryptoKey || typeof sender.createEncodedStreams !== 'function') {
    return false;
  }
  try {
    const streams = sender.createEncodedStreams();
    const transformer = new TransformStream({
      async transform(encodedFrame, controller) {
        try {
          const iv = window.crypto.getRandomValues(new Uint8Array(12));
          const cipher = await window.crypto.subtle.encrypt(
            { name: 'AES-GCM', iv },
            cryptoKey,
            encodedFrame.data
          );
          const out = new Uint8Array(iv.byteLength + cipher.byteLength);
          out.set(iv, 0);
          out.set(new Uint8Array(cipher), iv.byteLength);
          encodedFrame.data = out.buffer;
          controller.enqueue(encodedFrame);
        } catch {
          // Drop malformed frame rather than silently downgrading to unencrypted
        }
      }
    });
    streams.readable.pipeThrough(transformer).pipeTo(streams.writable);
    return true;
  } catch {
    return false;
  }
};

export const applyReceiverE2eeTransform = (receiver, cryptoKey) => {
  if (!receiver || !cryptoKey || typeof receiver.createEncodedStreams !== 'function') {
    return false;
  }
  try {
    const streams = receiver.createEncodedStreams();
    const transformer = new TransformStream({
      async transform(encodedFrame, controller) {
        try {
          const raw = new Uint8Array(encodedFrame.data);
          if (raw.byteLength <= 12) return;
          const iv = raw.slice(0, 12);
          const payload = raw.slice(12);
          const plain = await window.crypto.subtle.decrypt(
            { name: 'AES-GCM', iv },
            cryptoKey,
            payload
          );
          encodedFrame.data = plain;
          controller.enqueue(encodedFrame);
        } catch {
          // Fail closed if passphrase mismatch / tampered frame
        }
      }
    });
    streams.readable.pipeThrough(transformer).pipeTo(streams.writable);
    return true;
  } catch {
    return false;
  }
};
