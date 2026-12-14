import axios from 'axios';
import api, { API_BASE } from './client';

const publicApi = axios.create({
  baseURL: `${API_BASE}/public`,
  headers: { 'Content-Type': 'application/json' },
  timeout: 30000,
});

export const authAPI = {
  register: (data) => api.post('/auth/register', data),
  login: (data) => api.post('/auth/login', data),
  logout: () => api.post('/auth/logout'),
  me: () => api.get('/auth/me'),
};

export const dashboardAPI = {
  get: () => api.get('/dashboard'),
};

export const membersAPI = {
  list: (params) => api.get('/members', { params }),
  get: (id) => api.get(`/members/${id}`),
  create: (data) => api.post('/members', data),
  update: (id, data) => api.put(`/members/${id}`, data),
  delete: (id, params) => api.delete(`/members/${id}`, { params }),
  stats: () => api.get('/members/stats'),
  importCsv: (data) => api.post('/members/import', data),
  birthdays: (params) => api.get('/members/birthdays', { params }),
  sendBirthdayWish: (id, data = {}) => api.post(`/members/${id}/birthday-wish`, data),
  anniversaries: (params) => api.get('/members/anniversaries', { params }),
  sendAnniversaryWish: (id, data = {}) => api.post(`/members/${id}/anniversary-wish`, data),
  linkSpouse: (id, data) => api.post(`/members/${id}/link-spouse`, data),
  getFamily: (id) => api.get(`/members/${id}/family`),
  getVirtualAccount: (id) => api.get(`/members/${id}/virtual-account`),
  generateVirtualAccount: (id) => api.post(`/members/${id}/virtual-account`),
  uploadPhoto: (formData) => api.post('/members/upload-photo', formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
};

export const firstTimersAPI = {
  list: (params) => api.get('/first-timers', { params }),
  create: (data) => api.post('/first-timers', data),
  update: (id, data) => api.put(`/first-timers/${id}`, data),
  updateFollowUp: (id, data) => api.patch(`/first-timers/${id}/follow-up`, data),
  convert: (id) => api.post(`/first-timers/${id}/convert`),
  delete: (id) => api.delete(`/first-timers/${id}`),
  stats: () => api.get('/first-timers/stats'),
  importCsv: (data) => api.post('/first-timers/import', data),
  getSequenceSettings: () => api.get('/first-timers/sequence/settings'),
  updateSequenceSettings: (data) => api.put('/first-timers/sequence/settings', data),
  getMemberQueue: (id) => api.get(`/first-timers/${id}/sequence-queue`),
  cancelMemberQueue: (id) => api.post(`/first-timers/${id}/cancel-sequence`),
  triggerMemberSequence: (id) => api.post(`/first-timers/${id}/trigger-sequence`),
};

export const servicePlansAPI = {
  list: (params) => api.get('/service-plans', { params }),
  get: (id) => api.get(`/service-plans/${id}`),
  create: (data) => api.post('/service-plans', data),
  update: (id, data) => api.put(`/service-plans/${id}`, data),
  delete: (id) => api.delete(`/service-plans/${id}`),
  setTimeline: (id, items) => api.put(`/service-plans/${id}/timeline`, { items }),
  addVolunteer: (id, data) => api.post(`/service-plans/${id}/volunteers`, data),
  removeVolunteer: (id, volunteerId) => api.delete(`/service-plans/${id}/volunteers/${volunteerId}`),
  sendVolunteerReminder: (id, volunteerId, data = {}) => api.post(`/service-plans/${id}/volunteers/${volunteerId}/remind`, data),
  duplicate: (id, data) => api.post(`/service-plans/${id}/duplicate`, data),
  getLiveCue: (id) => api.get(`/service-plans/${id}/live`),
  updateLiveCue: (id, liveState) => api.post(`/service-plans/${id}/live`, { liveState }),
  listBlockouts: (params) => api.get('/service-plans/blockouts/list', { params }),
  addBlockout: (data) => api.post('/service-plans/blockouts', data),
  deleteBlockout: (id) => api.delete(`/service-plans/blockouts/${id}`),
  requestSwap: (id, data) => api.post(`/service-plans/${id}/swap-request`, data),
  listSwaps: (id) => api.get(`/service-plans/${id}/swap-requests`),
  respondSwap: (swapId, action) => api.post(`/service-plans/swap-requests/${swapId}/respond`, { action }),
  getMyBlockouts: () => api.get('/me/volunteer/blockouts'),
  addMyBlockout: (data) => api.post('/me/volunteer/blockouts', data),
  deleteMyBlockout: (id) => api.delete(`/me/volunteer/blockouts/${id}`),
};


export const eventsAPI = {
  list: (params) => api.get('/events', { params }),
  get: (id) => api.get(`/events/${id}`),
  create: (data) => api.post('/events', data),
  update: (id, data) => api.put(`/events/${id}`, data),
  delete: (id) => api.delete(`/events/${id}`),
  sendReminder: (id) => api.post(`/events/${id}/remind`),
  stats: () => api.get('/events/stats'),
  recordAttendance: (id, data) => api.post(`/events/${id}/attendance`, data),
  getAttendance: (id) => api.get(`/events/${id}/attendance`),
  saveHeadcount: (id, data) => api.post(`/events/${id}/headcount`, data),
  ensureWeeklyServices: () => api.post('/events/weekly/ensure'),
};

export const financeAPI = {
  summary: (params) => api.get('/finance/summary', { params }),
  transactions: (params) => api.get('/finance/transactions', { params }),
  createTransaction: (data) => api.post('/finance/transactions', data),
  recordServiceCollection: (data) => api.post('/finance/service-collections', data),
  controls: () => api.get('/finance/controls'),
  updateControls: (data) => api.put('/finance/controls', data),
  approveTransaction: (id) => api.post(`/finance/transactions/${id}/approve`),
  reverseTransaction: (id, data) => api.post(`/finance/transactions/${id}/reverse`, data),
  accounts: () => api.get('/finance/accounts'),
  createAccount: (data) => api.post('/finance/accounts', data),
  categories: () => api.get('/finance/categories'),
  createCategory: (data) => api.post('/finance/categories', data),
  importTransactions: (data) => api.post('/finance/transactions/import', data),
  reconciliationBatches: () => api.get('/finance/reconciliation'),
  importStatement: (data) => api.post('/finance/reconciliation/import', data),
  reconciliationBatch: (id) => api.get(`/finance/reconciliation/${id}`),
  matchStatementEntry: (entryId, transactionId) => api.post(`/finance/reconciliation/entries/${entryId}/match`, { transactionId }),
  ignoreStatementEntry: (entryId, reason) => api.post(`/finance/reconciliation/entries/${entryId}/ignore`, { reason }),
  completeReconciliation: (batchId) => api.post(`/finance/reconciliation/${batchId}/complete`),
};

export const departmentsAPI = {
  list: () => api.get('/departments'),
  create: (data) => api.post('/departments', data),
  update: (id, data) => api.put(`/departments/${id}`, data),
  delete: (id) => api.delete(`/departments/${id}`),
  members: (id) => api.get(`/departments/${id}/members`),
  addMember: (id, data) => api.post(`/departments/${id}/members`, data),
  removeMember: (id, memberId) => api.delete(`/departments/${id}/members/${memberId}`),
  // Pre-Service Operational Checklists & Readiness
  checklists: (deptId) => api.get(`/departments/${deptId}/checklists`),
  checklistDetails: (deptId, clId) => api.get(`/departments/${deptId}/checklists/${clId}`),
  createChecklist: (deptId, data) => api.post(`/departments/${deptId}/checklists`, data),
  updateChecklist: (deptId, clId, data) => api.put(`/departments/${deptId}/checklists/${clId}`, data),
  deleteChecklist: (deptId, clId) => api.delete(`/departments/${deptId}/checklists/${clId}`),
  addItem: (deptId, clId, data) => api.post(`/departments/${deptId}/checklists/${clId}/items`, data),
  updateItem: (deptId, clId, itemId, data) => api.put(`/departments/${deptId}/checklists/${clId}/items/${itemId}`, data),
  deleteItem: (deptId, clId, itemId) => api.delete(`/departments/${deptId}/checklists/${clId}/items/${itemId}`),
  broadcastChecklist: (deptId, clId, data) => api.post(`/departments/${deptId}/checklists/${clId}/broadcast`, data),
  getTemplates: (deptId) => api.get(`/departments/${deptId}/templates`),
  saveTemplate: (deptId, data) => api.post(`/departments/${deptId}/templates`, data),
  getPresets: (category) => api.get('/departments/presets', { params: { category } }),
};

export const branchesAPI = {
  list: () => api.get('/branches'),
  get: (id) => api.get(`/branches/${id}`),
  create: (data) => api.post('/branches', data),
  update: (id, data) => api.put(`/branches/${id}`, data),
};

export const mediaAPI = {
  list: (params) => api.get('/media', { params }),
  create: (data) => api.post('/media', data),
  upload: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/media/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  publish: (id) => api.patch(`/media/${id}/publish`),
  stats: () => api.get('/media/stats'),
};

export const prayerAPI = {
  list: (params) => api.get('/prayer', { params }),
  create: (data) => api.post('/prayer', data),
  update: (id, data) => api.patch(`/prayer/${id}`, data),
};

export const communicationsAPI = {
  list: (params) => api.get('/communications', { params }),
  create: (data) => api.post('/communications', data),
  send: (id) => api.post(`/communications/${id}/send`),
  deliveries: (id) => api.get(/communications//deliveries),
  delete: (id) => api.delete(`/communications/${id}`),
  stats: () => api.get('/communications/stats'),
  previewAudience: (data) => api.post('/communications/preview-audience', data),
  uploadImage: (file) => {
    const formData = new FormData();
    formData.append('image', file);
    return api.post('/communications/upload-image', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
};

export const usersAPI = {
  list: () => api.get('/users'),
  invite: (data) => api.post('/users', data),
  update: (id, data) => api.put(`/users/${id}`, data),
  resetPassword: (id) => api.post(`/users/${id}/reset-password`),
  delete: (id, params) => api.delete(`/users/${id}`, { params }),
};

const reportRequest = (path, params) => api.get(path, { params, suppressGlobalErrorToast: true });

export const reportsAPI = {
  seniorPastorBrief: (params) => reportRequest('/reports/senior-pastor-brief', params),
  members: (params) => reportRequest('/reports/members', params),
  finance: (params) => reportRequest('/reports/finance', params),
  attendance: (params) => reportRequest('/reports/attendance', params),
  firstTimers: (params) => reportRequest('/reports/first-timers', params),
  friendshipUnit: (params) => reportRequest('/reports/friendship-unit', params),
  hangoutAssimilation: (params) => reportRequest('/reports/hangout-assimilation', params),
  financeExecutive: (params) => reportRequest('/reports/finance-executive', params),
  budgetPerformance: (params) => reportRequest('/reports/budget-performance', params),
  procurementAudit: (params) => reportRequest('/reports/procurement-audit', params),
};

export const budgetsAPI = {
  list: (params) => api.get('/budgets', { params }),
  get: (id) => api.get(`/budgets/${id}`),
  summary: (params) => api.get('/budgets/summary/overview', { params }),
  create: (data) => api.post('/budgets', data),
  update: (id, data) => api.put(`/budgets/${id}`, data),
  delete: (id) => api.delete(`/budgets/${id}`),
  submit: (id) => api.post(`/budgets/${id}/submit`),
  approve: (id, data) => api.post(`/budgets/${id}/approve`, data),
  reject: (id, data) => api.post(`/budgets/${id}/reject`, data),
};

export const followUpsAPI = {
  list: (params) => api.get('/follow-ups', { params }),
  mine: () => api.get('/follow-ups/mine'),
  stats: () => api.get('/follow-ups/stats'),
  create: (data) => api.post('/follow-ups', data),
  update: (id, data) => api.patch(`/follow-ups/${id}`, data),
};

export const settingsAPI = {
  getChurch: () => api.get('/settings'),
  getStats: () => api.get('/settings/stats'),
  updateChurch: (data) => api.put('/settings/church', data),
  uploadBranding: (formData) => api.post('/settings/upload-branding', formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  updateProfile: (data) => api.put('/settings/profile', data),
  changePassword: (data) => api.post('/settings/change-password', data),
  getMessaging: () => api.get('/settings/messaging'),
  updateMessaging: (data) => api.put('/settings/messaging', data),
  testMessaging: (data) => api.post('/settings/messaging/test', data),
};

export const onboardingAPI = {
  checklist: () => api.get('/onboarding'),
  acknowledge: (step, status = 'completed') => api.put(`/onboarding/steps/${step}`, { status }),
};

export const dataManagementAPI = {
  retention: () => api.get('/data-management/retention'),
  updateRetention: (data) => api.put('/data-management/retention', data),
  exportChurch: () => api.get('/data-management/export', { responseType: 'blob' }),
  privacyRequests: () => api.get('/data-management/privacy-requests'),
  requestMemberErasure: (memberId, reason) => api.post(`/data-management/privacy-requests/members/${memberId}`, { reason }),
  reviewPrivacyRequest: (id, decision, note) => api.post(`/data-management/privacy-requests/${id}/review`, { decision, note }),
};

export const searchAPI = {
  global: (q) => api.get('/search', { params: { q } }),
};

export const groupsAPI = {
  list: () => api.get('/groups'),
  create: (data) => api.post('/groups', data),
  update: (id, data) => api.put(`/groups/${id}`, data),
  members: (id) => api.get(`/groups/${id}/members`),
  addMember: (id, data) => api.post(`/groups/${id}/members`, data),
  removeMember: (id, memberId) => api.delete(`/groups/${id}/members/${memberId}`),
};

export const assetsAPI = {
  list: (params) => api.get('/assets', { params }),
  get: (id) => api.get(`/assets/${id}`),
  create: (data) => api.post('/assets', data),
  update: (id, data) => api.put(`/assets/${id}`, data),
  delete: (id) => api.delete(`/assets/${id}`),
  stats: (params) => api.get('/assets/stats', { params }),
  uploadPhoto: (formData) => api.post('/assets/upload-photo', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  incidents: (params) => api.get('/assets/incidents', { params }),
  incidentStats: () => api.get('/assets/incidents/stats'),
  reportIncident: (data) => api.post('/assets/incidents', data),
  updateIncidentStatus: (id, data) => api.patch(`/assets/incidents/${id}/status`, data),
};

export const okrsAPI = {
  list: (params) => api.get('/okrs', { params }),
  scorecard: (params) => api.get('/okrs/scorecard', { params }),
  granularSummary: (params) => api.get('/okrs/granular-summary', { params }),
  create: (data) => api.post('/okrs', data),
  update: (id, data) => api.put(`/okrs/${id}`, data),
  updateProgress: (id, data) => api.patch(`/okrs/${id}/progress`, data),
  verify: (id, data) => api.patch(`/okrs/${id}/verify`, data),
  review: (id, data) => api.patch(`/okrs/${id}/review`, data),
  delete: (id) => api.delete(`/okrs/${id}`),
};

export const testimoniesAPI = {
  list: (params) => api.get('/testimonies', { params }),
  stats: () => api.get('/testimonies/stats'),
  get: (id) => api.get(`/testimonies/${id}`),
  submit: (data) => api.post('/testimonies', data),
  review: (id, data) => api.put(`/testimonies/${id}/review`, data),
  delete: (id) => api.delete(`/testimonies/${id}`),
};

export const counselingAPI = {
  list: (params) => api.get('/counseling', { params }),
  create: (data) => api.post('/counseling', data),
  update: (id, data) => api.patch(`/counseling/${id}`, data),
  stats: () => api.get('/counseling/stats'),
};

export const welfareAPI = {
  packages: () => api.get('/welfare/packages'),
  createPackage: (data) => api.post('/welfare/packages', data),
  applications: (params) => api.get('/welfare/applications', { params }),
  createApplication: (data) => api.post('/welfare/applications', data),
  reviewApplication: (id, data) => api.patch(`/welfare/applications/${id}`, data),
  stats: () => api.get('/welfare/stats'),
};

export const procurementAPI = {
  stats: () => api.get('/procurement/stats'),
  requisitions: (params) => api.get('/procurement/requisitions', { params }),
  createRequisition: (data) => api.post('/procurement/requisitions', data),
  updateRequisition: (id, data) => api.patch(`/procurement/requisitions/${id}`, data),
  disburseRequisition: (id, data) => api.post(`/procurement/requisitions/${id}/disburse`, data),
  banks: () => api.get('/procurement/banks'),
  resolveAccount: (params) => api.get('/procurement/resolve-account', { params }),
  purchaseRequests: (params) => api.get('/procurement/purchase-requests', { params }),
  createPurchaseRequest: (data) => api.post('/procurement/purchase-requests', data),
  reviewPurchaseRequest: (id, data) => api.patch(`/procurement/purchase-requests/${id}`, data),
  importRequisitions: (data) => api.post('/procurement/requisitions/import', data),
  importPurchaseRequests: (data) => api.post('/procurement/purchase-requests/import', data),
};

export const platformAPI = {
  stats: () => api.get('/platform/stats'),
  listChurches: (params) => api.get('/platform/churches', { params }),
  createChurch: (data) => api.post('/platform/churches', data),
  getChurch: (id) => api.get(`/platform/churches/${id}`),
  suspendChurch: (id, data) => api.patch(`/platform/churches/${id}/suspend`, data),
  activateChurch: (id) => api.patch(`/platform/churches/${id}/activate`),
  resetChurchAdminPassword: (id, data) => api.post(`/platform/churches/${id}/reset-admin-password`, data || {}),
  deleteChurch: (id) => api.delete(`/platform/churches/${id}`),
  updateSettings: (id, data) => api.patch(`/platform/churches/${id}/settings`, data),
  plans: () => api.get('/platform/plans'),
  listLicenseRequests: (params) => api.get('/platform/license-requests', { params }),
  updateLicenseRequest: (id, data) => api.patch(`/platform/license-requests/${id}`, data),
  auditLog: (params) => api.get('/platform/audit-log', { params }),
  impersonate: (id) => api.post(`/platform/churches/${id}/impersonate`),
};

export const licenseAPI = {
  submitRequest: (data) => axios.post(`${API_BASE}/license/request`, data),
};

export const jobsAPI = {
  get: (id) => api.get(`/jobs/${id}`),
};

export const publicIntakeAPI = {
  getContext: (churchSlug) => publicApi.get(`/churches/${churchSlug}/intake`),
  getByDomain: (domain) => publicApi.get(`/churches/by-domain/${encodeURIComponent(domain)}`),
  getEventCheckIn: (churchSlug, eventId) => publicApi.get(`/churches/${churchSlug}/events/${eventId}/check-in`),
  submitFirstTimer: (churchSlug, data) => publicApi.post(`/churches/${churchSlug}/first-timers`, data),
  submitMember: (churchSlug, data) => publicApi.post(`/churches/${churchSlug}/members`, data),
  submitPrayerRequest: (churchSlug, data) => publicApi.post(`/churches/${churchSlug}/prayer-requests`, data),
  submitWelfareApplication: (churchSlug, data) => publicApi.post(`/churches/${churchSlug}/welfare-applications`, data),
  submitEventCheckIn: (churchSlug, eventId, data) => publicApi.post(`/churches/${churchSlug}/events/${eventId}/check-in`, data),
  uploadPhoto: (churchSlug, formData) => publicApi.post(`/churches/${churchSlug}/upload-photo`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
};

const contactAxios = axios.create({
  baseURL: `${API_BASE}/contact`,
  headers: { 'Content-Type': 'application/json' },
  timeout: 15000,
});

export const contactAPI = {
  submit: (data) => contactAxios.post('/', data),
  list: (params) => api.get('/contact', { params }),
  update: (id, data) => api.patch(`/contact/${id}`, data),
};

export const fellowshipAPI = {
  getSettings: () => api.get('/fellowship/settings'),
  updateSettings: (data) => api.put('/fellowship/settings', data),
  stats: () => api.get('/fellowship/stats'),
  zones: () => api.get('/fellowship/zones'),
  createZone: (data) => api.post('/fellowship/zones', data),
  updateZone: (id, data) => api.put(`/fellowship/zones/${id}`, data),
  deleteZone: (id) => api.delete(`/fellowship/zones/${id}`),
  centers: (params) => api.get('/fellowship/centers', { params }),
  getCenter: (id) => api.get(`/fellowship/centers/${id}`),
  createCenter: (data) => api.post('/fellowship/centers', data),
  updateCenter: (id, data) => api.put(`/fellowship/centers/${id}`, data),
  deleteCenter: (id) => api.delete(`/fellowship/centers/${id}`),
  centerMembers: (id) => api.get(`/fellowship/centers/${id}/members`),
  addMember: (id, data) => api.post(`/fellowship/centers/${id}/members`, data),
  removeMember: (id, memberId) => api.delete(`/fellowship/centers/${id}/members/${memberId}`),
  unassignedMembers: (params) => api.get('/fellowship/unassigned-members', { params }),
  proximityMatch: (data) => api.post('/fellowship/proximity-match', data),
  reports: (params) => api.get('/fellowship/reports', { params }),
  submitReport: (data) => api.post('/fellowship/reports', data),
  joinRequests: () => api.get('/fellowship/join-requests'),
  reviewJoinRequest: (id, data) => api.patch(`/fellowship/join-requests/${id}`, data),
};

export const discipleshipAPI = {
  listCourses: (params) => api.get('/discipleship/courses', { params }),
  getCourse: (id) => api.get(`/discipleship/courses/${id}`),
  createCourse: (data) => api.post('/discipleship/courses', data),
  updateCourse: (id, data) => api.put(`/discipleship/courses/${id}`, data),
  deleteCourse: (id) => api.delete(`/discipleship/courses/${id}`),
  uploadDocument: (formData) => api.post('/discipleship/upload-document', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  createLesson: (courseId, data) => api.post(`/discipleship/courses/${courseId}/lessons`, data),
  updateLesson: (lessonId, data) => api.put(`/discipleship/lessons/${lessonId}`, data),
  deleteLesson: (lessonId) => api.delete(`/discipleship/lessons/${lessonId}`),
  enrollMember: (courseId, data) => api.post(`/discipleship/courses/${courseId}/enroll`, data),
  seedDefaults: () => api.post('/discipleship/seed-default'),
};

export const devotionalsAPI = {
  list: (params) => api.get('/devotionals', { params }),
  getByDate: (date) => api.get(`/devotionals/date/${date}`),
  get: (id) => api.get(`/devotionals/${id}`),
  create: (data) => api.post('/devotionals', data),
  update: (id, data) => api.put(`/devotionals/${id}`, data),
  delete: (id) => api.delete(`/devotionals/${id}`),
  uploadManual: (formData) => api.post('/devotionals/upload-manual', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  broadcast: (id, data) => api.post(`/devotionals/${id}/broadcast`, data),
  getSettings: () => api.get('/devotionals/settings'),
  updateSettings: (data) => api.put('/devotionals/settings', data),
  seedSamples: () => api.post('/devotionals/seed-samples'),
};

export const givingAPI = {
  getPublicInfo: (slug) => axios.get(`${API_BASE}/giving/public/${slug}/info`),
  initialize: (data) => axios.post(`${API_BASE}/giving/public/initialize`, data),
  verify: (reference, params) => axios.get(`${API_BASE}/giving/public/verify/${reference}`, { params }),
  listTransactions: (params) => api.get('/giving/transactions', { params }),
  getStatement: (memberId, params) => api.get(`/giving/statement/${memberId}`, { params }),
  getMyStatement: (params) => api.get('/me/giving/statement', { params }),
};

export const childCheckInAPI = {
  list: (params) => api.get('/child-check-in', { params }),
  checkIn: (data) => api.post('/child-check-in', data),
  checkOut: (id, data) => api.post(`/child-check-in/${id}/checkout`, data),
  pageParent: (id, data) => api.post(`/child-check-in/${id}/page-parent`, data),
  familyLookup: (params) => api.get('/child-check-in/family-lookup', { params }),
};

export const pledgesAPI = {
  list: (params) => api.get('/pledges', { params }),
  create: (data) => api.post('/pledges', data),
  fulfill: (id, data) => api.post(`/pledges/${id}/fulfill`, data),
  getMyPledges: () => api.get('/pledges/my'),
  createPortalPledge: (data) => api.post('/pledges/portal', data),
};

export const twoFactorAPI = {
  getStatus: () => api.get('/auth/2fa/status'),
  setup: () => api.post('/auth/2fa/setup'),
  enable: (data) => api.post('/auth/2fa/enable', data),
  disable: (data) => api.post('/auth/2fa/disable', data),
  verifyLogin: (data) => axios.post(`${API_BASE}/auth/2fa/verify-login`, data),
};

export const memberExportAPI = {
  exportData: () => api.get('/me/export'),
};

export const campaignsAPI = {
  list: (params) => api.get('/campaigns', { params }),
  get: (id) => api.get(`/campaigns/${id}`),
  create: (data) => api.post('/campaigns', data),
  update: (id, data) => api.put(`/campaigns/${id}`, data),
  delete: (id) => api.delete(`/campaigns/${id}`),
  recordDonation: (id, data) => api.post(`/campaigns/${id}/record-donation`, data),
  getPublicCampaigns: (churchSlug) => axios.get(`${API_BASE}/campaigns/public/${churchSlug}`),
  getPublicCampaign: (churchSlug, campaignSlug) => axios.get(`${API_BASE}/campaigns/public/${churchSlug}/${campaignSlug}`),
};

export const subscriptionAPI = {
  getCurrent: () => api.get('/subscription/current'),
  getHistory: () => api.get('/subscription/history'),
  initialize: (data) => api.post('/subscription/initialize', data),
  verify: (data) => api.post('/subscription/verify', data),
};

export const pastoralAppointmentsAPI = {
  list: (params) => api.get('/pastoral-appointments', { params }),
  get: (id) => api.get(`/pastoral-appointments/${id}`),
  create: (data) => api.post('/pastoral-appointments', data),
  updateStatus: (id, data) => api.patch(`/pastoral-appointments/${id}/status`, data),
  resend: (id, data) => api.post(`/pastoral-appointments/${id}/resend`, data),
  delete: (id) => api.delete(`/pastoral-appointments/${id}`),
};

export const notificationsAPI = {
  list: (params) => api.get('/notifications', { params }),
  markRead: (id) => api.patch(`/notifications/${id}/read`),
  markAllRead: () => api.post('/notifications/read-all'),
  getVapidKey: () => api.get('/notifications/push/vapid-key'),
  getPushStatus: () => api.get('/notifications/push/status'),
  subscribePush: (data) => api.post('/notifications/push/subscribe', data),
  unsubscribePush: (data) => api.post('/notifications/push/unsubscribe', data),
  testPush: () => api.post('/notifications/push/test'),
};




