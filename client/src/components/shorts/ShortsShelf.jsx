/**
 * VidTube Homepage Shorts Shelf Component
 * Vertical 9:16 preview cards backed by real /api/shorts data with thumbnail fallback
 */
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Film } from 'lucide-react';
import { shortService } from '../../services/shortService';
import { formatViews } from '../../utils/formatters';

export const ShortsShelf = () => {
  const [shorts, setShorts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [brokenThumbs, setBrokenThumbs] = useState({});

  useEffect(() => {
    let isMounted = true;
    const fetchShorts = async () => {
      try {
        setLoading(true);
        const res = await shortService.getShortsFeed({ limit: 6 });
        if (isMounted) {
          const list = res.data?.shorts || res.data?.data?.shorts || (Array.isArray(res.data) ? res.data : []);
          setShorts(Array.isArray(list) ? list : []);
        }
      } catch {
        if (isMounted) setShorts([]);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchShorts();
    return () => {
      isMounted = false;
    };
  }, []);

  if (loading || shorts.length === 0) return null;

  return (
    <section aria-label="Shorts" className="mb-8 pt-2 pb-6 border-b border-neutral-200 dark:border-neutral-800">
      {/* Section Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#FF0033]/10 flex items-center justify-center">
            <Film className="w-5 h-5 text-[#FF0033]" />
          </div>
          <h2 className="text-base sm:text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
            Shorts
          </h2>
        </div>
        <Link
          to="/shorts"
          className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
        >
          View all
        </Link>
      </div>

      {/* Responsive Horizontal Grid of 9:16 Vertical Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
        {shorts.slice(0, 6).map((short) => {
          const id = short._id || short.id;
          if (!id) return null;
          const isBroken = Boolean(brokenThumbs[id]);

          return (
            <Link
              key={id}
              to={`/shorts/${id}`}
              className="group flex flex-col select-none"
            >
              <div className="relative aspect-[9/16] w-full rounded-2xl overflow-hidden bg-neutral-900 shadow-sm group-hover:shadow-md transition">
                {short.thumbnailUrl && !isBroken ? (
                  <img
                    src={short.thumbnailUrl}
                    alt={short.title || 'VidTube Short'}
                    loading="lazy"
                    onError={() =>
                      setBrokenThumbs((prev) => ({ ...prev, [id]: true }))
                    }
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-neutral-800 via-neutral-900 to-black text-neutral-400">
                    <div className="w-10 h-10 rounded-full bg-[#FF0033]/20 flex items-center justify-center mb-1">
                      <Film className="w-5 h-5 text-[#FF0033]" />
                    </div>
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-neutral-400">
                      Short
                    </span>
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />
                <div className="absolute inset-x-2.5 bottom-2.5 text-white">
                  <h3
                    className="text-xs font-bold leading-tight line-clamp-2 drop-shadow-sm group-hover:text-blue-300 transition"
                    title={short.title || 'Untitled Short'}
                  >
                    {short.title || 'Untitled Short'}
                  </h3>
                  <p className="text-[11px] text-neutral-300 font-medium mt-1">
                    {formatViews(short.views || 0)}
                  </p>
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
};

export default ShortsShelf;
