/**
 * Responsive Meeting Participant Video Grid
 * Automatically spotlights screen-sharing / pinned / active speaker feeds cleanly,
 * with responsive grid breakpoints across desktop, tablet, and mobile.
 */
import React, { useMemo } from 'react';
import VideoTile from './VideoTile';

export const ParticipantGrid = ({
  participants = [],
  selfUserId = '',
  localStream = null,
  screenStream = null,
  remoteStreams = {},
  pinnedUserId = null,
  onTogglePin
}) => {
  const spotlightParticipant = useMemo(() => {
    if (pinnedUserId) {
      const pinned = participants.find(
        (p) => (p.user?._id || p.user).toString() === pinnedUserId
      );
      if (pinned) return pinned;
    }
    const presenter = participants.find((p) => p.screenSharing);
    if (presenter) return presenter;
    if (participants.length === 2) {
      return participants.find((p) => (p.user?._id || p.user).toString() !== selfUserId) || participants[0];
    }
    return null;
  }, [participants, pinnedUserId, selfUserId]);

  const getStreamFor = (p) => {
    const uid = (p.user?._id || p.user).toString();
    if (uid === selfUserId) {
      return p.screenSharing && screenStream ? screenStream : localStream;
    }
    return remoteStreams[uid] || null;
  };

  if (spotlightParticipant) {
    const spotUid = (spotlightParticipant.user?._id || spotlightParticipant.user).toString();
    const sideParticipants = participants.filter(
      (p) => (p.user?._id || p.user).toString() !== spotUid
    );

    return (
      <div className="flex-1 flex flex-col lg:flex-row gap-3 p-3 min-h-0">
        {/* Main Speaker / Presentation Spotlight */}
        <div className="flex-1 min-h-[260px] lg:min-h-0">
          <VideoTile
            participant={spotlightParticipant}
            stream={getStreamFor(spotlightParticipant)}
            isSelf={spotUid === selfUserId}
            isPinned={pinnedUserId === spotUid}
            onTogglePin={() => onTogglePin?.(spotUid)}
          />
        </div>

        {/* Filmstrip Side / Bottom Strip */}
        {sideParticipants.length > 0 && (
          <div className="flex lg:flex-col gap-2.5 overflow-x-auto lg:overflow-y-auto lg:w-64 xl:w-72 flex-shrink-0">
            {sideParticipants.map((p) => {
              const uid = (p.user?._id || p.user).toString();
              return (
                <div key={uid} className="w-48 sm:w-56 lg:w-full h-36 lg:h-40 flex-shrink-0">
                  <VideoTile
                    participant={p}
                    stream={getStreamFor(p)}
                    isSelf={uid === selfUserId}
                    isPinned={pinnedUserId === uid}
                    onTogglePin={() => onTogglePin?.(uid)}
                    compact
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const count = participants.length;
  const gridCols =
    count <= 1
      ? 'grid-cols-1 max-w-4xl mx-auto'
      : count === 2
      ? 'grid-cols-1 md:grid-cols-2'
      : count <= 4
      ? 'grid-cols-1 sm:grid-cols-2'
      : count <= 9
      ? 'grid-cols-2 lg:grid-cols-3'
      : 'grid-cols-2 md:grid-cols-3 xl:grid-cols-4';

  return (
    <div className={`flex-1 grid ${gridCols} gap-3 p-3 auto-rows-fr min-h-0 w-full`}>
      {participants.map((p) => {
        const uid = (p.user?._id || p.user).toString();
        return (
          <VideoTile
            key={uid}
            participant={p}
            stream={getStreamFor(p)}
            isSelf={uid === selfUserId}
            isPinned={pinnedUserId === uid}
            onTogglePin={() => onTogglePin?.(uid)}
          />
        );
      })}
    </div>
  );
};

export default ParticipantGrid;
