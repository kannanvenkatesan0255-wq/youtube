/**
 * VidTube Responsive Video Grid & Skeleton Components
 * YouTube layout: 1 col on mobile, 2 col on tablet, 3-4 col on desktop
 */
import React from 'react';
import { Film } from 'lucide-react';
import VideoCard from './VideoCard';

export const VideoGridSkeleton = ({ count = 8 }) => {
  return (
    <div
      aria-label="Loading videos"
      className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8 pb-12"
    >
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="flex flex-col animate-pulse">
          <div className="aspect-video w-full rounded-xl bg-neutral-200 dark:bg-neutral-800" />
          <div className="flex gap-3 items-start mt-3 px-0.5">
            <div className="w-9 h-9 rounded-full bg-neutral-200 dark:bg-neutral-800 flex-shrink-0" />
            <div className="flex-1 space-y-2 pt-0.5">
              <div className="h-4 bg-neutral-200 dark:bg-neutral-800 rounded w-11/12" />
              <div className="h-3.5 bg-neutral-200 dark:bg-neutral-800 rounded w-2/3" />
              <div className="h-3 bg-neutral-200 dark:bg-neutral-800 rounded w-1/2" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

export const VideoGrid = ({ videos = [], emptyTitle = 'No videos found', emptyDescription = '' }) => {
  if (!videos || videos.length === 0) {
    return (
      <div className="py-16 px-4 text-center flex flex-col items-center justify-center text-neutral-500 dark:text-neutral-400">
        <div className="w-14 h-14 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mb-3">
          <Film className="w-7 h-7 text-neutral-400 dark:text-neutral-500" />
        </div>
        <p className="text-base font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">{emptyTitle}</p>
        {emptyDescription && (
          <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mt-1 max-w-md">{emptyDescription}</p>
        )}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8 pb-8">
      {videos.map((video) => (
        <VideoCard key={video._id || video.id} video={video} />
      ))}
    </div>
  );
};

export default VideoGrid;
