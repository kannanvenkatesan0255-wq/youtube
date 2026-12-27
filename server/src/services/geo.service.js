/**
 * Trusted IP Extraction & Approximate IP Geolocation Service
 * IMPORTANT:
 * - Never trust arbitrary spoofed client geo headers
 * - Uses Express req.ip (respecting trusted proxy configuration)
 * - IP geolocation is approximate only (never claims exact GPS coordinates)
 */
const { config } = require('../config/env');

const geoCache = new Map();
const GEO_CACHE_TTL_MS = 30 * 60 * 1000;
let testGeoResolver = null;

const _setGeoResolverForTest = (fn) => {
  testGeoResolver = typeof fn === 'function' ? fn : null;
  geoCache.clear();
};

/**
 * Normalize Express request IP (strip IPv4-mapped IPv6 prefix ::ffff:)
 */
const extractClientIp = (req) => {
  const raw = String(req?.ip || req?.socket?.remoteAddress || '127.0.0.1').trim();
  // Take first value if any multi-value string slipped through and strip ::ffff:
  const single = raw.split(',')[0].trim();
  if (single.startsWith('::ffff:')) {
    return single.slice(7);
  }
  return single || '127.0.0.1';
};

const isPrivateOrLocalIp = (ip = '') => {
  if (!ip) return true;
  if (ip === '::1' || ip === 'localhost') return true;
  if (/^127\./.test(ip)) return true;
  if (/^10\./.test(ip)) return true;
  if (/^192\.168\./.test(ip)) return true;
  if (/^169\.254\./.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (/^(fc|fd|fe80)/i.test(ip)) return true;
  return false;
};

const buildFallbackLocation = (source = 'unavailable', overrides = {}) => ({
  city: overrides.city || 'Unknown',
  state: overrides.state || 'Unknown',
  country: overrides.country || 'Unknown',
  latitude: typeof overrides.latitude === 'number' ? overrides.latitude : null,
  longitude: typeof overrides.longitude === 'number' ? overrides.longitude : null,
  isApproximate: true,
  source
});

/**
 * Resolve approximate city/state/country from public IP address with graceful degradation
 */
const resolveApproximateLocation = async (ipAddress) => {
  const normalizedIp = String(ipAddress || '').trim();

  if (testGeoResolver) {
    try {
      const mocked = await testGeoResolver(normalizedIp);
      if (mocked && typeof mocked === 'object') {
        return buildFallbackLocation(mocked.source || 'test_provider', mocked);
      }
    } catch {
      return buildFallbackLocation('unavailable');
    }
  }

  if (isPrivateOrLocalIp(normalizedIp)) {
    return buildFallbackLocation('local_network', {
      city: 'Local Network',
      state: 'Local',
      country: 'Local'
    });
  }

  const cached = geoCache.get(normalizedIp);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.location;
  }

  if (!config.security.enableExternalGeoLookup) {
    return buildFallbackLocation('disabled');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.security.geoTimeoutMs);

  try {
    const baseUrl = config.security.geoProviderUrl.replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/${encodeURIComponent(normalizedIp)}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    clearTimeout(timeout);

    if (!res.ok) {
      return buildFallbackLocation('unavailable');
    }

    const data = await res.json();
    if (data && data.success === false) {
      return buildFallbackLocation('unavailable');
    }

    const location = buildFallbackLocation('ip_geolocation_approx', {
      city: data?.city || 'Unknown',
      state: data?.region || data?.regionName || data?.state || 'Unknown',
      country: data?.country || data?.country_name || 'Unknown',
      latitude: typeof data?.latitude === 'number' ? data.latitude : null,
      longitude: typeof data?.longitude === 'number' ? data.longitude : null
    });

    geoCache.set(normalizedIp, {
      location,
      expiresAt: Date.now() + GEO_CACHE_TTL_MS
    });

    return location;
  } catch {
    clearTimeout(timeout);
    return buildFallbackLocation('unavailable');
  }
};

module.exports = {
  extractClientIp,
  isPrivateOrLocalIp,
  resolveApproximateLocation,
  _setGeoResolverForTest
};
