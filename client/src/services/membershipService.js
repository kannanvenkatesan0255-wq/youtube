/**
 * Membership & Razorpay Billing Client Service
 */
import api from './api';

const membershipService = {
  getPlans: () => api.get('/memberships/plans'),

  getMyMembership: () => api.get('/memberships/me'),

  getMyPayments: (params = {}) => api.get('/memberships/payments', { params }),

  createOrder: (tier) => api.post('/memberships/orders', { tier }),

  verifyPayment: (payload) => api.post('/memberships/verify', payload),

  cancelMembership: (payload = {}) => api.post('/memberships/cancel', payload),

  downgradeMembership: (payload = {}) => api.post('/memberships/downgrade', payload)
};

export default membershipService;
