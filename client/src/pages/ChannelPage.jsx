/**
 * Public Channel / User Profile Page
 * Linked from commenter usernames, channel links, and @mentions
 */
import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { Tv, MapPin, CheckCircle2, Film, Users } from 'lucide-react';
import api from '../services/api';
import Avatar from '../components/common/Avatar';
import SubscribeButton from '../components/engagement/SubscribeButton';
import VideoGrid from '../components/video/VideoGrid';
import Spinner from '../components/common/Spinner';

export const ChannelPage = () => {
  const { channelId } = useParams();
  const [channel, setChannel] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let isMounted = true;
    const loadChannel = async () => {
      setLoading(true);
      setError('');
      try {
        const res = await api.get(`/channels/${encodeURIComponent(channelId)}`);
        if (!isMounted) return;
        setChannel(res?.data || null);
      } catch (err) {
        if (!isMounted) return;
        setError(err.response?.data?.message || 'Channel not found.');
      } finally {
        if (isMounted) setLoading(false);
      }
    };
    loadChannel();
    return () => {
      isMounted = false;
    };
  }, [channelId]);

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !channel) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-2">
        <Tv className="w-12 h-12 mx-auto text-neutral-400" />
        <h1 className="text-xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          Channel not found
        </h1>
        <p className="text-sm text-neutral-500">{error || 'This channel may have been removed.'}</p>
      </div>
    );
  }

  const publicLocation = channel.owner?.publicLocation || '';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Banner */}
      {(channel.banner || channel.bannerUrl) ? (
        <div className="h-36 sm:h-48 w-full rounded-2xl overflow-hidden bg-neutral-200 dark:bg-neutral-800">
          <img src={channel.banner || channel.bannerUrl} alt={channel.name} className="w-full h-full object-cover" />
        </div>
      ) : (
        <div className="h-28 sm:h-36 w-full rounded-2xl bg-gradient-to-r from-neutral-900 via-neutral-800 to-[#FF0033]/80" />
      )}

      {/* Channel Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center gap-4">
          <Avatar
            src={channel.avatar || channel.owner?.avatar}
            name={channel.name}
            size="xl"
          />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                {channel.name}
              </h1>
              {channel.isVerified && <CheckCircle2 className="w-5 h-5 text-blue-500" />}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 mt-1">
              <span className="font-medium text-neutral-700 dark:text-neutral-300">
                {channel.handle}
              </span>
              <span>&bull;</span>
              <span className="inline-flex items-center gap-1">
                <Users className="w-3.5 h-3.5" />
                {channel.subscribersCount || 0} subscribers
              </span>
              <span>&bull;</span>
              <span className="inline-flex items-center gap-1">
                <Film className="w-3.5 h-3.5" />
                {channel.videosCount || channel.videos?.length || 0} videos
              </span>
              {publicLocation && (
                <>
                  <span>&bull;</span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5" />
                    {publicLocation}
                  </span>
                </>
              )}
            </div>
            {channel.description && (
              <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 mt-2 max-w-2xl">
                {channel.description}
              </p>
            )}
          </div>
        </div>

        <SubscribeButton
          channelId={channel._id}
          channelOwnerId={channel.owner?._id}
          initialSubscribersCount={channel.subscribersCount || 0}
        />
      </div>

      {/* Public Videos */}
      <div className="space-y-4">
        <h2 className="text-base font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          Uploaded Videos
        </h2>
        {channel.videos && channel.videos.length > 0 ? (
          <VideoGrid videos={channel.videos.map((v) => ({ ...v, channel }))} />
        ) : (
          <div className="py-12 text-center text-sm text-neutral-500 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800">
            No public videos uploaded yet.
          </div>
        )}
      </div>
    </div>
  );
};

export default ChannelPage;
