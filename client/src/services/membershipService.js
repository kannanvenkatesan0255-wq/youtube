/**
 * Membership, Subscription Lifecycle, Invoices & Courses Client Service
 */
import api from './api';

const membershipService = {
  getPlans: () => api.get('/memberships/plans'),

  getMyMembership: () => api.get('/memberships/me'),

  getMyPayments: (params = {}) => api.get('/memberships/payments', { params }),

  getMyLifecycle: (params = {}) => api.get('/memberships/lifecycle', { params }),

  getMyInvoices: (params = {}) => api.get('/memberships/invoices', { params }),

  getInvoicePdfUrl: (invoiceId) => {
    const base = api.defaults.baseURL || '/api';
    return `${base.replace(/\/$/, '')}/memberships/invoices/${invoiceId}/pdf`;
  },

  downloadInvoicePdf: (invoiceId) =>
    api.get(`/memberships/invoices/${invoiceId}/pdf`, { responseType: 'blob' }),

  createOrder: ({ tier, billingCycle = 'monthly', enableAutoRenew = false }) =>
    api.post('/memberships/orders', { tier, billingCycle, enableAutoRenew }),

  recordOrderFailure: (payload) => api.post('/memberships/orders/fail', payload),

  verifyPayment: (payload) => api.post('/memberships/verify', payload),

  cancelMembership: (payload = {}) => api.post('/memberships/cancel', payload),

  downgradeMembership: (payload = {}) => api.post('/memberships/downgrade', payload),

  getCourses: () => api.get('/courses'),

  getCourseDetail: (courseId) => api.get(`/courses/${courseId}`)
};

export default membershipService;
