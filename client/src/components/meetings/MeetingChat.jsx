/**
 * In-Call Meeting Chat Panel
 * Real-time Socket.IO messaging, timestamp display, emoji quick insert,
 * and room-restricted secure file sharing.
 */
import React, { useState, useRef, useEffect } from 'react';
import { X, Send, Paperclip, Download, Lock } from 'lucide-react';
import meetingService from '../../services/meetingService';

const QUICK_EMOJIS = ['👍', '🎉', '🙏', '🔥', '😂', '👏'];

export const MeetingChat = ({
  meetingCode,
  messages = [],
  canChat = true,
  selfUserId = '',
  onSendMessage,
  onClose
}) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState('');
  const fileInputRef = useRef(null);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canChat || !text.trim() || sending) return;
    setChatError('');
    setSending(true);
    const ok = await onSendMessage({ content: text.trim() });
    setSending(false);
    if (ok !== false) {
      setText('');
    }
  };

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canChat) return;
    setChatError('');
    if (file.size > 10 * 1024 * 1024) {
      setChatError('Attachment exceeds 10 MB limit.');
      return;
    }
    setSending(true);
    try {
      await onSendMessage({ content: `Shared file: ${file.name}`, file });
    } catch (err) {
      setChatError(err.message || 'Unable to upload attachment.');
    } finally {
      setSending(false);
    }
  };

  const handleDownloadAttachment = async (msg) => {
    try {
      const blob = await meetingService.downloadAttachmentBlob(meetingCode, msg._id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = msg.attachment?.originalName || 'attachment';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setChatError(err.message || 'Failed to download file.');
    }
  };

  return (
    <aside className="w-full sm:w-80 bg-[#1a1a1a] border-l border-neutral-800 flex flex-col h-full text-white">
      <div className="px-4 py-3 border-b border-neutral-800 flex items-center justify-between">
        <h2 className="text-sm font-bold">In-Call Messages</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat panel"
          className="p-1.5 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.map((m) => {
          if (m.type === 'system') {
            return (
              <div
                key={m._id}
                className="text-center text-[11px] text-neutral-400 bg-neutral-900/70 rounded-lg py-1 px-2"
              >
                {m.content}
              </div>
            );
          }

          const isMine = (m.sender?._id || m.sender)?.toString() === selfUserId;
          return (
            <div key={m._id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
              <div className="flex items-center gap-1.5 text-[11px] text-neutral-400 mb-0.5 px-1">
                <span className="font-semibold text-neutral-300">
                  {isMine ? 'You' : m.senderName}
                </span>
                <span>
                  {m.createdAt
                    ? new Date(m.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit'
                      })
                    : ''}
                </span>
              </div>
              <div
                className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed break-words ${
                  isMine ? 'bg-blue-600 text-white' : 'bg-neutral-800 text-neutral-100'
                }`}
              >
                <p className="whitespace-pre-wrap">{m.content}</p>
                {m.type === 'file' && m.attachment?.originalName && (
                  <button
                    type="button"
                    onClick={() => handleDownloadAttachment(m)}
                    className="mt-1.5 w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black/30 hover:bg-black/50 text-[11px] font-medium transition"
                  >
                    <span className="truncate">{m.attachment.originalName}</span>
                    <Download className="w-3.5 h-3.5 flex-shrink-0" />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {messages.length === 0 && (
          <div className="text-center text-xs text-neutral-500 pt-10">
            Messages sent during the call are visible only to active participants.
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {chatError && (
        <div className="mx-3 mb-2 px-3 py-1.5 rounded-lg bg-red-950/60 border border-red-800 text-red-300 text-[11px]">
          {chatError}
        </div>
      )}

      {/* Composer */}
      {canChat ? (
        <div className="p-3 border-t border-neutral-800 space-y-2">
          <div className="flex items-center gap-1.5 px-1">
            {QUICK_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setText((prev) => `${prev}${em}`)}
                className="text-sm hover:scale-125 transition"
              >
                {em}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleFileSelect}
              className="hidden"
              accept="image/*,.pdf,.txt,.csv,.zip"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={sending}
              title="Share file (up to 10MB)"
              aria-label="Attach file"
              className="p-2 rounded-full bg-neutral-800 hover:bg-neutral-700 text-neutral-300"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Send a message..."
              maxLength={2000}
              className="flex-1 px-3 py-2 rounded-full bg-neutral-800 border border-neutral-700 text-xs text-white focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              aria-label="Send message"
              className="p-2 rounded-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      ) : (
        <div className="p-3 border-t border-neutral-800 flex items-center justify-center gap-1.5 text-xs text-neutral-400 bg-neutral-900">
          <Lock className="w-3.5 h-3.5" />
          <span>Chat is disabled for participants by the host</span>
        </div>
      )}
    </aside>
  );
};

export default MeetingChat;
