/**
 * Active Regular Video Player Registry & Guest Progress Storage
 * Coordinates single-active playback across regular VideoPlayer instances
 * without interfering with the independent Shorts vertical player.
 */

const activePlayers = new Map(); // id -> pauseCallback

export const registerPlayerInstance = (playerId, pauseCallback) => {
  if (!playerId || typeof pauseCallback !== 'function') return;
  activePlayers.set(playerId, pauseCallback);
};

export const unregisterPlayerInstance = (playerId) => {
  if (!playerId) return;
  activePlayers.delete(playerId);
};

export const notifyPlayerStarted = (activePlayerId) => {
  activePlayers.forEach((pauseFn, id) => {
    if (id !== activePlayerId) {
      try {
        pauseFn();
      } catch {
        // Ignore stale unmount callbacks
      }
    }
  });
};

// Persistent UI Preferences (Theater Mode & Autoplay)
const THEATER_KEY = 'vidtube_player_theater_mode';
const AUTOPLAY_KEY = 'vidtube_player_autoplay';

export const getSavedTheaterMode = () => {
  try {
    return localStorage.getItem(THEATER_KEY) === 'true';
  } catch {
    return false;
  }
};

export const saveTheaterMode = (enabled) => {
  try {
    localStorage.setItem(THEATER_KEY, String(Boolean(enabled)));
  } catch {}
};

export const getSavedAutoplay = () => {
  try {
    const val = localStorage.getItem(AUTOPLAY_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
};

export const saveAutoplay = (enabled) => {
  try {
    localStorage.setItem(AUTOPLAY_KEY, String(Boolean(enabled)));
  } catch {}
};

// Guest Local Watch Progress Storage
const GUEST_PROGRESS_PREFIX = 'vidtube_guest_progress_';

export const getGuestProgress = (videoId) => {
  if (!videoId) return null;
  try {
    const raw = localStorage.getItem(`${GUEST_PROGRESS_PREFIX}${videoId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.progress !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
};

export const saveGuestProgress = (
  videoId,
  {
    progress = 0,
    duration = 0,
    cumulativeWatchedSeconds = 0,
    seekedToEnd = false,
    isRestart = false,
    completionThresholdPercent = 90
  }
) => {
  if (!videoId) return null;
  try {
    const existing = getGuestProgress(videoId);
    const cleanProgress = Math.max(0, Math.floor(progress));
    const cleanDuration = Math.max(0, Math.floor(duration || existing?.duration || 0));

    if (!existing && cleanProgress < 3 && !isRestart) {
      return null;
    }

    const safeProgress =
      existing?.completed && !isRestart && cleanProgress < 5
        ? existing.progress
        : cleanProgress;

    const thresholdRatio = (completionThresholdPercent || 90) / 100;
    const minWatch = Math.min(cleanDuration * 0.45, Math.max(10, cleanDuration * thresholdRatio * 0.5));
    const completed = Boolean(
      existing?.completed ||
        (!seekedToEnd &&
          cleanDuration > 0 &&
          safeProgress / cleanDuration >= thresholdRatio &&
          (cleanDuration <= 20 || cumulativeWatchedSeconds >= minWatch))
    );

    const record = {
      progress: safeProgress,
      duration: cleanDuration,
      completed,
      updatedAt: Date.now()
    };
    localStorage.setItem(`${GUEST_PROGRESS_PREFIX}${videoId}`, JSON.stringify(record));
    return record;
  } catch {
    return null;
  }
};
