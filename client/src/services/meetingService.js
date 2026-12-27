/**
 * VidTube Meetings REST API Service
 */
import api from './api';

export const meetingService = {
  createMeeting: (payload) => api.post('/meetings', payload),

  getMyMeetings: () => api.get('/meetings/my-meetings'),

  getMeetingDetails: (meetingCode, inviteToken = '') =>
    api.get(`/meetings/${meetingCode}`, {
      params: inviteToken ? { invite: inviteToken } : {}
    }),

  validateInvite: (meetingCode, inviteToken) =>
    api.post(`/meetings/${meetingCode}/validate-invite`, { inviteToken }),

  getIceServers: (meetingCode, inviteToken = '') =>
    api.get(`/meetings/${meetingCode}/ice-servers`, {
      params: inviteToken ? { invite: inviteToken } : {}
    }),

  joinMeeting: (meetingCode, inviteToken = '') =>
    api.post(`/meetings/${meetingCode}/join`, { inviteToken }),

  leaveMeeting: (meetingCode) => api.post(`/meetings/${meetingCode}/leave`),

  endMeeting: (meetingCode) => api.post(`/meetings/${meetingCode}/end`),

  getParticipants: (meetingCode) => api.get(`/meetings/${meetingCode}/participants`),

  updatePermissions: (meetingCode, permissions) =>
    api.patch(`/meetings/${meetingCode}/permissions`, permissions),

  moderateParticipant: (meetingCode, payload) =>
    api.post(`/meetings/${meetingCode}/moderation`, payload),

  getMessages: (meetingCode) => api.get(`/meetings/${meetingCode}/messages`),

  sendMessage: (meetingCode, { content = '', file = null }) => {
    if (file) {
      const formData = new FormData();
      if (content) formData.append('content', content);
      formData.append('file', file);
      return api.post(`/meetings/${meetingCode}/messages`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
    }
    return api.post(`/meetings/${meetingCode}/messages`, { content });
  },

  downloadAttachmentBlob: (meetingCode, messageId) =>
    api.get(`/meetings/${meetingCode}/files/${messageId}`, { responseType: 'blob' }),

  submitRecordingConsent: (meetingCode, consent) =>
    api.post(`/meetings/${meetingCode}/recording/consent`, { consent }),

  uploadRecording: (meetingCode, blob, { title, durationSeconds }) => {
    const formData = new FormData();
    formData.append('recording', blob, `meeting-${meetingCode}.webm`);
    formData.append('title', title || `VidTube Meeting ${meetingCode}`);
    formData.append('durationSeconds', String(durationSeconds || 0));
    return api.post(`/meetings/${meetingCode}/recordings`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000
    });
  },

  getRecordings: (meetingCode) => api.get(`/meetings/${meetingCode}/recordings`),

  downloadRecordingBlob: (meetingCode, recordingId) =>
    api.get(`/meetings/${meetingCode}/recordings/${recordingId}/download`, {
      responseType: 'blob',
      timeout: 120000
    }),

  deleteRecording: (meetingCode, recordingId) =>
    api.delete(`/meetings/${meetingCode}/recordings/${recordingId}`)
};

export default meetingService;
