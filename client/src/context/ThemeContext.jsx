/**
 * Smart Theme Context (YouTube Dark/Light + IST Auto-Login Sync & Manual Override)
 */
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import authService from '../services/authService';

const ThemeContext = createContext();

export const ThemeProvider = ({ children }) => {
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem('vidtube_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  const [themeMode, setThemeMode] = useState(() => {
    const savedMode = localStorage.getItem('vidtube_theme_mode');
    return savedMode === 'manual' ? 'manual' : 'auto';
  });

  const [lastAutomaticThemeUpdate, setLastAutomaticThemeUpdate] = useState(null);
  const [isAuthenticatedUser, setIsAuthenticatedUser] = useState(false);

  // Sync DOM root class & local storage
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('vidtube_theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('vidtube_theme_mode', themeMode);
  }, [themeMode]);

  // Listen to backend auth session sync events from AuthContext cleanly without circular imports
  useEffect(() => {
    const handleSync = (e) => {
      const detail = e?.detail;
      if (!detail) {
        setIsAuthenticatedUser(false);
        return;
      }
      setIsAuthenticatedUser(Boolean(detail.authenticated));
      if (detail.themePreference === 'light' || detail.themePreference === 'dark') {
        setTheme(detail.themePreference);
      }
      if (detail.themeMode === 'auto' || detail.themeMode === 'manual') {
        setThemeMode(detail.themeMode);
      }
      if (detail.lastAutomaticThemeUpdate !== undefined) {
        setLastAutomaticThemeUpdate(detail.lastAutomaticThemeUpdate || null);
      }
    };

    window.addEventListener('vidtube:theme-sync', handleSync);
    return () => window.removeEventListener('vidtube:theme-sync', handleSync);
  }, []);

  /**
   * Manual toggle (Header button or manual switch) -> saves as manual mode across devices when signed in
   */
  const toggleTheme = useCallback(async () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    setThemeMode('manual');

    if (isAuthenticatedUser) {
      try {
        await authService.updateTheme({ themeMode: 'manual', themePreference: nextTheme });
      } catch {
        // Keep local preference active even if transient offline failure
      }
    }
  }, [theme, isAuthenticatedUser]);

  const setManualTheme = useCallback(
    async (nextTheme) => {
      if (nextTheme !== 'light' && nextTheme !== 'dark') return;
      setTheme(nextTheme);
      setThemeMode('manual');
      if (isAuthenticatedUser) {
        await authService.updateTheme({ themeMode: 'manual', themePreference: nextTheme });
      }
    },
    [isAuthenticatedUser]
  );

  const enableAutoTheme = useCallback(async () => {
    setThemeMode('auto');
    if (isAuthenticatedUser) {
      const res = await authService.updateTheme({ themeMode: 'auto' });
      return res?.data?.theme || null;
    }
    return null;
  }, [isAuthenticatedUser]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        themeMode,
        lastAutomaticThemeUpdate,
        toggleTheme,
        setManualTheme,
        enableAutoTheme,
        isDark: theme === 'dark'
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
