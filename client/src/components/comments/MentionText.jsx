/**
 * Safe MentionText Renderer
 * Renders plain comment text with clickable @username mention links without any innerHTML XSS risk.
 * Only converts valid standalone @username tokens (ignores email addresses).
 */
import React from 'react';
import { Link } from 'react-router-dom';

export const MentionText = ({ text = '', mentions = [], className = '' }) => {
  if (!text) return null;

  const validUsernameSet = new Set(
    (mentions || []).map((m) => (m.username || '').toLowerCase()).filter(Boolean)
  );

  // Split text preserving standalone @username tokens (not preceded by email/word chars)
  const tokenRegex = /(^|[\s([{"'])(@[a-zA-Z0-9_]{3,30})\b/g;
  const parts = [];
  let lastIdx = 0;
  let match;

  while ((match = tokenRegex.exec(text)) !== null) {
    const prefix = match[1] || '';
    const mentionToken = match[2];
    const username = mentionToken.slice(1).toLowerCase();
    const matchStart = match.index;

    if (matchStart > lastIdx) {
      parts.push(text.slice(lastIdx, matchStart));
    }
    if (prefix) {
      parts.push(prefix);
    }

    // If backend supplied verified mentions list, only link verified registered usernames
    const isVerifiedMention =
      validUsernameSet.size === 0 ? true : validUsernameSet.has(username);

    if (isVerifiedMention) {
      parts.push(
        <Link
          key={`mnt-${matchStart}-${username}`}
          to={`/channel/@${username}`}
          className="font-semibold text-blue-600 dark:text-blue-400 hover:underline focus:outline-none focus:ring-2 focus:ring-blue-500 rounded"
        >
          {mentionToken}
        </Link>
      );
    } else {
      parts.push(mentionToken);
    }

    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }

  return (
    <span className={`whitespace-pre-line break-words ${className}`}>
      {parts.map((part, idx) =>
        typeof part === 'string' ? <React.Fragment key={idx}>{part}</React.Fragment> : part
      )}
    </span>
  );
};

export default MentionText;
