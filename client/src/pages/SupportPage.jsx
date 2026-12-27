/**
 * VidTube Help, Safety & Feedback Resource Page
 * Prevents broken 404 routes for Sidebar footer utility links
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { HelpCircle, Flag, MessageSquareWarning, ShieldCheck, ArrowLeft, Keyboard } from 'lucide-react';

const SHORTCUTS = [
  { key: 'Space / K', action: 'Play or pause video' },
  { key: 'Left / Right', action: 'Seek backward / forward 10 seconds' },
  { key: 'Shift + Left / Right', action: 'Seek backward / forward 30 seconds' },
  { key: 'M', action: 'Mute or unmute' },
  { key: 'F / T / P', action: 'Fullscreen, Theater, or Picture-in-Picture' },
  { key: 'C', action: 'Toggle captions / subtitles' },
  { key: '0 - 9', action: 'Jump to 0% - 90% of video' }
];

export const SupportPage = ({ section = 'help' }) => {
  const meta = {
    report: {
      title: 'Safety & Content Reporting',
      subtitle: 'Report inappropriate videos, comments, or account abuse directly from any video or comment menu.',
      icon: <Flag className="w-6 h-6 text-[#FF0033]" />
    },
    feedback: {
      title: 'VidTube Help & Feedback',
      subtitle: 'Quick platform navigation, playback shortcuts, and account controls.',
      icon: <MessageSquareWarning className="w-6 h-6 text-blue-500" />
    },
    help: {
      title: 'VidTube Help Center',
      subtitle: 'Everything you need to watch videos, manage channels, and secure your account.',
      icon: <HelpCircle className="w-6 h-6 text-emerald-500" />
    }
  }[section] || {
    title: 'VidTube Help Center',
    subtitle: 'Everything you need to watch videos, manage channels, and secure your account.',
    icon: <HelpCircle className="w-6 h-6 text-emerald-500" />
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center">
            {meta.icon}
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
              {meta.title}
            </h1>
            <p className="text-sm text-[#606060] dark:text-[#aaaaaa]">{meta.subtitle}</p>
          </div>
        </div>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-xs font-semibold transition"
        >
          <ArrowLeft className="w-4 h-4" />
          Home
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#181818] p-5 space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2 text-[#0f0f0f] dark:text-[#f1f1f1]">
            <Keyboard className="w-4 h-4 text-[#FF0033]" />
            Video Player Shortcuts
          </h2>
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
            {SHORTCUTS.map((item) => (
              <div key={item.key} className="py-2 flex items-center justify-between gap-3">
                <span className="text-[#606060] dark:text-[#aaaaaa]">{item.action}</span>
                <kbd className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 font-mono text-[11px] font-semibold">
                  {item.key}
                </kbd>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#181818] p-5 space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2 text-[#0f0f0f] dark:text-[#f1f1f1]">
            <ShieldCheck className="w-4 h-4 text-blue-500" />
            Useful Links
          </h2>
          <div className="flex flex-col gap-2 text-sm">
            <Link to="/security" className="text-blue-600 dark:text-blue-400 hover:underline">
              Account Security, Login Activity & Trusted Devices
            </Link>
            <Link to="/notifications" className="text-blue-600 dark:text-blue-400 hover:underline">
              Notifications & Safety Alerts
            </Link>
            <Link to="/plans" className="text-blue-600 dark:text-blue-400 hover:underline">
              Membership Plans & Download Quotas
            </Link>
            <Link to="/studio" className="text-blue-600 dark:text-blue-400 hover:underline">
              Creator Studio & Content Management
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SupportPage;
