/**
 * Smart IST Login Theme Service
 * Explicitly computes Light/Dark theme using Asia/Kolkata (IST) time boundaries:
 * - 05:00 AM - 11:59 AM IST => Light Mode
 * - 12:00 PM - 04:59 AM IST => Dark Mode
 */

let testClockProvider = null;

const _setIstClockForTest = (fn) => {
  testClockProvider = typeof fn === 'function' ? fn : null;
};

const getCurrentDate = (explicitDate) => {
  if (explicitDate instanceof Date) return explicitDate;
  if (testClockProvider) {
    const val = testClockProvider();
    return val instanceof Date ? val : new Date(val);
  }
  return new Date();
};

/**
 * Extract IST hour (0-23) and minute (0-59) explicitly via Asia/Kolkata
 */
const getIstHourAndMinute = (date = getCurrentDate()) => {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit'
  });

  const parts = formatter.formatToParts(date);
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  // Intl hour12:false can emit '24' at midnight on some ICU builds -> normalize to 0
  const hour = rawHour === 24 ? 0 : rawHour;

  return { hour, minute, timezone: 'Asia/Kolkata' };
};

/**
 * Compute theme strictly from Asia/Kolkata IST clock
 */
const computeIstTheme = (date = getCurrentDate()) => {
  const { hour, minute } = getIstHourAndMinute(date);
  const isLightWindow = hour >= 5 && hour <= 11;
  return {
    theme: isLightWindow ? 'light' : 'dark',
    istHour: hour,
    istMinute: minute,
    timezone: 'Asia/Kolkata'
  };
};

/**
 * Apply IST theme rules at login:
 * - Manual mode: preserve user's manual preference untouched
 * - Auto mode: recalculate IST theme & timestamp
 */
const applyLoginThemePreference = (user, explicitDate = null) => {
  if (!user) return { themePreference: 'dark', themeMode: 'auto', recalculated: false };

  const mode = user.themeMode === 'manual' ? 'manual' : 'auto';
  if (mode === 'manual') {
    const preserved = user.themePreference === 'light' ? 'light' : 'dark';
    return {
      themePreference: preserved,
      themeMode: 'manual',
      lastAutomaticThemeUpdate: user.lastAutomaticThemeUpdate || null,
      recalculated: false
    };
  }

  const now = getCurrentDate(explicitDate);
  const { theme, istHour, istMinute } = computeIstTheme(now);
  user.themeMode = 'auto';
  user.themePreference = theme;
  user.lastAutomaticThemeUpdate = now;

  return {
    themePreference: theme,
    themeMode: 'auto',
    lastAutomaticThemeUpdate: now,
    istHour,
    istMinute,
    recalculated: true
  };
};

module.exports = {
  getIstHourAndMinute,
  computeIstTheme,
  applyLoginThemePreference,
  _setIstClockForTest
};
