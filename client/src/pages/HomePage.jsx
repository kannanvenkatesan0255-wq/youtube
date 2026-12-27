/**
 * VidTube Homepage
 * Sticky Category Chips, Continue Watching, Shorts Shelf, Real Paginated Recommendations,
 * Skeleton Loading, Error/Retry Handling & Category Empty States
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useParams, useNavigate, useLocation } from 'react-router-dom';
import CategoryChips from '../components/video/CategoryChips';
import VideoGrid, { VideoGridSkeleton } from '../components/video/VideoGrid';
import ShortsShelf from '../components/shorts/ShortsShelf';
import ContinueWatchingRow from '../components/home/ContinueWatchingRow';
import { AlertCircle, RefreshCw, Loader2 } from 'lucide-react';
import recommendationService from '../services/recommendationService';
import historyService from '../services/historyService';
import { useAuth } from '../hooks/useAuth';
import { CATEGORIES } from '../utils/constants';

const PAGE_LIMIT = 24;

const resolveExploreCategory = (slug) => {
  if (!slug) return 'All';
  const normalized = slug.trim().toLowerCase();
  if (normalized === 'trending') return 'All';
  const matched = CATEGORIES.find((cat) => cat.toLowerCase() === normalized);
  return matched || 'All';
};

export const HomePage = () => {
  const { category } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated } = useAuth();

  const [selectedCategory, setSelectedCategory] = useState(() => resolveExploreCategory(category));
  const [videos, setVideos] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalVideos, setTotalVideos] = useState(0);
  const [continueWatchingItems, setContinueWatchingItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [retryCounter, setRetryCounter] = useState(0);

  const requestSeqRef = useRef(0);

  // Keep selectedCategory synchronized with /explore/:category URL param
  useEffect(() => {
    setSelectedCategory(resolveExploreCategory(category));
  }, [category]);

  // Fetch Continue Watching if authenticated
  useEffect(() => {
    let isMounted = true;
    if (isAuthenticated) {
      historyService
        .getContinueWatching()
        .then((res) => {
          if (isMounted && Array.isArray(res?.data)) {
            setContinueWatchingItems(res.data);
          }
        })
        .catch(() => {
          if (isMounted) setContinueWatchingItems([]);
        });
    } else {
      setContinueWatchingItems([]);
    }
    return () => {
      isMounted = false;
    };
  }, [isAuthenticated]);

  const loadVideos = useCallback(
    async (targetPage = 1, append = false) => {
      const seq = ++requestSeqRef.current;
      try {
        if (append) {
          setLoadingMore(true);
        } else {
          setLoading(true);
          setError(null);
        }

        const params = {
          page: targetPage,
          limit: PAGE_LIMIT,
          ...(selectedCategory !== 'All' ? { category: selectedCategory } : {})
        };

        const res = await recommendationService.getRecommendations(params);
        if (seq !== requestSeqRef.current) return;

        const payload = res?.data || {};
        const incoming = Array.isArray(payload.videos) ? payload.videos : [];
        const pagination = payload.pagination || {};

        setVideos((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((v) => v._id || v.id));
          const merged = [...prev];
          incoming.forEach((item) => {
            const itemId = item._id || item.id;
            if (itemId && !seen.has(itemId)) {
              seen.add(itemId);
              merged.push(item);
            }
          });
          return merged;
        });

        setPage(pagination.page || targetPage);
        setTotalPages(pagination.pages || 1);
        setTotalVideos(typeof pagination.total === 'number' ? pagination.total : incoming.length);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        if (!append) {
          setVideos([]);
        }
        setError(err?.message || 'Unable to load videos from the server right now.');
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [selectedCategory]
  );

  // Re-fetch page 1 cleanly on category, auth state, or explicit retry changes
  useEffect(() => {
    setPage(1);
    loadVideos(1, false);
  }, [loadVideos, isAuthenticated, retryCounter]);

  const handleSelectCategory = (nextCategory) => {
    if (nextCategory === selectedCategory && !location.pathname.startsWith('/explore/')) {
      return;
    }
    setSelectedCategory(nextCategory);
    if (location.pathname.startsWith('/explore/')) {
      navigate(nextCategory === 'All' ? '/' : `/explore/${encodeURIComponent(nextCategory.toLowerCase())}`);
    }
  };

  const handleRetry = () => {
    setRetryCounter((prev) => prev + 1);
  };

  const hasMore = page < totalPages && videos.length < totalVideos;

  return (
    <div className="w-full min-h-[calc(100vh-56px)]">
      {/* Sticky Horizontal Category Filter Chips */}
      <CategoryChips
        selectedCategory={selectedCategory}
        onSelectCategory={handleSelectCategory}
      />

      {/* Main Content Container */}
      <div className="px-4 sm:px-6 pt-4 max-w-[2200px] mx-auto">
        {/* Continue Watching Row (Authenticated Users Only) */}
        {continueWatchingItems.length > 0 && selectedCategory === 'All' && (
          <ContinueWatchingRow
            items={continueWatchingItems}
            onItemRemoved={(id) =>
              setContinueWatchingItems((prev) => prev.filter((item) => item._id !== id))
            }
          />
        )}

        {/* Shorts Shelf on Home All Feed */}
        {selectedCategory === 'All' && !error && <ShortsShelf />}

        {/* Main Video Feed States: Skeleton -> Error -> Empty -> Video Grid */}
        {loading ? (
          <VideoGridSkeleton count={8} />
        ) : error ? (
          <div className="my-12 max-w-md mx-auto rounded-2xl border border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-950/25 p-6 text-center">
            <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto mb-3">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h2 className="text-base font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
              Couldn&apos;t load videos
            </h2>
            <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mt-1">{error}</p>
            <button
              type="button"
              onClick={handleRetry}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-white dark:text-[#0f0f0f] text-sm font-semibold hover:opacity-90 transition"
            >
              <RefreshCw className="w-4 h-4" />
              Retry
            </button>
          </div>
        ) : videos.length === 0 ? (
          <div className="py-12 text-center">
            <VideoGrid
              videos={[]}
              emptyTitle={
                selectedCategory === 'Watched' && !isAuthenticated
                  ? 'Sign in to view your watched videos'
                  : `No videos found in "${selectedCategory}"`
              }
              emptyDescription={
                selectedCategory === 'Watched' && !isAuthenticated
                  ? 'Your watch history is available once you sign in to your VidTube account.'
                  : 'Try another category chip or browse all public videos.'
              }
            />
            {selectedCategory === 'Watched' && !isAuthenticated ? (
              <Link
                to="/login"
                className="inline-flex items-center px-4 py-2 rounded-full bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition"
              >
                Sign in
              </Link>
            ) : (
              selectedCategory !== 'All' && (
                <button
                  type="button"
                  onClick={() => handleSelectCategory('All')}
                  className="inline-flex items-center px-4 py-2 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-sm font-semibold hover:opacity-90 transition"
                >
                  Browse all videos
                </button>
              )
            )}
          </div>
        ) : (
          <>
            <VideoGrid videos={videos} />

            {/* Pagination Control */}
            {hasMore && (
              <div className="flex flex-col items-center justify-center pb-12 pt-2 gap-2">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => loadVideos(page + 1, true)}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full border border-neutral-300 dark:border-neutral-700 bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-sm font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] transition disabled:opacity-60"
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading more...
                    </>
                  ) : (
                    `Show more videos (${totalVideos - videos.length} more)`
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default HomePage;
