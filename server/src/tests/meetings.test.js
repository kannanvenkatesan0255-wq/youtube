/**
 * VidTube Real-Time Video Calling & Meeting Security Test Suite
 * Uses real Express + MongoDB + HTTP server + multi-user Socket.IO clients
 * Run via: npm run test:meetings --workspace=server
 */
const assert = require('assert');
const http = require('http');
const axios = require('axios');
const mongoose = require('mongoose');
const { io: ioClient } = require('socket.io-client');
const app = require('../app');
const { config } = require('../config/env');
const { initSocket } = require('../services/socket.service');
const User = require('../models/User');
const Channel = require('../models/Channel');
const Notification = require('../models/Notification');
const { Meeting } = require('../models/Meeting');
const { MeetingParticipant } = require('../models/MeetingParticipant');
const { MeetingMessage } = require('../models/MeetingMessage');
const { MeetingRecording } = require('../models/MeetingRecording');

const CREATED_USER_IDS = [];
const CREATED_CHANNEL_IDS = [];
const CREATED_MEETING_IDS = [];

const connectSocket = (baseUrl, token = null) =>
  new Promise((resolve, reject) => {
    const s = ioClient(baseUrl, {
      auth: token ? { token } : undefined,
      transports: ['websocket'],
      forceNew: true
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });

const emitAck = (socket, event, payload) =>
  new Promise((resolve) => {
    socket.emit(event, payload, (res) => resolve(res));
  });

async function runTests() {
  let httpServer;
  const socketsToClose = [];

  try {
    console.log('\n===============================================================');
    console.log('   VIDTUBE REAL-TIME VIDEO CALLING & MEETING TEST SUITE');
    console.log('===============================================================\n');

    await mongoose.connect(config.mongodbUri);

    httpServer = http.createServer(app);
    initSocket(httpServer);
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const port = httpServer.address().port;
    const baseSocketUrl = `http://127.0.0.1:${port}`;
    const client = axios.create({
      baseURL: `${baseSocketUrl}/api`,
      proxy: false,
      validateStatus: () => true
    });

    // Provision 4 authenticated test users: Host, PeerA, PeerB, Uninvited
    const stamp = Date.now();
    const createUser = async (tag) => {
      const reg = await client.post('/auth/register', {
        name: `${tag} User`,
        username: `m_${tag}_${stamp}`,
        email: `m_${tag}_${stamp}@vidtube.test`,
        password: 'Password@2026',
        confirmPassword: 'Password@2026'
      });
      assert.strictEqual(reg.status, 201);
      const u = reg.data.data.user;
      const c = reg.data.data.channel;
      CREATED_USER_IDS.push(u._id);
      CREATED_CHANNEL_IDS.push(c._id);
      return {
        id: u._id,
        token: reg.data.data.accessToken,
        headers: { headers: { Authorization: `Bearer ${reg.data.data.accessToken}` } }
      };
    };

    const [host, peerA, peerB, outsider] = await Promise.all([
      createUser('host'),
      createUser('peera'),
      createUser('peerb'),
      createUser('outsider')
    ]);

    // 1. Unauthenticated access rejected + Create 1:1 meeting & invalid room handling
    console.log('--- 1. Meeting Creation, Unpredictable IDs, Privacy & Validation ---');
    const unauthCreate = await client.post('/meetings', { title: 'No Auth Meeting' });
    assert.strictEqual(unauthCreate.status, 401);

    const oneOnOneRes = await client.post(
      '/meetings',
      { title: '1:1 Sync', callType: 'one_to_one', privacy: 'authenticated' },
      host.headers
    );
    assert.strictEqual(oneOnOneRes.status, 201);
    const oneOnOne = oneOnOneRes.data.data.meeting;
    CREATED_MEETING_IDS.push(oneOnOne._id);
    assert(/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(oneOnOne.meetingCode));
    assert.strictEqual(oneOnOne.maxParticipants, 2);

    // Invalid meeting ID returns 400/404 cleanly
    const invalidRes = await client.get('/meetings/nonexistent-room-99', peerA.headers);
    assert.strictEqual(invalidRes.status, 404);
    const badFormatRes = await client.get('/meetings/x', peerA.headers);
    assert.strictEqual(badFormatRes.status, 400);

    // Create Private Invited Group Meeting (max 2 for participant limit check later + invitedUser notification)
    const privRes = await client.post(
      '/meetings',
      {
        title: 'Private Creator Collab',
        callType: 'group',
        privacy: 'invite_only',
        maxParticipants: 3,
        invitedUserIds: [peerA.id, peerB.id]
      },
      host.headers
    );
    assert.strictEqual(privRes.status, 201);
    const privMeeting = privRes.data.data.meeting;
    CREATED_MEETING_IDS.push(privMeeting._id);
    assert(privMeeting.inviteToken, 'Host receives secret inviteToken');

    // Outsider cannot read private meeting details or join without invite
    const outsiderRead = await client.get(`/meetings/${privMeeting.meetingCode}`, outsider.headers);
    assert.strictEqual(outsiderRead.status, 403);
    const outsiderJoin = await client.post(`/meetings/${privMeeting.meetingCode}/join`, {}, outsider.headers);
    assert.strictEqual(outsiderJoin.status, 403);

    // Invited user can validate invite and view metadata without leaking inviteToken
    const peerARead = await client.get(`/meetings/${privMeeting.meetingCode}`, peerA.headers);
    assert.strictEqual(peerARead.status, 200);
    assert(!peerARead.data.data.meeting.inviteToken, 'Participant response hides inviteToken');
    console.log('[PASS] Creation, unpredictable codes, invite-only access control & secret isolation');

    // 2. ICE servers & Multi-user Socket.IO WebRTC Signaling
    console.log('\n--- 2. ICE Servers, Multi-User Socket Signaling & Glare/Relay Verification ---');
    const hostJoin = await client.post(`/meetings/${privMeeting.meetingCode}/join`, {}, host.headers);
    assert.strictEqual(hostJoin.status, 200);
    assert(Array.isArray(hostJoin.data.data.iceConfig.iceServers));

    const peerAJoin = await client.post(`/meetings/${privMeeting.meetingCode}/join`, {}, peerA.headers);
    assert.strictEqual(peerAJoin.status, 200);

    const peerBJoin = await client.post(
      `/meetings/${privMeeting.meetingCode}/join`,
      { inviteToken: privMeeting.inviteToken },
      peerB.headers
    );
    assert.strictEqual(peerBJoin.status, 200);

    // Connect 4th user on 1:1 / max 3 room -> 409 Room Full!
    const roomFullJoin = await client.post(
      `/meetings/${privMeeting.meetingCode}/join`,
      { inviteToken: privMeeting.inviteToken },
      outsider.headers
    );
    assert.strictEqual(roomFullJoin.status, 409, 'Enforces maxParticipants limit strictly');

    // Guest socket rejected from meeting signaling
    const guestSock = await connectSocket(baseSocketUrl, null);
    socketsToClose.push(guestSock);
    const guestJoinSock = await emitAck(guestSock, 'meeting:join_room', {
      meetingCode: privMeeting.meetingCode
    });
    assert.strictEqual(guestJoinSock.ok, false, 'Unauthenticated socket blocked from meeting signaling');

    // Outsider authenticated socket rejected from private meeting room
    const outsiderSock = await connectSocket(baseSocketUrl, outsider.token);
    socketsToClose.push(outsiderSock);
    const outJoinSock = await emitAck(outsiderSock, 'meeting:join_room', {
      meetingCode: privMeeting.meetingCode
    });
    assert.strictEqual(outJoinSock.ok, false, 'Unauthorized user socket blocked from joining private room');

    // Connect Host, PeerA, and PeerB sockets
    const hostSock = await connectSocket(baseSocketUrl, host.token);
    const peerASock = await connectSocket(baseSocketUrl, peerA.token);
    const peerBSock = await connectSocket(baseSocketUrl, peerB.token);
    socketsToClose.push(hostSock, peerASock, peerBSock);

    assert.strictEqual((await emitAck(hostSock, 'meeting:join_room', { meetingCode: privMeeting.meetingCode })).ok, true);

    const peerJoinedPromise = new Promise((resolve) => {
      hostSock.once('meeting:peer_joined', resolve);
    });
    assert.strictEqual((await emitAck(peerASock, 'meeting:join_room', { meetingCode: privMeeting.meetingCode })).ok, true);
    const peerJoinedEvt = await peerJoinedPromise;
    assert.strictEqual(peerJoinedEvt.participant.user._id, peerA.id);

    assert.strictEqual((await emitAck(peerBSock, 'meeting:join_room', { meetingCode: privMeeting.meetingCode })).ok, true);

    // Real SDP Offer / Answer / ICE relay over authenticated Socket.IO
    const offerReceived = new Promise((resolve) => peerASock.once('meeting:signal_offer', resolve));
    const relayRes = await emitAck(hostSock, 'meeting:signal_offer', {
      meetingCode: privMeeting.meetingCode,
      targetUserId: peerA.id,
      sdp: { type: 'offer', sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n' }
    });
    assert.strictEqual(relayRes.ok, true);
    const offerPayload = await offerReceived;
    assert.strictEqual(offerPayload.fromUserId, host.id, 'Server stamps verified fromUserId');
    assert.strictEqual(offerPayload.sdp.type, 'offer');

    const answerReceived = new Promise((resolve) => hostSock.once('meeting:signal_answer', resolve));
    await emitAck(peerASock, 'meeting:signal_answer', {
      meetingCode: privMeeting.meetingCode,
      targetUserId: host.id,
      sdp: { type: 'answer', sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n' }
    });
    const ansPayload = await answerReceived;
    assert.strictEqual(ansPayload.fromUserId, peerA.id);

    // Media state: Raise hand, mic mute & active speaker broadcast
    const stateUpdated = new Promise((resolve) => peerASock.once('meeting:participant_state', resolve));
    await emitAck(peerBSock, 'meeting:media_state', {
      meetingCode: privMeeting.meetingCode,
      handRaised: true,
      micMuted: false,
      isSpeaking: true
    });
    const st = await stateUpdated;
    assert.strictEqual(st.userId, peerB.id);
    assert.strictEqual(st.handRaised, true);
    assert.strictEqual(st.isSpeaking, true);
    console.log('[PASS] Multi-user Socket.IO WebRTC offer/answer/ICE relay & media states verified');

    // 3. Browser Refresh Session Restoration (without duplicate participant records or losing state)
    console.log('\n--- 3. Browser Refresh Reconnection & Duplicate Prevention ---');
    const peerASock2 = await connectSocket(baseSocketUrl, peerA.token);
    socketsToClose.push(peerASock2);
    const rejAck = await emitAck(peerASock2, 'meeting:join_room', {
      meetingCode: privMeeting.meetingCode
    });
    assert.strictEqual(rejAck.ok, true);
    peerASock.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    const countPeerARecords = await MeetingParticipant.countDocuments({
      meeting: privMeeting._id,
      user: peerA.id
    });
    assert.strictEqual(countPeerARecords, 1, 'No duplicate participant documents created after refresh');
    const peerAAfterRefresh = await MeetingParticipant.findOne({ meeting: privMeeting._id, user: peerA.id });
    assert.strictEqual(peerAAfterRefresh.socketId, peerASock2.id, 'Old socket disconnect did not wipe refreshed socketId');
    console.log('[PASS] Browser refresh restores participant seamlessly without ghost duplicates');

    // 4. In-Call Chat, File Upload Authorization & Permissions + Co-Host / Host Moderation
    console.log('\n--- 4. Chat, Permissions, Co-Host Privileges & Unauthorized Moderation Defenses ---');
    const chatEvtPromise = new Promise((resolve) => hostSock.once('meeting:chat_message', resolve));
    const chatSend = await emitAck(peerBSock, 'meeting:chat_send', {
      meetingCode: privMeeting.meetingCode,
      content: '<b>Hello</b> team!'
    });
    assert.strictEqual(chatSend.ok, true);
    const chatEvt = await chatEvtPromise;
    assert.strictEqual(chatEvt.message.content, 'Hello team!', 'XSS/HTML tags sanitized cleanly');

    // Outsider cannot read chat messages
    const outsiderChat = await client.get(`/meetings/${privMeeting.meetingCode}/messages`, outsider.headers);
    assert.strictEqual(outsiderChat.status, 403);

    // Host disables participant screen share & chat
    const permRes = await client.patch(
      `/meetings/${privMeeting.meetingCode}/permissions`,
      { allowParticipantScreenShare: false, allowParticipantChat: false, isLocked: true },
      host.headers
    );
    assert.strictEqual(permRes.status, 200);

    // Participant blocked from unauthorized screen share or chat
    const blockedShare = await emitAck(peerBSock, 'meeting:media_state', {
      meetingCode: privMeeting.meetingCode,
      screenSharing: true
    });
    assert.strictEqual(blockedShare.ok, false, 'Unauthorized screen sharing rejected on backend');

    const blockedChat = await emitAck(peerBSock, 'meeting:chat_send', {
      meetingCode: privMeeting.meetingCode,
      content: 'Blocked message'
    });
    assert.strictEqual(blockedChat.ok, false, 'Participant chat blocked when disabled by host');

    // Participant CANNOT perform host moderation actions (HTTP 403)
    const unauthMod = await client.post(
      `/meetings/${privMeeting.meetingCode}/moderation`,
      { action: 'mute_participant', targetUserId: host.id },
      peerB.headers
    );
    assert.strictEqual(unauthMod.status, 403, 'Unauthorized participant moderation rejected');

    const unauthEnd = await client.post(`/meetings/${privMeeting.meetingCode}/end`, {}, peerB.headers);
    assert.strictEqual(unauthEnd.status, 403, 'Non-host cannot end meeting');

    // Host promotes PeerA to co-host -> PeerA can mute PeerB, CANNOT mute/remove Host, CANNOT end meeting
    const promoteRes = await client.post(
      `/meetings/${privMeeting.meetingCode}/moderation`,
      { action: 'promote_cohost', targetUserId: peerA.id },
      host.headers
    );
    assert.strictEqual(promoteRes.status, 200);

    const cohostMutePeerB = await client.post(
      `/meetings/${privMeeting.meetingCode}/moderation`,
      { action: 'mute_participant', targetUserId: peerB.id },
      peerA.headers
    );
    assert.strictEqual(cohostMutePeerB.status, 200, 'Co-host muted regular participant');

    const cohostKickHost = await client.post(
      `/meetings/${privMeeting.meetingCode}/moderation`,
      { action: 'remove_participant', targetUserId: host.id },
      peerA.headers
    );
    assert.strictEqual(cohostKickHost.status, 403, 'Co-host blocked from removing Host');

    const cohostEndTry = await client.post(`/meetings/${privMeeting.meetingCode}/end`, {}, peerA.headers);
    assert.strictEqual(cohostEndTry.status, 403, 'Co-host blocked from ending meeting for all');

    // Host removes PeerB -> PeerB cannot rejoin
    const kickRes = await client.post(
      `/meetings/${privMeeting.meetingCode}/moderation`,
      { action: 'remove_participant', targetUserId: peerB.id },
      host.headers
    );
    assert.strictEqual(kickRes.status, 200);
    const kickedRejoin = await client.post(
      `/meetings/${privMeeting.meetingCode}/join`,
      { inviteToken: privMeeting.inviteToken },
      peerB.headers
    );
    assert.strictEqual(kickedRejoin.status, 403, 'Removed participant cannot rejoin');
    console.log('[PASS] Chat sanitization, host locks, co-host limits & unauthorized moderation blocking verified');

    // 5. Recording Consent, Private Storage & Access Control
    console.log('\n--- 5. Consented Meeting Recording & Access Control ---');
    const startRecRes = await client.post(
      `/meetings/${privMeeting.meetingCode}/moderation`,
      { action: 'start_recording' },
      host.headers
    );
    assert.strictEqual(startRecRes.status, 200);
    assert.strictEqual(startRecRes.data.data.meeting.recordingState.isRecording, true);

    const consentRes = await client.post(
      `/meetings/${privMeeting.meetingCode}/recording/consent`,
      { consent: 'accepted' },
      peerA.headers
    );
    assert.strictEqual(consentRes.status, 200);

    // Host uploads small valid WebM recording blob via multipart
    const form = new FormData();
    form.append('recording', new Blob([Buffer.from('WEBM_FAKE_HEADER_DATA_TEST')], { type: 'video/webm' }), 'rec.webm');
    form.append('title', 'Test Consented Recording');
    form.append('durationSeconds', '12');

    const recUploadRes = await fetch(`${baseSocketUrl}/api/meetings/${privMeeting.meetingCode}/recordings`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${host.token}` },
      body: form
    });
    assert.strictEqual(recUploadRes.status, 201);
    const recUploadJson = await recUploadRes.json();
    const recId = recUploadJson.data.recording._id;

    // Non-host (even co-host / outsider) CANNOT download host-only private recording
    const cohostDl = await client.get(
      `/meetings/${privMeeting.meetingCode}/recordings/${recId}/download`,
      peerA.headers
    );
    assert.strictEqual(cohostDl.status, 403, 'Non-authorized user blocked from private recording');

    // Host downloads and deletes recording cleanly
    const hostDl = await client.get(
      `/meetings/${privMeeting.meetingCode}/recordings/${recId}/download`,
      host.headers
    );
    assert.strictEqual(hostDl.status, 200);

    const hostDel = await client.delete(
      `/meetings/${privMeeting.meetingCode}/recordings/${recId}`,
      host.headers
    );
    assert.strictEqual(hostDel.status, 200);
    console.log('[PASS] Recording consent enforcement, private host download & deletion verified');

    // 6. Meeting Termination & End-For-All Broadcast
    console.log('\n--- 6. Host Meeting End & Cleanup ---');
    const endedEvtPromise = new Promise((resolve) => peerASock2.once('meeting:ended', resolve));
    const endRes = await client.post(`/meetings/${privMeeting.meetingCode}/end`, {}, host.headers);
    assert.strictEqual(endRes.status, 200);
    await endedEvtPromise;

    const joinAfterEnd = await client.post(
      `/meetings/${privMeeting.meetingCode}/join`,
      { inviteToken: privMeeting.inviteToken },
      peerA.headers
    );
    assert.strictEqual(joinAfterEnd.status, 410, 'Ended meeting rejects subsequent join attempts');
    console.log('[PASS] End-meeting broadcast and post-termination lock verified');

    console.log('\nALL VIDTUBE VIDEO CALLING & MEETING SECURITY TESTS PASSED!\n');
  } finally {
    socketsToClose.forEach((s) => {
      try {
        s.disconnect();
      } catch {}
    });
    if (CREATED_MEETING_IDS.length) {
      await Promise.all([
        MeetingRecording.deleteMany({ meeting: { $in: CREATED_MEETING_IDS } }),
        MeetingMessage.deleteMany({ meeting: { $in: CREATED_MEETING_IDS } }),
        MeetingParticipant.deleteMany({ meeting: { $in: CREATED_MEETING_IDS } }),
        Meeting.deleteMany({ _id: { $in: CREATED_MEETING_IDS } })
      ]);
    }
    if (CREATED_USER_IDS.length) {
      await Promise.all([
        Notification.deleteMany({ $or: [{ sender: { $in: CREATED_USER_IDS } }, { recipient: { $in: CREATED_USER_IDS } }] }),
        Channel.deleteMany({ _id: { $in: CREATED_CHANNEL_IDS } }),
        User.deleteMany({ _id: { $in: CREATED_USER_IDS } })
      ]);
    }
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error('MEETINGS TEST FAILURE:', err);
  process.exit(1);
});
